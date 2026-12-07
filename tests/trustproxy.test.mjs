/**
 * TRUST_PROXY decide de dónde sale la IP del cliente, y de eso dependen todos
 * los límites. Es fácil de romper sin darse cuenta: Express interpreta un string
 * como lista de IPs, así que la cadena "1" de una variable de entorno no vale
 * como "un salto de proxy" si nadie la convierte a número.
 *
 * La prueba es de comportamiento: con el límite de creación en 1, se mandan dos
 * peticiones desde la misma conexión pero con distinto X-Forwarded-For.
 *   - Si la cabecera se respeta, son dos "clientes" distintos: 201 y 201.
 *   - Si no, es un solo cliente: 201 y 429.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const BACKEND = fileURLToPath(new URL('../backend/', import.meta.url));

async function xffSeRespeta(trustProxy, port) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'amigo-tp-'));
  const env = {
    ...process.env,
    PORT: String(port),
    DATA_DIR: dir,
    JWT_SECRET: 'secreto-de-pruebas-con-mas-de-32-caracteres',
    RATE_CREATE_MAX: '1',
    GEOFILTER: 'off', // acá se prueba de dónde sale la IP, no de qué país es
  };
  if (trustProxy !== undefined) env.TRUST_PROXY = trustProxy;
  const srv = spawn('node', ['src/server.js'], { cwd: BACKEND, env, stdio: ['ignore', 'ignore', 'pipe'] });
  let error = '';
  srv.stderr.on('data', (d) => { error += d; });

  try {
    for (let i = 0; i < 60; i += 1) {
      try { await fetch(`http://127.0.0.1:${port}/api/health`); break; } catch {
        if (srv.exitCode !== null) throw new Error(`el servidor no arrancó: ${error}`);
        await new Promise((r) => setTimeout(r, 150));
      }
    }
    const crear = (ip) => fetch(`http://127.0.0.1:${port}/api/groups`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': ip },
      body: JSON.stringify({ groupName: 'X', yourName: 'Alguien', pin: '1234' }),
    }).then((r) => r.status);

    assert.equal(await crear('203.0.113.1'), 201, 'la primera creación debió pasar');
    return (await crear('203.0.113.2')) === 201;
  } finally {
    srv.kill();
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

// Sin proxy delante: la cabecera no se cree, nadie evade el límite falseándola.
assert.equal(await xffSeRespeta(undefined, 4311), false, 'sin TRUST_PROXY se está creyendo X-Forwarded-For: se puede evadir el rate limit');
assert.equal(await xffSeRespeta('false', 4312), false, 'TRUST_PROXY=false debió ignorar X-Forwarded-For');

// Detrás del balanceador de la plataforma: la IP real sale de la cabecera.
assert.equal(await xffSeRespeta('1', 4313), true, 'TRUST_PROXY=1 no se aplicó (Express trata el string como lista de IPs)');
assert.equal(await xffSeRespeta('true', 4314), true, 'TRUST_PROXY=true no se aplicó');

console.log('== TRUST_PROXY OK == apagado ignora X-Forwarded-For; 1/true lo usan para identificar al cliente');
