/**
 * Rate limiting en memoria, sin dependencias.
 *
 * Dos reglas de diseño:
 *  - El contador no puede crecer sin límite (sería el DoS que intenta evitar):
 *    hay barrido periódico y tope de claves con desalojo de las más viejas.
 *  - La clave es la IP normalizada. En IPv6 se agrupa por /64, porque a un
 *    atacante le sobran direcciones dentro de su propio bloque.
 */

const MAX_KEYS = 20000;
const SWEEP_MS = 60000;

/** ::ffff:1.2.3.4 -> 1.2.3.4 ; 2001:db8:a:b:c:d:e:f -> 2001:db8:a:b::/64 */
export function normalizeIp(ip) {
  if (!ip) return 'desconocida';
  let value = String(ip);
  if (value.startsWith('::ffff:')) value = value.slice(7);
  if (value.includes(':')) {
    const groups = value.split(':');
    if (groups.length > 4) return `${groups.slice(0, 4).join(':')}::/64`;
  }
  return value;
}

class FixedWindow {
  constructor(windowMs, max) {
    this.windowMs = windowMs;
    this.max = max;
    this.hits = new Map(); // clave -> { count, resetAt }
    const timer = setInterval(() => this.sweep(), SWEEP_MS);
    timer.unref?.();
  }

  sweep() {
    const now = Date.now();
    for (const [key, entry] of this.hits) {
      if (entry.resetAt <= now) this.hits.delete(key);
    }
    // Si aún así hay demasiadas claves, se van las que expiran primero.
    if (this.hits.size > MAX_KEYS) {
      const porVencer = [...this.hits.entries()].sort((a, b) => a[1].resetAt - b[1].resetAt);
      for (const [key] of porVencer.slice(0, this.hits.size - MAX_KEYS)) this.hits.delete(key);
    }
  }

  /** Suma un intento y devuelve cuántos van en la ventana actual. */
  increment(key) {
    const now = Date.now();
    let entry = this.hits.get(key);
    if (!entry || entry.resetAt <= now) {
      entry = { count: 0, resetAt: now + this.windowMs };
      if (this.hits.size >= MAX_KEYS) this.sweep();
      this.hits.set(key, entry);
    }
    entry.count += 1;
    return entry.count;
  }

  /** Cuántos intentos van, sin sumar uno. */
  count(key) {
    const entry = this.hits.get(key);
    if (!entry || entry.resetAt <= Date.now()) return 0;
    return entry.count;
  }

  retryAfter(key) {
    const entry = this.hits.get(key);
    if (!entry) return Math.ceil(this.windowMs / 1000);
    return Math.max(1, Math.ceil((entry.resetAt - Date.now()) / 1000));
  }

  clear(key) {
    this.hits.delete(key);
  }
}

/** Middleware de Express: permite `max` peticiones por ventana y corta la siguiente. */
export function rateLimit({ windowMs, max, message }) {
  const window = new FixedWindow(windowMs, max);
  const middleware = (req, res, next) => {
    const key = normalizeIp(req.ip);
    if (window.increment(key) > max) {
      const retryAfter = window.retryAfter(key);
      res.set('Retry-After', String(retryAfter));
      return res.status(429).json({ error: message, retryAfter });
    }
    return next();
  };
  middleware.window = window; // expuesto para los tests
  return middleware;
}

/**
 * Freno por cuenta para el login: sin esto, un PIN de 4 dígitos son 10 000
 * combinaciones y el límite por IP no alcanza (basta cambiar de IP).
 * Se cuentan solo los intentos fallidos; un login correcto limpia el contador.
 */
export function createLockout({ windowMs, max, message }) {
  const window = new FixedWindow(windowMs, max);
  return {
    /** Bloquea en cuanto se alcanzó el tope de fallos (el intento número `max+1` ya no entra). */
    check(key) {
      if (window.count(key) < max) return null;
      return { message, retryAfter: window.retryAfter(key) };
    },
    fail(key) {
      window.increment(key);
    },
    succeed(key) {
      window.clear(key);
    },
    window,
  };
}
