import { config } from './config.js';
import { crearVerificador, parseIp, esLocal, rangosPais } from './geo.js';

const MAX_LOGS = 20;

/**
 * Deja pasar solo las IP del país (más las excepciones configuradas).
 *
 * Dos exenciones a propósito:
 *  - `/api/health`: el monitor de la plataforma de hosting no está en Bolivia y
 *    si lo bloqueamos marca el servicio como caído.
 *  - `OPTIONS`: el preflight de CORS debe responderse para que el navegador
 *    pueda leer el 403 de la petición real y mostrar un mensaje entendible.
 */
export function createGeoFilter() {
  if (!config.geo.enabled) {
    console.log('[geo] filtro geográfico APAGADO: el API acepta conexiones de cualquier país');
    return (_req, _res, next) => next();
  }

  const verificador = crearVerificador({ extra: config.geo.extra });
  if (verificador.invalidos.length) {
    console.warn(`[geo] GEO_ALLOW_EXTRA tiene entradas inválidas y se ignoran: ${verificador.invalidos.join(', ')}`);
  }
  console.log(
    `[geo] filtro activo para ${rangosPais.paises.join(', ')} ` +
      `(${rangosPais.ipv4.length} rangos IPv4 y ${rangosPais.ipv6.length} IPv6, datos del ${rangosPais.generadoEl})` +
      `${verificador.extraCount ? `, más ${verificador.extraCount} excepción(es) manual(es)` : ''}` +
      `${config.geo.allowLocal ? ', las IP internas pasan' : ''}`,
  );

  let logueadas = 0;

  return (req, res, next) => {
    if (req.method === 'OPTIONS') return next();
    // Montado en /api, req.path llega sin ese prefijo: hay que reconstruir la ruta
    // completa o la exención del health check deja de aplicar (y la plataforma de
    // hosting marca el servicio como caído).
    if (`${req.baseUrl ?? ''}${req.path}` === '/api/health') return next();

    const parsed = parseIp(req.ip);
    const local = esLocal(parsed);
    if (local && config.geo.allowLocal) return next();
    if (!local && verificador.motivo(req.ip)) return next();

    if (logueadas < MAX_LOGS) {
      logueadas += 1;
      const pista = local
        ? ' <- es una IP interna: si hay un proxy delante, falta TRUST_PROXY=1 (sin eso el filtro no ve la IP real)'
        : '';
      console.warn(`[geo] bloqueada ${req.ip} en ${req.method} ${req.path}${pista}`);
      if (logueadas === MAX_LOGS) console.warn('[geo] (no se registran más bloqueos para no llenar el log)');
    }

    return res.status(403).json({
      error: `Esta app solo está disponible desde ${rangosPais.paises.join('/')}. ` +
        'Si estás de viaje o usando una VPN, pedile al organizador que habilite tu IP.',
      code: 'fuera_de_region',
      // Se devuelve la IP que vio el servidor: es la de quien pregunta, así que no
      // revela nada ajeno, y sirve para dos cosas: que pueda pedir que la habiliten,
      // y detectar al desplegar si TRUST_PROXY quedó mal (aparecería una IP interna).
      ip: req.ip,
    });
  };
}
