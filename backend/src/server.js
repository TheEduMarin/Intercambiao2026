import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import cookieParser from 'cookie-parser';
import cors from 'cors';
import { attachSession } from './auth.js';
import * as db from './db.js';
import { config } from './config.js';
import { rateLimit } from './ratelimit.js';
import { securityHeaders } from './security.js';
import { createGeoFilter } from './geofilter.js';
import { authRouter } from './routes/auth.js';
import { groupRouter } from './routes/group.js';
import { schedulerMiddleware, startScheduler } from './scheduler.js';
import { HttpError } from './validate.js';

const app = express();

app.disable('x-powered-by'); // no anunciar con qué está hecho
// Clave para el rate limit: solo confiar en X-Forwarded-For si de verdad hay un
// proxy delante. Sin proxy, cualquiera falsea la cabecera y se salta los límites.
app.set('trust proxy', config.trustProxy);

// Red de seguridad para el error de despliegue más fácil de cometer: hay un proxy
// delante pero TRUST_PROXY quedó apagado, así que todos los usuarios cuentan como
// una sola IP y el rate limit los deja fuera a todos juntos. Avisa una vez.
let avisoProxy = false;
app.use((req, _res, next) => {
  if (!avisoProxy && config.trustProxy === false && req.headers['x-forwarded-for']) {
    avisoProxy = true;
    console.warn(
      '[config] Llegan cabeceras X-Forwarded-For pero TRUST_PROXY está apagado. ' +
        'Si hay un proxy delante, poné TRUST_PROXY=1: sin eso los límites por IP ' +
        'cuentan a todos los usuarios como uno solo y el filtro geográfico no ve ' +
        'la IP real.',
    );
  }
  next();
});

app.use(securityHeaders);
// Freno general antes de tocar nada: para un flood de curls esto es casi todo el costo.
app.use(
  rateLimit({
    windowMs: 5 * 60 * 1000,
    max: config.rate.globalMax,
    message: 'Demasiadas peticiones desde esta conexión. Esperá unos minutos',
  }),
);
// CORS antes del geofiltro: así el 403 llega con las cabeceras que el navegador
// necesita para dejar que la página lea el mensaje en vez de mostrar un error de CORS.
app.use(cors({ origin: config.corsOrigins, credentials: true, maxAge: 600 }));
// Solo al API: la página debe poder cargar para mostrar el aviso de región en
// vez de un JSON crudo en pantalla.
app.use('/api', createGeoFilter());
app.use(express.json({ limit: '8kb' }));
app.use(cookieParser());
// Los sorteos programados que ya vencieron, antes de que nadie lea el estado.
app.use(schedulerMiddleware);
// Verifica la firma del JWT (sin disco ni base) y recién ahí busca al participante.
app.use(attachSession);

// Devuelve también la IP que el servidor atribuye a quien pregunta. Es su propia
// IP, así que no revela nada ajeno, y permite comprobar de un vistazo si
// TRUST_PROXY quedó bien: si aquí aparece una dirección interna o la del borde
// del proveedor, los límites por IP están contando a todos como uno solo.
app.get('/api/health', (req, res) => res.json({ ok: true, ip: req.ip }));
app.use('/api', authRouter);
app.use('/api', groupRouter);

app.use('/api', (_req, res) => res.status(404).json({ error: 'Ruta no encontrada' }));

// ---- frontend compilado (mismo origen que el API) ----
const hayFrontend = fs.existsSync(path.join(config.staticDir, 'index.html'));
if (hayFrontend) {
  app.use(
    express.static(config.staticDir, {
      index: false,
      maxAge: '1y', // los assets llevan hash en el nombre: un deploy nuevo cambia la URL
      setHeaders: (res, archivo) => {
        if (archivo.endsWith('index.html')) res.setHeader('Cache-Control', 'no-cache');
      },
    }),
  );
  // Cualquier otra ruta devuelve la app (es una SPA), menos el API.
  app.use((req, res, next) => {
    if (req.method !== 'GET' || req.path.startsWith('/api')) return next();
    // index.html siempre se revalida: es lo que apunta a los assets nuevos.
    res.set('Cache-Control', 'no-cache');
    res.sendFile(path.join(config.staticDir, 'index.html'));
  });
}

// eslint-disable-next-line no-unused-vars -- Express identifica el error handler por los 4 argumentos
app.use((err, _req, res, _next) => {
  if (err instanceof HttpError) return res.status(err.status).json({ error: err.message });
  if (err?.type === 'entity.parse.failed') return res.status(400).json({ error: 'JSON inválido' });
  if (err?.type === 'entity.too.large') return res.status(413).json({ error: 'El contenido es demasiado grande' });
  // Nada de stack traces ni detalles internos hacia afuera.
  console.error('[error]', err);
  return res.status(500).json({ error: 'Algo falló en el servidor' });
});

async function arrancar() {
  // Primero el almacenamiento: si no se puede abrir, es mejor no levantar el
  // servidor que atender con una base vacía y hacer creer que se perdió todo.
  try {
    const info = await db.init();
    console.log(`[db] ${db.backendName} listo (${info.grupos} grupo(s) cargados)`);
  } catch (err) {
    console.error(`[db] no se pudo abrir el almacenamiento (${db.backendName}): ${err.message}`);
    process.exit(1);
  }

  startScheduler();

  app.listen(config.port, () => {
    console.log(`amigo-secreto API en http://localhost:${config.port} (${config.isProd ? 'producción' : 'desarrollo'})`);
    // El modo de IP decide si los límites funcionan: conviene verlo en los logs.
    console.log(
      config.trustProxy === false
        ? '[config] TRUST_PROXY apagado: la IP se toma de la conexión directa. Correcto si NO hay proxy delante.'
        : `[config] TRUST_PROXY=${config.trustProxy}: la IP se toma de X-Forwarded-For. Correcto solo si hay un proxy delante.`,
    );
    console.log(
      hayFrontend
        ? `[web] sirviendo el frontend desde ${config.staticDir}`
        : `[web] sin frontend compilado en ${config.staticDir} (solo API). Corré "npm run build" en frontend/`,
    );
    if (config.isProd && !config.database.url) {
      console.warn(
        '[db] ATENCIÓN: en producción sin DATABASE_URL. Si el disco de la plataforma ' +
          'es efímero, los grupos se pierden en cada redespliegue.',
      );
    }
  });
}

arrancar();
