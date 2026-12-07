import { SignJWT, jwtVerify } from 'jose';
import { config } from './config.js';

const ALG = 'HS256';

/** Tope de grupos simultáneos en una cookie (y freno al tamaño del token). */
export const MAX_SESIONES = 10;

/**
 * Token de sesión. Lleva varias sesiones a la vez —una por grupo— y cuál está
 * activa, para que una misma persona pueda estar en el amigo secreto de la
 * familia y en el de la oficina sin tener que entrar y salir.
 *
 * Contenido mínimo a propósito: ids y versión de credencial, nada de nombres.
 * El payload de un JWT es legible por cualquiera que tenga la cookie.
 *
 *   { ses: [{ g: grupoId, m: miembroId, v: tokenVersion }], act: grupoId }
 */
export function signSession({ sesiones, activa }) {
  const recortadas = sesiones.slice(-MAX_SESIONES); // si se pasa, se va la más vieja
  const activaValida = recortadas.some((s) => s.groupId === activa)
    ? activa
    : recortadas[recortadas.length - 1]?.groupId;

  return new SignJWT({
    ses: recortadas.map((s) => ({ g: s.groupId, m: s.memberId, v: s.tokenVersion })),
    act: activaValida,
  })
    .setProtectedHeader({ alg: ALG, typ: 'JWT' })
    .setIssuedAt()
    .setIssuer(config.jwt.issuer)
    .setAudience(config.jwt.audience)
    .setExpirationTime(config.jwt.ttl)
    .sign(config.jwt.secret);
}

function normalizarEntrada(entrada) {
  if (!entrada || typeof entrada !== 'object') return null;
  const { g, m, v } = entrada;
  if (typeof g !== 'string' || typeof m !== 'string' || !Number.isInteger(v)) return null;
  return { groupId: g, memberId: m, tokenVersion: v };
}

/**
 * Verifica firma, emisor, audiencia y expiración sin tocar disco ni base de datos.
 * Es la primera barrera: una cookie inventada se descarta acá, barato.
 * Devuelve null si el token no sirve (nunca lanza).
 */
export async function verifySession(token) {
  if (typeof token !== 'string' || token.length < 20 || token.length > 4096) return null;
  try {
    const { payload } = await jwtVerify(token, config.jwt.secret, {
      algorithms: [ALG], // fijo: corta el ataque de "alg: none" y la confusión de algoritmos
      issuer: config.jwt.issuer,
      audience: config.jwt.audience,
      clockTolerance: 5,
    });

    // Formato viejo (una sola sesión): se acepta para no echar a quien ya estaba.
    if (typeof payload.sub === 'string' && typeof payload.gid === 'string') {
      if (!Number.isInteger(payload.ver)) return null;
      return {
        sesiones: [{ groupId: payload.gid, memberId: payload.sub, tokenVersion: payload.ver }],
        activa: payload.gid,
      };
    }

    if (!Array.isArray(payload.ses) || payload.ses.length === 0) return null;
    if (payload.ses.length > MAX_SESIONES) return null;
    const sesiones = payload.ses.map(normalizarEntrada);
    if (sesiones.some((s) => s === null)) return null;
    // Sin grupos repetidos: dos entradas del mismo grupo serían ambiguas.
    if (new Set(sesiones.map((s) => s.groupId)).size !== sesiones.length) return null;
    if (typeof payload.act !== 'string' || !sesiones.some((s) => s.groupId === payload.act)) return null;

    return { sesiones, activa: payload.act };
  } catch {
    return null;
  }
}
