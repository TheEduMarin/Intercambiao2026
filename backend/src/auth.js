import crypto from 'node:crypto';
import { promisify } from 'node:util';
import * as db from './db.js';
import { config } from './config.js';
import { signSession, verifySession } from './jwt.js';

// scrypt asíncrono a propósito: la versión síncrona bloquea el event loop ~100 ms
// por intento, y un puñado de logins simultáneos bastaría para tumbar el servidor.
const scrypt = promisify(crypto.scrypt);

const KEY_LEN = 64;
// Alfabeto sin caracteres confundibles (0/O, 1/I/L): el código se comparte por chat.
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

export function newId() {
  return crypto.randomUUID();
}

export function newGroupCode(existingCodes) {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    let code = '';
    for (let i = 0; i < 6; i += 1) {
      code += CODE_ALPHABET[crypto.randomInt(CODE_ALPHABET.length)];
    }
    if (!existingCodes.has(code)) return code;
  }
  throw new Error('No se pudo generar un código de grupo único');
}

export async function hashPin(pin) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = await scrypt(String(pin), salt, KEY_LEN);
  return `scrypt:${salt}:${hash.toString('hex')}`;
}

export async function verifyPin(pin, stored) {
  if (typeof stored !== 'string') return false;
  const [scheme, salt, hash] = stored.split(':');
  if (scheme !== 'scrypt' || !salt || !hash) return false;
  const expected = Buffer.from(hash, 'hex');
  const actual = await scrypt(String(pin), salt, KEY_LEN);
  return expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
}

// Hash de relleno: cuando el nombre no existe igual se gasta el mismo tiempo,
// para que no se pueda deducir quién está en un grupo midiendo la respuesta.
const DUMMY_HASH = await hashPin(crypto.randomBytes(8).toString('hex'));

export async function burnTime() {
  await verifyPin('0000', DUMMY_HASH);
}

function cookieOptions() {
  return {
    httpOnly: true, // ni con XSS se puede leer el token desde JS
    sameSite: 'lax', // corta el CSRF en POST entre sitios sin romper los enlaces compartidos
    secure: config.isProd,
    maxAge: config.jwt.ttlMs,
    path: '/',
  };
}

/**
 * Abre (o reemplaza) la sesión de un grupo y la deja activa, conservando las
 * sesiones de los demás grupos que ya tuviera la persona.
 */
export async function startSession(res, { groupId, member, previas = [] }) {
  const sesiones = [
    ...previas.filter((s) => s.groupId !== groupId), // si ya estaba, se renueva
    { groupId, memberId: member.id, tokenVersion: member.tokenVersion ?? 0 },
  ];
  const token = await signSession({ sesiones, activa: groupId });
  res.cookie(config.cookieName, token, cookieOptions());
  return token;
}

/** Reescribe la cookie con la lista de sesiones dada (cambiar de grupo, salir de uno). */
export async function rewriteSession(res, { sesiones, activa }) {
  if (sesiones.length === 0) {
    clearSessionCookie(res);
    return null;
  }
  const token = await signSession({ sesiones, activa });
  res.cookie(config.cookieName, token, cookieOptions());
  return token;
}

/** Entradas crudas (para volver a firmar) a partir de lo que resolvió attachSession. */
export function sesionesCrudas(auth) {
  return (auth?.sesiones ?? []).map(({ group, member }) => ({
    groupId: group.id,
    memberId: member.id,
    tokenVersion: member.tokenVersion ?? 0,
  }));
}

export function clearSessionCookie(res) {
  res.clearCookie(config.cookieName, { ...cookieOptions(), maxAge: undefined });
}

/**
 * Resuelve las sesiones en req.auth sin exigir que exista ninguna.
 * Orden a propósito: primero la firma (criptografía pura, sin disco ni base) y
 * recién después la búsqueda en memoria. Una cookie inventada se descarta barato.
 *
 * req.auth queda con el grupo activo (group/member) y la lista completa de
 * grupos a los que esa persona tiene acceso, para el selector de la interfaz.
 */
export async function attachSession(req, res, next) {
  try {
    const token = req.cookies?.[config.cookieName];
    if (!token) return next();

    const claims = await verifySession(token);
    if (!claims) {
      clearSessionCookie(res); // cookie vencida o inválida: que el navegador deje de mandarla
      return next();
    }

    const data = await db.read();
    const resueltas = [];
    for (const entrada of claims.sesiones) {
      const group = data.groups[entrada.groupId];
      const member = group?.members.find((m) => m.id === entrada.memberId);
      // tokenVersion es lo que permite revocar: al cerrar sesión se incrementa y
      // todos los tokens viejos de esa persona dejan de valer. Un grupo borrado
      // o alguien sacado del grupo también caen acá.
      if (!group || !member || (member.tokenVersion ?? 0) !== entrada.tokenVersion) continue;
      resueltas.push({ group, member });
    }

    if (resueltas.length === 0) {
      clearSessionCookie(res);
      return next();
    }

    const activa = resueltas.find((s) => s.group.id === claims.activa) ?? resueltas[0];
    req.auth = { group: activa.group, member: activa.member, sesiones: resueltas };

    // Si alguna sesión dejó de valer, se reescribe la cookie para no seguir
    // arrastrando entradas muertas en cada petición.
    if (resueltas.length !== claims.sesiones.length) {
      await rewriteSession(res, { sesiones: sesionesCrudas(req.auth), activa: activa.group.id });
    }
    return next();
  } catch (err) {
    return next(err);
  }
}

export function requireSession(req, res, next) {
  if (!req.auth) return res.status(401).json({ error: 'Necesitas iniciar sesión' });
  return next();
}

export function requireAdmin(req, res, next) {
  if (!req.auth) return res.status(401).json({ error: 'Necesitas iniciar sesión' });
  if (!req.auth.member.isAdmin) {
    return res.status(403).json({ error: 'Solo el organizador del grupo puede hacer esto' });
  }
  return next();
}
