/**
 * Pruebas de seguridad: levanta el API con límites bajos y trata de romperlo.
 * No depende de librerías: los JWT falsos se arman a mano con node:crypto.
 */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const SECRET = 'secreto-de-pruebas-con-mas-de-32-caracteres';
const PORT = 4123;
const API = `http://127.0.0.1:${PORT}/api`;
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'amigo-sec-'));

const server = spawn('node', ['src/server.js'], {
  cwd: fileURLToPath(new URL('../backend/', import.meta.url)),
  env: {
    ...process.env,
    PORT: String(PORT),
    DATA_DIR: dataDir,
    JWT_SECRET: SECRET,
    RATE_CREATE_MAX: '2',
    RATE_LOGIN_FAIL_MAX: '3',
    RATE_LOGIN_MAX: '50',
  },
  stdio: ['ignore', 'pipe', 'pipe'],
});
server.stderr.on('data', (d) => process.stderr.write(`[server] ${d}`));

const cerrar = (codigo) => {
  server.kill();
  fs.rmSync(dataDir, { recursive: true, force: true });
  process.exit(codigo);
};

// --- utilidades ---
const b64 = (obj) => Buffer.from(JSON.stringify(obj)).toString('base64url');
function firmar(payload, secreto = SECRET, header = { alg: 'HS256', typ: 'JWT' }) {
  const cuerpo = `${b64(header)}.${b64(payload)}`;
  const firma = crypto.createHmac('sha256', secreto).update(cuerpo).digest('base64url');
  return `${cuerpo}.${firma}`;
}
const ahora = () => Math.floor(Date.now() / 1000);
const claimsBase = (sub, gid, ver = 0) => ({
  sub, gid, ver,
  iss: 'amigo-secreto',
  aud: 'amigo-secreto/app',
  iat: ahora(),
  exp: ahora() + 3600,
});

async function call(ruta, { method = 'GET', body, cookie } = {}) {
  const res = await fetch(`${API}${ruta}`, {
    method,
    headers: {
      ...(body ? { 'Content-Type': 'application/json' } : {}),
      ...(cookie ? { Cookie: cookie } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const texto = await res.text();
  let json = null;
  try { json = JSON.parse(texto); } catch { /* respuesta sin JSON */ }
  const setCookie = res.headers.getSetCookie?.() ?? [];
  const sesion = setCookie.map((c) => c.split(';')[0]).find((c) => c.startsWith('amigo_session='));
  return { status: res.status, json, headers: res.headers, cookie: sesion };
}

// esperar a que levante
for (let i = 0; i < 60; i += 1) {
  try { await call('/health'); break; } catch { await new Promise((r) => setTimeout(r, 200)); }
}

const fallos = [];
const check = (cond, msg) => { if (!cond) fallos.push(msg); };

try {
  // ============ sesiones ============
  const creado = await call('/groups', {
    method: 'POST',
    body: { groupName: 'Prueba', yourName: 'Organizadora', pin: '1234' },
  });
  assert.equal(creado.status, 201, 'no se pudo crear el grupo');
  const codigo = creado.json.group.code;
  const cookieAdmin = creado.cookie;
  const miId = creado.json.group.members.find((m) => m.isYou).id;
  const gidReal = JSON.parse(Buffer.from(cookieAdmin.split('.')[1], 'base64url')).gid;

  check((await call('/group', { cookie: cookieAdmin })).status === 200, 'la sesión legítima no funciona');

  const intentos = [
    ['cookie basura', 'amigo_session=no-soy-un-token'],
    ['JWT con otro secreto', `amigo_session=${firmar(claimsBase(miId, gidReal), 'otro-secreto-cualquiera-de-32-chars!!')}`],
    ['alg: none', `amigo_session=${b64({ alg: 'none', typ: 'JWT' })}.${b64(claimsBase(miId, gidReal))}.`],
    ['firma vacía con HS256', `amigo_session=${b64({ alg: 'HS256', typ: 'JWT' })}.${b64(claimsBase(miId, gidReal))}.`],
    ['expirado', `amigo_session=${firmar({ ...claimsBase(miId, gidReal), exp: ahora() - 10 })}`],
    ['otro emisor', `amigo_session=${firmar({ ...claimsBase(miId, gidReal), iss: 'otra-app' })}`],
    ['otra audiencia', `amigo_session=${firmar({ ...claimsBase(miId, gidReal), aud: 'otra-cosa' })}`],
    ['participante inexistente', `amigo_session=${firmar(claimsBase(crypto.randomUUID(), gidReal))}`],
    ['grupo inexistente', `amigo_session=${firmar(claimsBase(miId, crypto.randomUUID()))}`],
    ['tokenVersion adelantada', `amigo_session=${firmar(claimsBase(miId, gidReal, 99))}`],
  ];
  for (const [nombre, cookie] of intentos) {
    const r = await call('/group', { cookie });
    check(r.status === 401, `se aceptó una sesión falsa: ${nombre} (status ${r.status})`);
  }

  // payload manipulado conservando la firma original
  const [h, , f] = cookieAdmin.replace('amigo_session=', '').split('.');
  const manipulado = `amigo_session=${h}.${b64(claimsBase(crypto.randomUUID(), gidReal))}.${f}`;
  check((await call('/group', { cookie: manipulado })).status === 401, 'se aceptó un payload manipulado');

  // revocación: el mismo token deja de valer tras cerrar sesión
  check((await call('/logout', { method: 'POST', cookie: cookieAdmin })).status === 200, 'logout falló');
  check((await call('/group', { cookie: cookieAdmin })).status === 401, 'el token sigue valiendo después del logout');

  // el token de verdad sigue funcionando al volver a entrar
  const relogin = await call('/login', { method: 'POST', body: { code: codigo, name: 'Organizadora', pin: '1234' } });
  check(relogin.status === 200, 'no se pudo volver a entrar');
  const cookieAdmin2 = relogin.cookie;

  // el JWT no debe llevar datos personales
  const payload = JSON.parse(Buffer.from(cookieAdmin2.split('.')[1], 'base64url'));
  check(!JSON.stringify(payload).toLowerCase().includes('organizadora'), 'el JWT lleva el nombre dentro');
  check(Object.keys(payload).sort().join(',') === 'act,aud,exp,iat,iss,ses',
    `el JWT lleva claims de más: ${Object.keys(payload)}`);
  check(payload.ses.every((e) => Object.keys(e).sort().join(',') === 'g,m,v'),
    'cada sesión del JWT debería llevar solo g/m/v');

  // la cookie debe ser httpOnly y SameSite
  const rawCookie = (await fetch(`${API}/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code: codigo, name: 'Organizadora', pin: '1234' }),
  })).headers.getSetCookie()[0];
  check(/HttpOnly/i.test(rawCookie), 'la cookie no es HttpOnly');
  check(/SameSite=Lax/i.test(rawCookie), 'la cookie no tiene SameSite');

  // falsificaciones propias del formato con varias sesiones
  const multi = (ses, act) => `amigo_session=${firmar({
    ses, act, iss: 'amigo-secreto', aud: 'amigo-secreto/app', iat: ahora(), exp: ahora() + 3600,
  })}`;
  // La entrada buena se toma del token vivo: si usáramos v:0 a mano, los casos
  // de abajo se rechazarían por versión vieja y no por lo que queremos probar.
  const entrada = { ...payload.ses[0] };
  const multiIntentos = [
    ['lista vacía', multi([], gidReal)],
    ['grupo duplicado', multi([entrada, entrada], gidReal)],
    ['activa fuera de la lista', multi([entrada], crypto.randomUUID())],
    ['más sesiones que el máximo', multi([entrada, ...Array.from({ length: 10 }, () => ({ g: crypto.randomUUID(), m: miId, v: 0 }))], entrada.g)],
    ['sesión de un grupo ajeno', multi([{ g: crypto.randomUUID(), m: crypto.randomUUID(), v: 0 }], gidReal)],
    ['otro miembro del grupo real', multi([{ ...entrada, m: crypto.randomUUID() }], gidReal)],
    ['versión inventada', multi([{ ...entrada, v: 7 }], gidReal)],
    ['tipos equivocados', multi([{ g: 1, m: 2, v: '0' }], gidReal)],
  ];
  for (const [nombre, cookie] of multiIntentos) {
    const r = await call('/group', { cookie });
    check(r.status === 401, `se aceptó una sesión falsa: ${nombre} (status ${r.status})`);
  }
  // una sesión válida mezclada con una inventada: la buena vale, la otra se descarta
  const mezcla = await call('/me', { cookie: multi([entrada, { g: crypto.randomUUID(), m: miId, v: 0 }], entrada.g) });
  check(mezcla.status === 200 && mezcla.json.sesiones.length === 1,
    'una sesión inventada mezclada con una válida no se descartó');


  // ============ exposición de datos ============
  const union = await call('/groups/join', { method: 'POST', body: { code: codigo, name: 'Invitado', pin: '4321' } });
  check(union.status === 201, 'no se pudo unir al grupo');
  const vistaInvitado = (await call('/me', { cookie: union.cookie })).json;
  const vistaAdmin = (await call('/me', { cookie: cookieAdmin2 })).json;

  check(vistaInvitado.group.members.every((m) => m.id === undefined), 'un participante recibe ids internos');
  check(vistaInvitado.group.exclusions === undefined, 'un participante recibe las exclusiones');
  check(vistaInvitado.group.revealedCount === undefined, 'un participante recibe el conteo de revelados');
  check(vistaInvitado.me.id === undefined, 'el payload propio incluye el id interno');
  check(vistaAdmin.group.members.every((m) => m.id), 'al organizador le faltan los ids que necesita');
  const crudo = JSON.stringify(vistaInvitado) + JSON.stringify(vistaAdmin);
  check(!/pinHash|scrypt|tokenVersion|revealedAt|assignments/i.test(crudo), 'se filtran campos internos');

  // ============ límites por IP ============
  const r1 = await call('/groups', { method: 'POST', body: { groupName: 'B', yourName: 'Alguien', pin: '1111' } });
  const r2 = await call('/groups', { method: 'POST', body: { groupName: 'C', yourName: 'Alguien', pin: '1111' } });
  check(r1.status === 201 && r2.status === 429,
    `el límite de creación de grupos no actuó (${r1.status}, ${r2.status})`);
  check(r2.headers.get('retry-after') !== null, 'falta la cabecera Retry-After');

  // ============ bloqueo por cuenta (fuerza bruta del PIN) ============
  for (let i = 0; i < 3; i += 1) {
    await call('/login', { method: 'POST', body: { code: codigo, name: 'Invitado', pin: '0000' } });
  }
  const bloqueado = await call('/login', { method: 'POST', body: { code: codigo, name: 'Invitado', pin: '4321' } });
  check(bloqueado.status === 429, `el PIN correcto debió quedar bloqueado tras 3 fallos, dio ${bloqueado.status}`);
  // y el bloqueo es por cuenta, no tumba a los demás
  const otra = await call('/login', { method: 'POST', body: { code: codigo, name: 'Organizadora', pin: '1234' } });
  check(otra.status === 200, 'el bloqueo de una cuenta afectó a otra');

  // ============ cabeceras y superficie ============
  const salud = await call('/health');
  check(salud.headers.get('x-powered-by') === null, 'se anuncia el framework en X-Powered-By');
  check(salud.headers.get('cache-control') === 'no-store', 'las respuestas del API son cacheables');
  check(salud.headers.get('x-content-type-options') === 'nosniff', 'falta nosniff');

  // cuerpo gigante rechazado sin procesar
  const gordo = await call('/login', { method: 'POST', body: { code: 'ABC123', name: 'x'.repeat(200000), pin: '1234' } });
  check(gordo.status === 413, `un cuerpo de 200 KB debió rechazarse, dio ${gordo.status}`);

  // error interno sin detalles
  const noExiste = await call('/no-existe');
  check([401, 404].includes(noExiste.status), `ruta desconocida devolvió ${noExiste.status}`);
  check(!/stack|at \/|node_modules/i.test(JSON.stringify(noExiste.json)), 'la respuesta de error filtra detalles internos');
} catch (err) {
  console.error('la prueba se cortó:', err);
  cerrar(1);
}

if (fallos.length) {
  console.log('FALLAS DE SEGURIDAD:\n- ' + fallos.join('\n- '));
  cerrar(1);
}
console.log('== SEGURIDAD OK == sesiones falsas rechazadas, revocación, límites por IP y por cuenta, datos mínimos');
cerrar(0);
