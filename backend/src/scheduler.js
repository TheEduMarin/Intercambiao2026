import * as db from './db.js';
import { drawAssignments } from './draw.js';
import { MIN_MEMBERS } from './constants.js';
import { config } from './config.js';

/** Grupos cuya hora programada ya pasó y que todavía no se sortearon. */
function dueGroups(data, now) {
  return Object.values(data.groups).filter(
    (g) => g.drawAt && !g.drawnAt && new Date(g.drawAt).getTime() <= now,
  );
}

/**
 * Ejecuta los sorteos programados que ya vencieron.
 * Si uno no se puede hacer (falta gente o las exclusiones no dejan combinación),
 * se cancela la programación y se guarda el motivo para que el organizador lo vea.
 */
export async function runDueDraws() {
  const data = await db.read();
  if (dueGroups(data, Date.now()).length === 0) return 0;

  return db.write((live) => {
    let hechos = 0;
    for (const group of dueGroups(live, Date.now())) {
      const stamp = new Date().toISOString();
      const assignments = drawAssignments(
        group.members.map((m) => m.id),
        group.exclusions ?? [],
      );
      if (!assignments) {
        group.autoDrawStatus = {
          ok: false,
          at: stamp,
          error:
            group.members.length < MIN_MEMBERS
              ? `El sorteo programado no se hizo: hacen falta al menos ${MIN_MEMBERS} participantes y hay ${group.members.length}.`
              : 'El sorteo programado no se hizo: las exclusiones no dejan ninguna combinación posible.',
        };
        group.drawAt = null; // no reintentamos en bucle: el organizador decide qué hacer
        continue;
      }
      group.assignments = assignments;
      group.drawnAt = stamp;
      group.drawAt = null;
      group.autoDrawStatus = { ok: true, at: stamp };
      hechos += 1;
      console.log(`[scheduler] sorteo automático del grupo ${group.code} (${group.members.length} participantes)`);
    }
    return hechos;
  });
}

/**
 * Borra los grupos viejos. Es a la vez higiene de memoria (la base vive en RAM)
 * y la política de retención que promete el aviso de privacidad.
 */
export async function purgeOldGroups() {
  const limite = Date.now() - config.limits.retentionDays * 24 * 60 * 60 * 1000;
  const data = await db.read();
  const vencidos = Object.values(data.groups).filter(
    (g) => new Date(g.createdAt).getTime() < limite,
  );
  if (vencidos.length === 0) return 0;
  return db.write((live) => {
    for (const g of vencidos) delete live.groups[g.id];
    console.log(`[scheduler] ${vencidos.length} grupo(s) borrados por antigüedad`);
    return vencidos.length;
  });
}

let inFlight = null;
let lastRun = 0;

/**
 * Versión con freno para llamar en cada request: así el sorteo ocurre a tiempo
 * aunque el proceso se haya reiniciado o el intervalo se haya retrasado.
 */
export async function ensureDueDraws() {
  if (inFlight) return inFlight;
  const now = Date.now();
  if (now - lastRun < 1000) return 0;
  lastRun = now;
  inFlight = runDueDraws()
    .catch((err) => {
      console.error('[scheduler] error ejecutando sorteos programados', err);
      return 0;
    })
    .finally(() => {
      inFlight = null;
    });
  return inFlight;
}

/** Middleware: antes de responder cualquier cosa, el estado ya está al día. */
export function schedulerMiddleware(_req, _res, next) {
  ensureDueDraws().then(
    () => next(),
    () => next(),
  );
}

export function startScheduler(intervalMs = 15000, purgeIntervalMs = 6 * 60 * 60 * 1000) {
  const sorteos = setInterval(() => {
    ensureDueDraws();
  }, intervalMs);
  const limpieza = setInterval(() => {
    purgeOldGroups().catch((err) => console.error('[scheduler] error purgando grupos', err));
  }, purgeIntervalMs);
  // No deben mantener vivo el proceso por sí solos.
  sorteos.unref?.();
  limpieza.unref?.();
  purgeOldGroups().catch(() => {});
  return { sorteos, limpieza };
}
