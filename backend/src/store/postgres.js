import fs from 'node:fs';
import path from 'node:path';
import pg from 'pg';
import { config } from '../config.js';
import { migrar } from './migrate.js';

/**
 * Almacén en Postgres gestionado (Neon, Supabase, el que sea).
 *
 * Idea: la base completa es diminuta (unos 760 bytes por participante), así que
 * se mantiene en memoria igual que con el archivo JSON y Postgres es el respaldo
 * durable. Las lecturas no tocan la red; solo las escrituras.
 *
 * Una fila por grupo, con el grupo entero en JSONB. En cada escritura se guardan
 * únicamente los grupos cuyo contenido cambió, comparando contra la última copia
 * persistida. A esta escala comparar es microsegundos.
 *
 * Supone UNA sola instancia del proceso: el estado vive en memoria y dos
 * instancias se pisarían. Los planes gratuitos corren una sola.
 */

const TABLA = 'amigo_groups';
const EMPTY_DB = { version: 2, groups: {} };

export const name = 'Postgres';

let pool = null;
let cache = null;
let persistido = new Map(); // id del grupo -> JSON tal como quedó guardado
let writeQueue = Promise.resolve();

/**
 * Supabase firma con su propia PKI, cuya raíz no está en el almacén de confianza
 * de Node. Sin esto habría que apagar la verificación del certificado; con la CA
 * incluida en el repo (es pública) se verifica de verdad y sin configurar nada.
 */
function caDelProveedor() {
  if (config.database.caCert) return config.database.caCert;
  if (!/\.supabase\.(com|co)\b/i.test(config.database.url)) return null;
  try {
    return fs.readFileSync(path.join(import.meta.dirname, '..', 'data', 'supabase-ca.pem'), 'utf8');
  } catch {
    return null;
  }
}

function sslOption() {
  const modo = (config.database.ssl ?? 'verify').toLowerCase();
  if (modo === 'off') return false;
  if (modo === 'no-verify') return { rejectUnauthorized: false };
  // Con la CA del proveedor se verifica contra ella; sin ella, contra el almacén
  // de confianza de Node (sirve para proveedores con certificado de CA pública).
  const ca = caDelProveedor();
  return ca ? { rejectUnauthorized: true, ca } : { rejectUnauthorized: true };
}

async function load() {
  if (cache) return cache;
  const { rows } = await pool.query(`select id, data from ${TABLA}`);
  const groups = {};
  const copias = new Map();
  for (const fila of rows) {
    groups[fila.id] = fila.data;
    copias.set(fila.id, JSON.stringify(fila.data));
  }
  persistido = copias;
  cache = { ...EMPTY_DB, groups };
  return cache;
}

export async function init() {
  pool = new pg.Pool({
    connectionString: config.database.url,
    ssl: sslOption(),
    max: 4,
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 15000,
  });
  // Un pool sin listener de 'error' tumba el proceso cuando el proveedor corta
  // una conexión ociosa, cosa que los planes gratuitos hacen todo el tiempo.
  pool.on('error', (err) => console.error('[db] conexión ociosa caída (se reintenta sola):', err.message));

  // Mismo migrador que usa `npm run migrate`: una sola fuente de verdad del
  // esquema, así un deploy nuevo no necesita que nadie corra nada a mano.
  const { aplicadas } = await migrar(pool, { log: (m) => console.log(`[db] ${m}`) });
  if (aplicadas.length) console.log(`[db] ${aplicadas.length} migración(es) aplicada(s)`);
  await load();
  return { backend: 'postgres', grupos: Object.keys(cache.groups).length };
}

async function persist(data) {
  const client = await pool.connect();
  const nuevas = new Map();
  try {
    await client.query('BEGIN');
    for (const [id, grupo] of Object.entries(data.groups)) {
      const serial = JSON.stringify(grupo);
      nuevas.set(id, serial);
      if (persistido.get(id) === serial) continue; // sin cambios: no se escribe
      await client.query(
        `insert into ${TABLA} (id, code, data, updated_at)
         values ($1, $2, $3::jsonb, now())
         on conflict (id) do update
           set code = excluded.code, data = excluded.data, updated_at = now()`,
        [id, grupo.code, serial],
      );
    }
    for (const id of persistido.keys()) {
      if (!nuevas.has(id)) await client.query(`delete from ${TABLA} where id = $1`, [id]);
    }
    await client.query('COMMIT');
    persistido = nuevas;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

export async function read() {
  return load();
}

export function write(mutator) {
  const next = writeQueue.then(async () => {
    const db = await load();
    let result;
    try {
      result = await mutator(db);
    } catch (err) {
      cache = null; // el mutator pudo dejar el objeto a medias: releer de Postgres
      throw err;
    }
    try {
      await persist(db);
    } catch (err) {
      // Un reintento cubre el caso típico: la base estaba dormida o cortó la
      // conexión ociosa. Si vuelve a fallar, se suelta el cache para no seguir
      // sirviendo un estado que no llegó a guardarse.
      console.warn('[db] fallo al guardar, reintentando una vez:', err.message);
      try {
        await persist(db);
      } catch (err2) {
        cache = null;
        persistido = new Map();
        throw err2;
      }
    }
    return result;
  });
  writeQueue = next.catch(() => {});
  return next;
}

export async function close() {
  cache = null;
  persistido = new Map();
  if (pool) {
    await pool.end();
    pool = null;
  }
}
