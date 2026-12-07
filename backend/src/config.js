import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const isProd = process.env.NODE_ENV === 'production';

const DATA_DIR = process.env.DATA_DIR
  ? path.resolve(process.env.DATA_DIR)
  : path.resolve(import.meta.dirname, '..', 'data');

/**
 * Secreto para firmar los JWT.
 * En producción es obligatorio por variable de entorno: si el proceso se reinicia
 * con otro secreto, todas las sesiones se caen. En desarrollo se genera uno y se
 * guarda en disco para no tener que volver a entrar en cada reinicio.
 */
function loadJwtSecret() {
  const fromEnv = process.env.JWT_SECRET?.trim();
  if (fromEnv) {
    if (fromEnv.length < 32) {
      throw new Error('JWT_SECRET debe tener al menos 32 caracteres');
    }
    return new TextEncoder().encode(fromEnv);
  }
  if (isProd) {
    throw new Error(
      'Falta JWT_SECRET. Generá uno con: node -e "console.log(require(\'crypto\').randomBytes(48).toString(\'base64url\'))"',
    );
  }
  const devFile = path.join(DATA_DIR, '.dev-jwt-secret');
  try {
    return new TextEncoder().encode(fs.readFileSync(devFile, 'utf8').trim());
  } catch {
    const generated = crypto.randomBytes(48).toString('base64url');
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(devFile, generated, { mode: 0o600 });
    console.warn('[config] JWT_SECRET no definido: generé uno de desarrollo en data/.dev-jwt-secret');
    return new TextEncoder().encode(generated);
  }
}

/**
 * `trust proxy` de Express espera tipos distintos: número = cuántos saltos de
 * proxy creer, booleano, o una cadena con IPs/redes. Una variable de entorno
 * siempre llega como texto, y Express trata el texto como lista de IPs: sin esta
 * conversión, TRUST_PROXY=1 no haría absolutamente nada.
 */
function parseBool(raw, porDefecto) {
  if (raw === undefined || raw === null || raw === '') return porDefecto;
  return !['false', '0', 'no', 'off'].includes(String(raw).trim().toLowerCase());
}

function parseTrustProxy(raw) {
  if (raw === undefined || raw === null || raw === '') return false;
  const value = String(raw).trim();
  const lower = value.toLowerCase();
  if (['false', '0', 'no', 'off'].includes(lower)) return false;
  if (['true', 'yes', 'on'].includes(lower)) return true;
  if (/^\d+$/.test(lower)) return Number(lower); // saltos de proxy
  return value; // 'loopback', 'uniquelocal' o una lista de IPs/CIDR
}

export const config = {
  isProd,
  port: Number(process.env.PORT ?? 4000),
  dataDir: DATA_DIR,
  // Detrás de un proxy (Render, Fly, Nginx) hay que confiar en X-Forwarded-For para
  // saber la IP real. Sin proxy debe quedar apagado: si no, cualquiera falsea la
  // cabecera y evade el rate limit.
  trustProxy: parseTrustProxy(process.env.TRUST_PROXY),
  corsOrigins: (process.env.CORS_ORIGIN ?? 'http://localhost:5173,http://127.0.0.1:5173')
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean),
  cookieName: 'amigo_session',
  // El mismo proceso sirve el frontend compilado: un solo servicio, un solo
  // origen y la cookie de sesión deja de ser de terceros (que los navegadores
  // ya bloquean). Vacío = solo API.
  staticDir: process.env.STATIC_DIR
    ? path.resolve(process.env.STATIC_DIR)
    : path.resolve(import.meta.dirname, '..', '..', 'frontend', 'dist'),
  jwt: {
    secret: loadJwtSecret(),
    issuer: 'amigo-secreto',
    audience: 'amigo-secreto/app',
    ttl: '30d',
    ttlMs: 30 * 24 * 60 * 60 * 1000,
  },
  // Almacenamiento: con DATABASE_URL se usa Postgres; sin ella, un archivo JSON
  // local. En planes gratuitos el disco suele ser efímero, así que en producción
  // lo correcto es Postgres gestionado.
  database: {
    url: process.env.DATABASE_URL?.trim() ?? '',
    // 'verify' (normal) | 'no-verify' (sin comprobar el certificado) | 'off' (sin TLS)
    ssl: process.env.DATABASE_SSL?.trim() ?? 'verify',
    // Certificado de la CA del proveedor, en PEM. Hace falta cuando usa su propia
    // PKI y no una CA pública: Supabase, por ejemplo, firma con "Supabase Root
    // 2021 CA", que no está en el almacén de confianza de Node. Con esto se puede
    // verificar de verdad el servidor en vez de apagar la comprobación.
    caCert: process.env.DATABASE_CA_CERT?.trim() ?? '',
  },

  // Filtro geográfico: los rangos del país salen de src/data/country-prefixes.json
  // (generado con scripts/update-prefixes.mjs a partir de los datos de los RIR).
  geo: {
    // Apagado por defecto: filtrar por país frena ruido automatizado, pero no es
    // un control de acceso (cualquier VPN lo pasa) y en cambio sí deja fuera a
    // gente legítima de viaje o detrás de ciertos CGNAT. Se enciende con
    // GEOFILTER=on cuando se quiera.
    enabled: parseBool(process.env.GEOFILTER, false),
    // IP o CIDR extra siempre permitidos, separados por coma (un amigo de viaje).
    extra: (process.env.GEO_ALLOW_EXTRA ?? '').split(',').map((v) => v.trim()).filter(Boolean),
    // En producción las IP internas NO pasan: así, si TRUST_PROXY quedó mal, el
    // filtro falla ruidosamente en vez de quedar desactivado sin que nadie lo note.
    allowLocal: parseBool(process.env.GEO_ALLOW_LOCAL, !isProd),
  },

  // Límites por IP. Configurables para poder apretarlos en producción o
  // aflojarlos en las pruebas sin tocar código.
  rate: {
    globalMax: Number(process.env.RATE_GLOBAL_MAX ?? 1200), // por 5 min
    createMax: Number(process.env.RATE_CREATE_MAX ?? 5), // grupos por hora
    joinMax: Number(process.env.RATE_JOIN_MAX ?? 15), // registros por hora
    loginMax: Number(process.env.RATE_LOGIN_MAX ?? 20), // intentos por 15 min
    loginFailMax: Number(process.env.RATE_LOGIN_FAIL_MAX ?? 5), // fallos por cuenta / 15 min
    writeMax: Number(process.env.RATE_WRITE_MAX ?? 60), // escrituras por 5 min
  },
  limits: {
    // Topes duros: la base vive en memoria, así que no puede crecer sin freno.
    maxMembersPerGroup: Number(process.env.MAX_MEMBERS_PER_GROUP ?? 60),
    maxGroups: Number(process.env.MAX_GROUPS ?? 2000),
    // Los grupos se borran solos pasado este tiempo (también es política de privacidad).
    retentionDays: Number(process.env.RETENTION_DAYS ?? 90),
  },
};
