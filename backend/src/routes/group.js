import { Router } from 'express';
import * as db from '../db.js';
import { requireAdmin, requireSession } from '../auth.js';
import { rateLimit } from '../ratelimit.js';
import { config } from '../config.js';
import { drawAssignments } from '../draw.js';
import { serializeGroup, serializeMe } from '../serialize.js';
import { HttpError, cleanInstant, cleanText } from '../validate.js';
import { MAX_SCHEDULE_AHEAD_MS, MIN_MEMBERS, MIN_SCHEDULE_AHEAD_MS } from '../constants.js';

const router = Router();
router.use(requireSession);
// Tope general de escrituras por IP: el polling de lectura es mucho más frecuente
// que los cambios, así que acá el límite puede ser estrecho sin molestar a nadie.
const escrituraLimiter = rateLimit({
  windowMs: 5 * 60 * 1000,
  max: config.rate.writeMax,
  message: 'Demasiados cambios seguidos. Esperá un momento',
});
router.use(['/me', '/group'], (req, res, next) =>
  (req.method === 'GET' ? next() : escrituraLimiter(req, res, next)),
);

/** Vuelve a leer el grupo desde el estado escrito (req.auth apunta a la copia en cache). */
function liveGroup(data, req) {
  const group = data.groups[req.auth.group.id];
  if (!group) throw new HttpError(404, 'El grupo ya no existe');
  return group;
}

router.get('/group', (req, res) => {
  res.json({ group: serializeGroup(req.auth.group, req.auth.member.id) });
});

/** Cada uno edita su propia lista de deseos. */
router.patch('/me', async (req, res, next) => {
  try {
    const wishlist = cleanText(req.body?.wishlist, { max: 500, label: 'La lista de deseos' });
    const member = await db.write((data) => {
      const group = liveGroup(data, req);
      const target = group.members.find((m) => m.id === req.auth.member.id);
      target.wishlist = wishlist;
      return target;
    });
    res.json({ me: serializeMe(member) });
  } catch (err) {
    next(err);
  }
});

/** Solo el organizador: datos del evento (nombre, presupuesto, fecha). */
router.patch('/group', requireAdmin, async (req, res, next) => {
  try {
    const patch = {};
    if (req.body?.name !== undefined) {
      patch.name = cleanText(req.body.name, { max: 60, label: 'El nombre del grupo' });
      if (!patch.name) throw new HttpError(400, 'El grupo necesita un nombre');
    }
    if (req.body?.description !== undefined) {
      patch.description = cleanText(req.body.description, { max: 300, label: 'La descripción' });
    }
    if (req.body?.budget !== undefined) {
      patch.budget = cleanText(req.body.budget, { max: 40, label: 'El presupuesto' });
    }
    if (req.body?.exchangeDate !== undefined) {
      patch.exchangeDate = cleanText(req.body.exchangeDate, { max: 40, label: 'La fecha' });
    }

    const group = await db.write((data) => {
      const live = liveGroup(data, req);
      Object.assign(live, patch);
      return live;
    });
    res.json({ group: serializeGroup(group, req.auth.member.id) });
  } catch (err) {
    next(err);
  }
});

/** Solo el organizador y antes del sorteo: sacar a alguien del grupo. */
router.delete('/group/members/:memberId', requireAdmin, async (req, res, next) => {
  try {
    const group = await db.write((data) => {
      const live = liveGroup(data, req);
      if (live.drawnAt) throw new HttpError(409, 'El sorteo ya se hizo, no se puede cambiar la lista');
      const target = live.members.find((m) => m.id === req.params.memberId);
      if (!target) throw new HttpError(404, 'Ese participante no está en el grupo');
      if (target.isAdmin) throw new HttpError(400, 'El organizador no puede sacarse del grupo');
      live.members = live.members.filter((m) => m.id !== target.id);
      live.exclusions = (live.exclusions ?? []).filter((pair) => !pair.includes(target.id));
      // Su sesión muere con el registro: el JWT ya no encuentra a quién apunta.
      return live;
    });
    res.json({ group: serializeGroup(group, req.auth.member.id) });
  } catch (err) {
    next(err);
  }
});

/**
 * Solo el organizador: pares que no deben tocarse (parejas, hermanos).
 * Se reemplaza la lista completa para que el frontend solo tenga que mandar el estado final.
 */
router.put('/group/exclusions', requireAdmin, async (req, res, next) => {
  try {
    const pairs = Array.isArray(req.body?.pairs) ? req.body.pairs : null;
    if (!pairs) throw new HttpError(400, 'Se espera { pairs: [[idA, idB], ...] }');

    const group = await db.write((data) => {
      const live = liveGroup(data, req);
      if (live.drawnAt) throw new HttpError(409, 'El sorteo ya se hizo, las exclusiones ya no aplican');
      const ids = new Set(live.members.map((m) => m.id));
      const seen = new Set();
      const clean = [];
      for (const pair of pairs) {
        if (!Array.isArray(pair) || pair.length !== 2) throw new HttpError(400, 'Cada exclusión son dos participantes');
        const [a, b] = pair;
        if (!ids.has(a) || !ids.has(b)) throw new HttpError(400, 'Hay una exclusión con alguien que no está en el grupo');
        if (a === b) throw new HttpError(400, 'No tiene sentido excluir a alguien de sí mismo');
        const key = [a, b].sort().join('|'); // el par es simétrico
        if (seen.has(key)) continue;
        seen.add(key);
        clean.push([a, b]);
      }
      live.exclusions = clean;
      return live;
    });
    res.json({ group: serializeGroup(group, req.auth.member.id) });
  } catch (err) {
    next(err);
  }
});

/**
 * Solo el organizador: programa el sorteo automático.
 * Recibe un instante ISO (UTC) o null para cancelar. El contador que ven los
 * participantes se calcula en el navegador, así cada uno lo ve en su propia hora.
 */
router.put('/group/schedule', requireAdmin, async (req, res, next) => {
  try {
    const raw = req.body?.drawAt;
    const cancel = raw === null || raw === '' || raw === undefined;
    let drawAt = null;
    if (!cancel) {
      const date = cleanInstant(raw);
      const delta = date.getTime() - Date.now();
      if (delta < MIN_SCHEDULE_AHEAD_MS) {
        throw new HttpError(400, 'Programa el sorteo al menos un minuto en el futuro');
      }
      if (delta > MAX_SCHEDULE_AHEAD_MS) {
        throw new HttpError(400, 'No se puede programar el sorteo con más de un año de anticipación');
      }
      drawAt = date.toISOString();
    }

    const group = await db.write((data) => {
      const live = liveGroup(data, req);
      if (live.drawnAt) throw new HttpError(409, 'El sorteo ya se hizo');
      live.drawAt = drawAt;
      live.autoDrawStatus = null; // una programación nueva borra el aviso anterior
      return live;
    });
    res.json({ group: serializeGroup(group, req.auth.member.id) });
  } catch (err) {
    next(err);
  }
});

/** Solo el organizador: el sorteo. Una sola vez; para repetirlo hay que reiniciarlo. */
router.post('/group/draw', requireAdmin, async (req, res, next) => {
  try {
    const group = await db.write((data) => {
      const live = liveGroup(data, req);
      if (live.drawnAt) throw new HttpError(409, 'El sorteo ya se hizo');
      if (live.members.length < MIN_MEMBERS) {
        throw new HttpError(400, `Se necesitan al menos ${MIN_MEMBERS} participantes`);
      }

      const assignments = drawAssignments(
        live.members.map((m) => m.id),
        live.exclusions ?? [],
      );
      if (!assignments) {
        throw new HttpError(409, 'Las exclusiones no dejan ninguna combinación posible. Quita alguna e intenta de nuevo');
      }
      live.assignments = assignments;
      live.drawnAt = new Date().toISOString();
      live.drawAt = null; // sortear a mano cancela la programación
      live.autoDrawStatus = null;
      return live;
    });
    res.json({ group: serializeGroup(group, req.auth.member.id) });
  } catch (err) {
    next(err);
  }
});

/**
 * Solo el organizador: borra el sorteo para volver a hacerlo.
 * Solo se permite si nadie vio todavía a quién le tocó.
 */
router.post('/group/reset-draw', requireAdmin, async (req, res, next) => {
  try {
    const group = await db.write((data) => {
      const live = liveGroup(data, req);
      if (!live.drawnAt) throw new HttpError(409, 'Todavía no hay sorteo que reiniciar');
      const revealed = live.members.filter((m) => m.revealedAt);
      if (revealed.length > 0) {
        throw new HttpError(409, `No se puede reiniciar: ${revealed.length} participante(s) ya vieron su resultado`);
      }
      live.assignments = {};
      live.drawnAt = null;
      live.autoDrawStatus = null;
      return live;
    });
    res.json({ group: serializeGroup(group, req.auth.member.id) });
  } catch (err) {
    next(err);
  }
});

/**
 * A quién le regalo yo. Único endpoint que revela una asignación, y solo la propia.
 * La primera consulta marca revealedAt (para saber quién ya lo vio).
 */
router.get('/assignment', async (req, res, next) => {
  try {
    const result = await db.write((data) => {
      const live = liveGroup(data, req);
      if (!live.drawnAt) return { drawn: false, receiver: null };
      const me = live.members.find((m) => m.id === req.auth.member.id);
      const receiverId = live.assignments?.[me.id];
      const receiver = live.members.find((m) => m.id === receiverId);
      if (!receiver) throw new HttpError(500, 'El sorteo quedó inconsistente, avisa al organizador');
      if (!me.revealedAt) me.revealedAt = new Date().toISOString();
      return {
        drawn: true,
        drawnAt: live.drawnAt,
        receiver: { id: receiver.id, name: receiver.name, wishlist: receiver.wishlist ?? '' },
      };
    });
    res.json(result);
  } catch (err) {
    next(err);
  }
});

export { router as groupRouter };
