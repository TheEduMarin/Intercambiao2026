#!/usr/bin/env node
/**
 * Crea y actualiza el esquema de la base.
 *
 *   npm run migrate              # aplica lo que falte (primera vez: crea todo)
 *   npm run migrate -- --status  # muestra qué hay aplicado y qué falta
 *   npm run migrate -- --url postgres://…   # sin depender de DATABASE_URL
 *   npm run migrate -- --ca supabase-ca.crt  # CA propia del proveedor
 *
 * No carga la configuración de la app a propósito: así se puede correr sin
 * JWT_SECRET ni ninguna otra variable de producción.
 */
import fs from 'node:fs';
import pg from 'pg';
import { migrar, estado } from '../src/store/migrate.js';
import { migraciones } from '../src/store/migrations.js';

const args = process.argv.slice(2);
const flag = (nombre) => args.includes(`--${nombre}`);
const valor = (nombre) => {
  const i = args.indexOf(`--${nombre}`);
  return i >= 0 ? args[i + 1] : undefined;
};

const url = valor('url') ?? process.env.DATABASE_URL;
if (!url) {
  console.error(
    'Falta la URL de la base. Definí DATABASE_URL o pasá --url postgres://…\n' +
      'Ejemplo: DATABASE_URL="postgres://usuario:clave@host/base?sslmode=require" npm run migrate',
  );
  process.exit(1);
}

const sslModo = (valor('ssl') ?? process.env.DATABASE_SSL ?? 'verify').toLowerCase();
const caRuta = valor('ca');
const ca = caRuta ? fs.readFileSync(caRuta, 'utf8') : (process.env.DATABASE_CA_CERT?.trim() || undefined);
const ssl = sslModo === 'off'
  ? false
  : { rejectUnauthorized: sslModo !== 'no-verify', ...(ca ? { ca } : {}) };

const pool = new pg.Pool({ connectionString: url, ssl, max: 1, connectionTimeoutMillis: 20000 });
const destino = (() => {
  try { return new URL(url.replace(/^postgres(ql)?:/, 'http:')).host; } catch { return 'la base'; }
})();

try {
  if (flag('status')) {
    const { aplicadas, pendientes, desconocidas } = await estado(pool, migraciones);
    console.log(`base: ${destino}\n`);
    if (aplicadas.length === 0) console.log('  (sin migraciones aplicadas: base nueva)');
    for (const m of aplicadas) {
      console.log(`  ✓ ${String(m.id).padStart(3, '0')} ${m.nombre.padEnd(28)} ${new Date(m.aplicada_en).toISOString().slice(0, 16).replace('T', ' ')}`);
    }
    for (const m of pendientes) console.log(`  · ${String(m.id).padStart(3, '0')} ${m.nombre.padEnd(28)} PENDIENTE`);
    if (desconocidas.length) {
      console.log(`\n  ⚠ la base tiene ${desconocidas.length} migración(es) que este código no conoce:`);
      for (const m of desconocidas) console.log(`     ${m.id} ${m.nombre}`);
      console.log('    probablemente apunta a una versión más nueva de la app.');
    }
    console.log(`\n${aplicadas.length} aplicada(s), ${pendientes.length} pendiente(s)`);
  } else {
    console.log(`migrando ${destino}…`);
    const { aplicadas, yaEstaban } = await migrar(pool, { log: (m) => console.log(`  ${m}`) });
    console.log(
      aplicadas.length
        ? `listo: ${aplicadas.length} migración(es) nueva(s) (ya había ${yaEstaban})`
        : `nada que hacer: las ${yaEstaban} migración(es) ya estaban aplicadas`,
    );
  }
} catch (err) {
  console.error(`\nerror: ${err.message}`);
  process.exitCode = 1;
} finally {
  await pool.end();
}
