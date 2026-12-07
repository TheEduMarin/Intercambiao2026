/**
 * Filtro geográfico: unidad (rangos) + integración (el API responde 403 y el
 * health sigue accesible para el monitor de la plataforma).
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const BACKEND = fileURLToPath(new URL('../backend/', import.meta.url));
const { crearVerificador, parseIp, parseCidr } = await import(new URL('../backend/src/geo.js', import.meta.url).href);
const datos = JSON.parse(fs.readFileSync(path.join(BACKEND, 'src/data/country-prefixes.json'), 'utf8'));

// ---------- unidad ----------
const v = crearVerificador({ extra: ['203.0.113.7', '198.51.100.0/24', 'basura'] });
assert.deepEqual(v.invalidos, ['basura'], 'debió reportar la entrada inválida');

const aIpv4 = (n) => [(n >>> 24) & 255, (n >> 16) & 255, (n >> 8) & 255, n & 255].join('.');
const aIpv6 = (n) => { let b = BigInt(n); const g = []; for (let i = 0; i < 8; i += 1) { g.unshift((b & 0xffffn).toString(16)); b >>= 16n; } return g.join(':'); };

// todos los rangos generados deben reconocerse en sus dos extremos
for (const [a, b] of datos.ipv4) {
  assert.equal(v.motivo(aIpv4(a)), 'pais', `no reconoce el inicio del rango ${aIpv4(a)}`);
  assert.equal(v.motivo(aIpv4(b)), 'pais', `no reconoce el fin del rango ${aIpv4(b)}`);
}
for (const [a] of datos.ipv6) {
  assert.equal(v.motivo(aIpv6(BigInt(a) + 7n)), 'pais', `no reconoce el rango IPv6 ${aIpv6(a)}`);
}
// y lo de afuera debe quedar afuera
for (const fuera of ['8.8.8.8', '1.1.1.1', '93.184.216.34', '2a00:1450:4001::1', '2001:4860:4860::8888']) {
  assert.equal(v.motivo(fuera), null, `${fuera} no debería pasar el filtro`);
}
assert.equal(v.motivo('127.0.0.1'), 'local');
assert.equal(v.motivo('::1'), 'local');
assert.equal(v.motivo('10.1.2.3'), 'local');
assert.equal(v.motivo('203.0.113.7'), 'extra');
assert.equal(v.motivo('203.0.113.8'), null, 'la excepción no debe extenderse a la IP vecina');
assert.equal(v.motivo('198.51.100.200'), 'extra');
// entradas raras no deben colarse ni romper
for (const mala of ['', 'hola', '999.1.1.1', '1.2.3', '1.2.3.4.5', ':::1', 'DROP TABLE', null, undefined]) {
  assert.equal(v.motivo(mala), null, `entrada inválida aceptada: ${mala}`);
}
// IPv4 mapeada en IPv6, como la entrega Node a veces
const bo = aIpv4(datos.ipv4[0][0]);
assert.equal(v.motivo(`::ffff:${bo}`), 'pais', 'no entiende las IPv4 mapeadas');
assert.equal(parseIp('::ffff:8.8.8.8').version, 4);
assert.equal(parseCidr('200.87.0.0/16').rango[0], parseIp('200.87.0.0').valor);

// ---------- integración ----------
async function conServidor(env, fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'amigo-geo-'));
  const port = env.PORT;
  const srv = spawn('node', ['src/server.js'], {
    cwd: BACKEND,
    env: { ...process.env, DATA_DIR: dir, JWT_SECRET: 'secreto-de-pruebas-con-mas-de-32-caracteres', GEOFILTER: 'on', ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let salida = '';
  srv.stdout.on('data', (d) => { salida += d; });
  srv.stderr.on('data', (d) => { salida += d; });
  try {
    for (let i = 0; i < 60; i += 1) {
      try { await fetch(`http://127.0.0.1:${port}/api/health`); break; } catch { await new Promise((r) => setTimeout(r, 150)); }
    }
    const pedir = (ruta, ip) => fetch(`http://127.0.0.1:${port}${ruta}`, {
      method: ruta === '/api/health' ? 'GET' : 'POST',
      headers: { 'Content-Type': 'application/json', ...(ip ? { 'X-Forwarded-For': ip } : {}) },
      body: ruta === '/api/health' ? undefined : JSON.stringify({ groupName: 'X', yourName: 'Alguien', pin: '1234' }),
    });
    await fn(pedir, () => salida);
  } finally {
    srv.kill();
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

const IP_BO = aIpv4(datos.ipv4[0][0] + 1);

// filtro encendido, detrás de proxy
await conServidor({ PORT: '4321', TRUST_PROXY: '1', NODE_ENV: 'production' }, async (pedir, log) => {
  assert.equal((await pedir('/api/groups', IP_BO)).status, 201, 'una IP boliviana debió pasar');
  const fuera = await pedir('/api/groups', '8.8.8.8');
  assert.equal(fuera.status, 403, 'una IP extranjera debió recibir 403');
  assert.equal((await fuera.json()).code, 'fuera_de_region');
  assert.equal((await pedir('/api/health', '8.8.8.8')).status, 200, 'el health debe seguir accesible para el monitor');
  // en producción una IP interna no pasa: así el error de TRUST_PROXY se nota
  assert.equal((await pedir('/api/groups', '10.0.0.9')).status, 403, 'una IP interna no debería pasar en producción');
  assert.match(log(), /TRUST_PROXY=1/, 'el log debió explicar la causa probable');
});

// excepción manual
await conServidor({ PORT: '4322', TRUST_PROXY: '1', NODE_ENV: 'production', GEO_ALLOW_EXTRA: '8.8.8.0/24' }, async (pedir) => {
  assert.equal((await pedir('/api/groups', '8.8.8.8')).status, 201, 'la excepción manual no se aplicó');
});

// filtro apagado
await conServidor({ PORT: '4323', TRUST_PROXY: '1', GEOFILTER: 'off' }, async (pedir) => {
  assert.equal((await pedir('/api/groups', '8.8.8.8')).status, 201, 'con GEOFILTER=off debería pasar cualquiera');
});

// desarrollo: localhost sin cabeceras debe funcionar igual
await conServidor({ PORT: '4324' }, async (pedir) => {
  assert.equal((await pedir('/api/groups')).status, 201, 'en desarrollo localhost debe pasar');
});

console.log(`== GEO OK == ${datos.ipv4.length} rangos IPv4 y ${datos.ipv6.length} IPv6 de ${datos.paises.join(',')} verificados, 403 fuera, health exento, excepciones y modo apagado`);
