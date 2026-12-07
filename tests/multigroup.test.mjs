/**
 * Una persona en varios grupos a la vez: la cookie guarda una sesión por grupo
 * y se cambia entre ellas sin volver a escribir el PIN.
 */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const BACKEND = fileURLToPath(new URL('../backend/', import.meta.url));
const SECRET = 'secreto-de-pruebas-con-mas-de-32-caracteres';
const PORT = 4701;
const API = `http://127.0.0.1:${PORT}/api`;
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'amigo-multi-'));

const srv = spawn('node', ['src/server.js'], {
  cwd: BACKEND,
  env: {
    ...process.env, PORT: String(PORT), DATA_DIR: dir, JWT_SECRET: SECRET,
    GEOFILTER: 'off', RATE_CREATE_MAX: '100', RATE_JOIN_MAX: '100', RATE_LOGIN_MAX: '100',
  },
  stdio: ['ignore', 'ignore', 'pipe'],
});
let errores = '';
srv.stderr.on('data', (d) => { errores += d; });
const cerrar = (codigo) => { srv.kill(); fs.rmSync(dir, { recursive: true, force: true }); process.exit(codigo); };

let cookie = null;
async function call(ruta, { method = 'GET', body, usarCookie = true } = {}) {
  const res = await fetch(`${API}${ruta}`, {
    method,
    headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(usarCookie && cookie ? { Cookie: cookie } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const nueva = res.headers.getSetCookie().map((c) => c.split(';')[0]).find((c) => c.startsWith('amigo_session='));
  if (usarCookie && nueva) cookie = nueva.endsWith('=') ? null : nueva;
  let json = null;
  try { json = await res.json(); } catch { /* sin cuerpo */ }
  return { status: res.status, json };
}

for (let i = 0; i < 60; i += 1) {
  try { await call('/health', { usarCookie: false }); break; } catch {
    if (srv.exitCode !== null) { console.error(errores); cerrar(1); }
    await new Promise((r) => setTimeout(r, 150));
  }
}

try {
  const crear = (nombre, yo = 'Sofi') => call('/groups', { method: 'POST', body: { groupName: nombre, yourName: yo, pin: '1234' } });

  // 1. Primer grupo
  const a = await crear('Navidad familia');
  assert.equal(a.status, 201);
  const codeA = a.json.group.code;
  assert.deepEqual(a.json.sesiones.map((s) => s.name), ['Navidad familia']);

  // 2. Segundo grupo con la misma cookie: se suma, no reemplaza
  const b = await crear('Navidad oficina');
  const codeB = b.json.group.code;
  assert.deepEqual(b.json.sesiones.map((s) => s.name), ['Navidad familia', 'Navidad oficina']);
  assert.deepEqual(b.json.sesiones.map((s) => s.activa), [false, true], 'el nuevo grupo debería quedar activo');

  // 3. /me ve los dos y sabe cuál está activo
  let me = await call('/me');
  assert.equal(me.json.group.code, codeB);
  assert.equal(me.json.sesiones.length, 2);

  // 4. Cambiar de grupo sin PIN
  const vuelta = await call('/switch', { method: 'POST', body: { code: codeA } });
  assert.equal(vuelta.status, 200);
  assert.equal(vuelta.json.group.name, 'Navidad familia');
  me = await call('/me');
  assert.equal(me.json.group.code, codeA, 'el cambio de grupo no persistió en la cookie');

  // 5. No se puede saltar a un grupo donde no tenés sesión
  const ajeno = await crear('Grupo ajeno', 'Otra');            // ojo: esto cambia la cookie
  const codeAjeno = ajeno.json.group.code;
  cookie = null;                                                // empezamos de cero
  const sola = await call('/login', { method: 'POST', body: { code: codeA, name: 'Sofi', pin: '1234' } });
  assert.equal(sola.status, 200);
  const intruso = await call('/switch', { method: 'POST', body: { code: codeAjeno } });
  assert.equal(intruso.status, 404, 'pudo cambiarse a un grupo donde no tiene sesión');
  assert.equal((await call('/switch', { method: 'POST', body: { code: 'nope' } })).status, 400);

  // 6. Cada grupo guarda sus propios datos
  await call('/login', { method: 'POST', body: { code: codeB, name: 'Sofi', pin: '1234' } });
  await call('/me', { method: 'PATCH', body: { wishlist: 'algo de la oficina' } });
  await call('/switch', { method: 'POST', body: { code: codeA } });
  assert.equal((await call('/me')).json.me.wishlist, '', 'la lista de deseos se mezcló entre grupos');
  await call('/switch', { method: 'POST', body: { code: codeB } });
  assert.equal((await call('/me')).json.me.wishlist, 'algo de la oficina');

  // 7. Salir del grupo activo deja vivo el otro
  const salida = await call('/logout', { method: 'POST' });
  assert.deepEqual(salida.json.sesiones.map((s) => s.name), ['Navidad familia']);
  me = await call('/me');
  assert.equal(me.json.authenticated, true, 'salir de un grupo cerró los demás');
  assert.equal(me.json.group.code, codeA);
  // y la sesión cerrada quedó revocada de verdad
  assert.equal((await call('/switch', { method: 'POST', body: { code: codeB } })).status, 404);

  // 8. Salir de todas
  await call('/login', { method: 'POST', body: { code: codeB, name: 'Sofi', pin: '1234' } });
  assert.equal((await call('/me')).json.sesiones.length, 2);
  const guardada = cookie;
  await call('/logout', { method: 'POST', body: { todas: true } });
  cookie = guardada; // aunque el navegador se quedara con la cookie vieja…
  assert.equal((await call('/me')).json.authenticated, false, '…el token debió quedar revocado');

  // 9. Tope de grupos simultáneos
  cookie = null;
  for (let i = 0; i < 10; i += 1) {
    const r = await crear(`Grupo ${i}`);
    assert.equal(r.status, 201, `falló al crear el grupo ${i}`);
  }
  const excedido = await crear('Uno de más');
  assert.equal(excedido.status, 409, 'debería frenar al pasarse del máximo de grupos');
  assert.match(excedido.json.error, /máximo/);

  // 10. Si te sacan de un grupo, esa sesión desaparece sola de la lista
  cookie = null;
  const madre = await crear('Con invitados');
  const codeMadre = madre.json.group.code;
  const cookieAdmin = cookie;
  cookie = null;
  await call('/groups/join', { method: 'POST', body: { code: codeMadre, name: 'Invitado', pin: '4321' } });
  await call('/groups', { method: 'POST', body: { groupName: 'Suyo propio', yourName: 'Invitado', pin: '4321' } });
  const cookieInvitado = cookie; // ya con las dos sesiones dentro
  assert.equal((await call('/me')).json.sesiones.length, 2);

  cookie = cookieAdmin;
  const grupo = (await call('/group')).json.group;
  const idInvitado = grupo.members.find((m) => m.name === 'Invitado').id;
  assert.equal((await call(`/group/members/${idInvitado}`, { method: 'DELETE' })).status, 200);

  cookie = cookieInvitado;
  const tras = await call('/me');
  assert.equal(tras.json.authenticated, true, 'perdió también su otro grupo');
  assert.deepEqual(tras.json.sesiones.map((s) => s.name), ['Suyo propio'], 'la sesión del grupo del que lo sacaron no se limpió');

  console.log('== VARIOS GRUPOS OK == se suman, se cambia sin PIN, datos separados, salida por grupo, tope y limpieza automática');
} catch (err) {
  console.error(err);
  console.error(errores);
  cerrar(1);
}
cerrar(0);
