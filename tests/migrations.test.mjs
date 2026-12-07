/**
 * Migraciones: crear el esquema por primera vez y actualizarlo después.
 * Se omite si no hay Postgres disponible.
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import pg from '../backend/node_modules/pg/lib/index.js';
import { migrar, estado } from '../backend/src/store/migrate.js';
import { migraciones } from '../backend/src/store/migrations.js';

function hayPostgres() {
  try { execFileSync('pg_isready', { stdio: 'ignore', timeout: 5000 }); return true; } catch { return false; }
}

let url = process.env.TEST_DATABASE_URL ?? null;
let temporal = null;
if (!url && hayPostgres()) {
  temporal = `amigo_mig_${process.pid}`;
  execFileSync('psql', ['-q', '-c', `create database ${temporal}`, 'postgres'], { stdio: 'ignore' });
  url = `postgres://localhost:5432/${temporal}`;
}
if (!url) {
  console.log('== MIGRACIONES OMITIDAS == (no hay Postgres; definí TEST_DATABASE_URL)');
  process.exit(0);
}

const pool = new pg.Pool({ connectionString: url, ssl: false, max: 4 });
const limpiar = async () => {
  await pool.end().catch(() => {});
  if (temporal) execFileSync('psql', ['-q', '-c', `drop database if exists ${temporal} with (force)`, 'postgres'], { stdio: 'ignore' });
};

try {
  // 1. Base nueva: todo pendiente
  const inicial = await estado(pool, migraciones);
  assert.equal(inicial.aplicadas.length, 0, 'una base nueva no debería tener migraciones');
  assert.equal(inicial.pendientes.length, migraciones.length);

  // 2. Primera corrida: crea el esquema
  const primera = await migrar(pool, { lista: migraciones });
  assert.equal(primera.aplicadas.length, migraciones.length, 'no aplicó todas las migraciones');
  const { rows: tablas } = await pool.query(
    "select table_name from information_schema.tables where table_schema = 'public' order by 1",
  );
  assert.deepEqual(tablas.map((t) => t.table_name), ['amigo_groups', 'amigo_migrations']);

  // 3. Volver a correr no hace nada (idempotente)
  const segunda = await migrar(pool, { lista: migraciones });
  assert.equal(segunda.aplicadas.length, 0, 'volvió a aplicar migraciones ya hechas');

  // 4. Actualizar el esquema: una migración nueva al final se aplica sola
  const conNueva = [...migraciones, {
    id: 9001, nombre: 'prueba: columna extra',
    sql: 'alter table amigo_groups add column probando text',
  }];
  const tercera = await migrar(pool, { lista: conNueva });
  assert.deepEqual(tercera.aplicadas.map((m) => m.id), [9001], 'debió aplicar solo la nueva');
  const { rows: cols } = await pool.query(
    "select column_name from information_schema.columns where table_name = 'amigo_groups' and column_name = 'probando'",
  );
  assert.equal(cols.length, 1, 'la migración nueva no modificó la tabla');

  // 5. Una migración que falla se revierte entera y no queda registrada
  const conRota = [...conNueva, { id: 9002, nombre: 'prueba: rota', sql: 'alter table amigo_groups add column x text; esto no es sql;' }];
  await assert.rejects(migrar(pool, { lista: conRota }), /falló la migración 9002/);
  const { rows: colX } = await pool.query(
    "select column_name from information_schema.columns where table_name = 'amigo_groups' and column_name = 'x'",
  );
  assert.equal(colX.length, 0, 'una migración fallida dejó cambios a medias');
  const trasFallo = await estado(pool, conRota);
  assert.ok(!trasFallo.aplicadas.some((m) => m.id === 9002), 'se registró una migración que falló');
  assert.equal(trasFallo.pendientes.length, 1, 'la migración fallida debería seguir pendiente');

  // 6. Dos procesos migrando a la vez: el advisory lock evita aplicarla dos veces
  const conOtra = [...conNueva, { id: 9003, nombre: 'prueba: concurrencia', sql: 'alter table amigo_groups add column concurrente text' }];
  const [a, b] = await Promise.all([
    migrar(pool, { lista: conOtra }),
    migrar(pool, { lista: conOtra }),
  ]);
  assert.equal(a.aplicadas.length + b.aplicadas.length, 1, 'la migración se aplicó dos veces en paralelo');

  // 7. Una base con migraciones que el código no conoce se reporta, no se rompe
  // Son 2 y no 3: la 9002 falló y por eso nunca quedó registrada.
  const viejo = await estado(pool, migraciones);
  assert.deepEqual(viejo.desconocidas.map((m) => m.id), [9001, 9003], 'debería avisar de las migraciones que no están en el código');

  console.log(`== MIGRACIONES OK == crea el esquema, es idempotente, aplica actualizaciones, revierte fallos, resiste concurrencia`);
} finally {
  await limpiar();
}
