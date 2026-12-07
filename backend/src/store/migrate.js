import { migraciones as porDefecto } from './migrations.js';

/**
 * Migrador mínimo. No usa el resto de la app a propósito: el script de línea de
 * comandos tiene que poder correr sin JWT_SECRET ni ninguna otra variable.
 *
 * Lleva la cuenta en `amigo_migrations` y toma un advisory lock de Postgres, así
 * dos procesos que arranquen a la vez no aplican la misma migración dos veces.
 */

const TABLA = 'amigo_migrations';
const LOCK_ID = 918273645; // número arbitrario, propio de esta app

async function asegurarRegistro(client) {
  await client.query(`
    create table if not exists ${TABLA} (
      id          integer primary key,
      nombre      text not null,
      aplicada_en timestamptz not null default now()
    )
  `);
}

async function aplicadas(client) {
  await asegurarRegistro(client);
  const { rows } = await client.query(`select id, nombre, aplicada_en from ${TABLA} order by id`);
  return rows;
}

/** Qué hay aplicado y qué falta, sin tocar nada. */
export async function estado(pool, lista = porDefecto) {
  const client = await pool.connect();
  try {
    const hechas = await aplicadas(client);
    const ids = new Set(hechas.map((f) => f.id));
    return {
      aplicadas: hechas,
      pendientes: lista.filter((m) => !ids.has(m.id)),
      // Una migración registrada que ya no existe en el código indica que alguien
      // la borró o que la base viene de una versión más nueva.
      desconocidas: hechas.filter((f) => !lista.some((m) => m.id === f.id)),
    };
  } finally {
    client.release();
  }
}

/** Aplica las pendientes, una transacción por migración. */
export async function migrar(pool, { lista = porDefecto, log = () => {} } = {}) {
  const client = await pool.connect();
  const aplicadasAhora = [];
  try {
    await client.query('select pg_advisory_lock($1)', [LOCK_ID]);
    const hechas = await aplicadas(client);
    const ids = new Set(hechas.map((f) => f.id));
    const pendientes = lista.filter((m) => !ids.has(m.id)).sort((a, b) => a.id - b.id);

    for (const migracion of pendientes) {
      log(`aplicando ${String(migracion.id).padStart(3, '0')} · ${migracion.nombre}…`);
      try {
        await client.query('BEGIN');
        await client.query(migracion.sql);
        await client.query(`insert into ${TABLA} (id, nombre) values ($1, $2)`, [migracion.id, migracion.nombre]);
        await client.query('COMMIT');
      } catch (err) {
        await client.query('ROLLBACK').catch(() => {});
        // Se corta acá: seguir con las siguientes dejaría el esquema a medias.
        throw new Error(`falló la migración ${migracion.id} (${migracion.nombre}): ${err.message}`);
      }
      aplicadasAhora.push(migracion);
    }
    return { aplicadas: aplicadasAhora, yaEstaban: hechas.length };
  } finally {
    await client.query('select pg_advisory_unlock($1)', [LOCK_ID]).catch(() => {});
    client.release();
  }
}
