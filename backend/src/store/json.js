import fs from 'node:fs/promises';
import path from 'node:path';
import { config } from '../config.js';

/**
 * Almacén en archivo JSON. Es el modo por defecto para desarrollo local.
 * Para producción ver store/postgres.js: en los planes gratuitos el disco suele
 * ser efímero y este archivo desaparece en cada redespliegue.
 */

const DB_FILE = path.join(config.dataDir, 'db.json');
const EMPTY_DB = { version: 2, groups: {} };

export const name = `archivo JSON (${DB_FILE})`;

let cache = null;
// Las escrituras se encadenan para que dos requests simultáneos no se pisen el archivo.
let writeQueue = Promise.resolve();

async function load() {
  if (cache) return cache;
  try {
    const raw = await fs.readFile(DB_FILE, 'utf8');
    const parsed = JSON.parse(raw);
    delete parsed.sessions; // v1 guardaba sesiones en disco; ahora son JWT sin estado
    cache = { ...EMPTY_DB, ...parsed };
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
    cache = structuredClone(EMPTY_DB);
  }
  return cache;
}

async function persist(db) {
  await fs.mkdir(config.dataDir, { recursive: true });
  const tmp = `${DB_FILE}.${process.pid}.tmp`;
  await fs.writeFile(tmp, JSON.stringify(db, null, 2), 'utf8');
  await fs.rename(tmp, DB_FILE); // rename es atómico: nunca queda un db.json a medias
}

export async function init() {
  await load();
  return { backend: 'json', grupos: Object.keys(cache.groups).length };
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
      // El mutator pudo dejar el objeto a medio modificar sin guardarlo:
      // soltamos el cache para releer el estado real del disco.
      cache = null;
      throw err;
    }
    await persist(db);
    return result;
  });
  // La cola sigue viva aunque un mutator falle.
  writeQueue = next.catch(() => {});
  return next;
}

export async function close() {
  cache = null;
}
