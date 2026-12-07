/**
 * Almacenamiento: las mismas pruebas contra los dos backends.
 *
 * Lo que de verdad importa acá es que los datos sobrevivan a un reinicio del
 * proceso, que es justo lo que se pierde con un disco efímero. Por eso el último
 * bloque levanta el servidor, crea un grupo, lo mata y lo vuelve a levantar.
 *
 * El backend Postgres se prueba solo si hay una base disponible: con TEST_DATABASE_URL,
 * o creando una temporal si hay un Postgres local corriendo.
 */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const BACKEND = fileURLToPath(new URL('../backend/', import.meta.url));
const SECRET = 'secreto-de-pruebas-con-mas-de-32-caracteres';

function hayPostgresLocal() {
  try {
    execFileSync('pg_isready', { stdio: 'ignore', timeout: 5000 });
    return true;
  } catch { return false; }
}

let baseTemporal = null;
let DATABASE_URL = process.env.TEST_DATABASE_URL ?? null;
if (!DATABASE_URL && hayPostgresLocal()) {
  baseTemporal = `amigo_test_${process.pid}`;
  execFileSync('psql', ['-q', '-c', `create database ${baseTemporal}`, 'postgres'], { stdio: 'ignore' });
  DATABASE_URL = `postgres://localhost:5432/${baseTemporal}`;
}

const limpiar = () => {
  if (baseTemporal) {
    try { execFileSync('psql', ['-q', '-c', `drop database if exists ${baseTemporal} with (force)`, 'postgres'], { stdio: 'ignore' }); } catch { /* ya está */ }
    baseTemporal = null;
  }
};
process.on('exit', limpiar);

// ---------- pruebas de la fachada, por backend ----------
const grupoDePrueba = (code) => ({
  id: crypto.randomUUID(), code, name: 'Navidad', description: '', budget: '', exchangeDate: '',
  createdAt: new Date().toISOString(), drawnAt: null, drawAt: null, autoDrawStatus: null,
  members: [{ id: crypto.randomUUID(), name: 'Sofi', pinHash: 'scrypt:x:y', isAdmin: true, wishlist: 'café', tokenVersion: 0, revealedAt: null }],
  exclusions: [], assignments: {},
});

async function probarBackend(etiqueta, env) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'amigo-store-'));
  const base = { ...process.env, DATA_DIR: dir, JWT_SECRET: SECRET, ...env };
  const cargar = async (sufijo) => {
    for (const k of Object.keys(base)) process.env[k] = base[k];
    if (!env.DATABASE_URL) delete process.env.DATABASE_URL;
    return import(`${new URL('../backend/src/db.js', import.meta.url).href}?${etiqueta}-${sufijo}`);
  };

  // 1. escribir y leer
  const db = await cargar('a');
  await db.init();
  const g = grupoDePrueba('AAA111');
  await db.write((data) => { data.groups[g.id] = g; });
  assert.equal((await db.read()).groups[g.id].members[0].name, 'Sofi', `${etiqueta}: no se leyó lo escrito`);

  // 2. un mutator que falla no deja nada a medias
  await assert.rejects(
    db.write((data) => { data.groups[g.id].name = 'ROTO'; throw new Error('fallo a propósito'); }),
    /fallo a propósito/,
  );
  assert.equal((await db.read()).groups[g.id].name, 'Navidad', `${etiqueta}: se guardó un cambio de un mutator que falló`);

  // 3. escrituras simultáneas: ninguna se pierde
  await Promise.all(Array.from({ length: 25 }, (_, i) =>
    db.write((data) => { data.groups[g.id].members.push({ id: `m${i}`, name: `P${i}`, tokenVersion: 0 }); })));
  assert.equal((await db.read()).groups[g.id].members.length, 26, `${etiqueta}: se perdieron escrituras concurrentes`);

  // 4. borrar un grupo (lo que hace la purga por antigüedad)
  const g2 = grupoDePrueba('BBB222');
  await db.write((data) => { data.groups[g2.id] = g2; });
  await db.write((data) => { delete data.groups[g2.id]; });
  await db.close();

  // 5. "reinicio": se vuelve a cargar desde cero y todo sigue ahí
  const db2 = await cargar('b');
  await db2.init();
  const recargado = await db2.read();
  assert.equal(recargado.groups[g.id].members.length, 26, `${etiqueta}: no sobrevivió al reinicio`);
  assert.equal(recargado.groups[g.id].name, 'Navidad');
  assert.equal(recargado.groups[g2.id], undefined, `${etiqueta}: el grupo borrado reapareció`);
  await db2.close();

  fs.rmSync(dir, { recursive: true, force: true });
  console.log(`  ${etiqueta}: escribe, lee, aísla fallos, soporta concurrencia, borra y sobrevive al reinicio`);
}

console.log('almacenamiento:');
await probarBackend('json', {});
if (DATABASE_URL) await probarBackend('postgres', { DATABASE_URL, DATABASE_SSL: 'off' });
else console.log('  postgres: OMITIDO (no hay base; definí TEST_DATABASE_URL)');

// ---------- integración: el servidor reinicia y el grupo sigue vivo ----------
async function servidor(port, env) {
  const srv = spawn('node', ['src/server.js'], {
    cwd: BACKEND,
    env: { ...process.env, PORT: String(port), JWT_SECRET: SECRET, GEOFILTER: 'off', ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let log = '';
  srv.stdout.on('data', (d) => { log += d; });
  srv.stderr.on('data', (d) => { log += d; });
  for (let i = 0; i < 80; i += 1) {
    try { await fetch(`http://127.0.0.1:${port}/api/health`); return { srv, log: () => log }; } catch {
      if (srv.exitCode !== null) throw new Error(`el servidor no arrancó: ${log}`);
      await new Promise((r) => setTimeout(r, 150));
    }
  }
  throw new Error(`el servidor no respondió: ${log}`);
}

const matar = (s) => new Promise((r) => { s.srv.on('exit', r); s.srv.kill(); });

if (DATABASE_URL) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'amigo-restart-'));
  const env = { DATABASE_URL, DATABASE_SSL: 'off', DATA_DIR: dir };

  let s = await servidor(4501, env);
  const crear = await fetch('http://127.0.0.1:4501/api/groups', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ groupName: 'Navidad 2026', yourName: 'Sofi', pin: '1234' }),
  });
  assert.equal(crear.status, 201);
  const code = (await crear.json()).group.code;
  const cookie = crear.headers.getSetCookie().map((c) => c.split(';')[0]).find((c) => c.startsWith('amigo_session='));
  await matar(s);

  // El disco local se borra entero: es exactamente lo que pasa en un redespliegue.
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });

  s = await servidor(4502, env);
  const me = await fetch('http://127.0.0.1:4502/api/me', { headers: { Cookie: cookie } });
  const cuerpo = await me.json();
  assert.equal(cuerpo.authenticated, true, 'la sesión no sobrevivió al reinicio');
  assert.equal(cuerpo.group.code, code, 'el grupo no sobrevivió al reinicio');
  assert.equal(cuerpo.me.name, 'Sofi');
  assert.match(s.log(), /Postgres listo/, 'no se usó el backend de Postgres');
  await matar(s);
  fs.rmSync(dir, { recursive: true, force: true });
  console.log('  reinicio real: grupo y sesión intactos tras borrar el disco local');
}

limpiar();
console.log('== ALMACENAMIENTO OK ==');
