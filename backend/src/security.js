import { config } from './config.js';

// Sin scripts ni estilos en línea en el build, así que la política puede ser
// estricta de verdad: solo se carga lo que sirve este mismo origen.
const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' data:", // el favicon es un data: URI
  "font-src 'self'",
  "connect-src 'self'",
  "form-action 'self'",
  "base-uri 'self'",
  "frame-ancestors 'none'",
  "object-src 'none'",
].join('; ');

/**
 * Cabeceras de seguridad y de caché.
 *
 * La caché se trata distinto según qué se pide: las respuestas del API llevan
 * nombres y listas de deseos y no deben quedar guardadas en ningún lado, pero
 * los archivos del frontend sí conviene que se cacheen (llevan hash en el
 * nombre, así que un deploy nuevo cambia la URL).
 */
export function securityHeaders(req, res, next) {
  res.set('X-Content-Type-Options', 'nosniff');
  res.set('X-Frame-Options', 'DENY');
  res.set('Referrer-Policy', 'no-referrer');
  res.set('Cross-Origin-Opener-Policy', 'same-origin');
  res.set('Cross-Origin-Resource-Policy', 'same-site');
  res.set('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=()');
  res.set('Content-Security-Policy', CSP);
  if (config.isProd) {
    res.set('Strict-Transport-Security', 'max-age=15552000; includeSubDomains');
  }
  if (req.path.startsWith('/api')) {
    res.set('Cache-Control', 'no-store');
    res.set('Pragma', 'no-cache');
  }
  next();
}
