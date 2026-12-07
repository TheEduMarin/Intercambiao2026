import { Router } from 'express';
import * as db from './../db.js';
import {
  burnTime,
  clearSessionCookie,
  hashPin,
  newGroupCode,
  newId,
  rewriteSession,
  sesionesCrudas,
  startSession,
  verifyPin,
} from '../auth.js';
import { MAX_SESIONES } from '../jwt.js';
import { config } from '../config.js';
import { createLockout, rateLimit } from '../ratelimit.js';
import { serializeGroup, serializeMe, serializeSesiones } from '../serialize.js';
import { HttpError, cleanCode, cleanName, cleanPin, cleanText, normalizeForCompare } from '../validate.js';

const router = Router();

const MINUTO = 60 * 1000;

// Crear grupos y usuarios es lo que hace crecer la base: ahí van los topes más duros.
const crearGrupoLimiter = rateLimit({
  windowMs: 60 * MINUTO,
  max: config.rate.createMax,
  message: 'Demasiados grupos creados desde esta conexión. Probá de nuevo en un rato',
});
const unirseLimiter = rateLimit({
  windowMs: 60 * MINUTO,
  max: config.rate.joinMax,
  message: 'Demasiados intentos de unirse desde esta conexión. Probá de nuevo en un rato',
});
const loginLimiter = rateLimit({
  windowMs: 15 * MINUTO,
  max: config.rate.loginMax,
  message: 'Demasiados intentos de inicio de sesión. Esperá unos minutos',
});
// Por cuenta, no por IP: cambiar de IP es trivial, y un PIN de 4 dígitos
// son solo 10 000 combinaciones.
const loginLockout = createLockout({
  windowMs: 15 * MINUTO,
  max: config.rate.loginFailMax,
  message: 'Demasiados PIN incorrectos para este nombre. Esperá unos minutos',
});

/**
 * Sesiones que ya traía la persona. Se conservan al entrar a otro grupo, pero
 * con tope: mejor un error claro que echar en silencio al grupo más viejo.
 */
function sesionesPrevias(req) {
  const previas = sesionesCrudas(req.auth);
  if (previas.length >= MAX_SESIONES) {
    throw new HttpError(409, `Ya estás en ${MAX_SESIONES} grupos a la vez, que es el máximo. Salí de alguno para entrar a otro`);
  }
  return previas;
}

function findMemberByName(group, name) {
  const target = normalizeForCompare(name);
  return group.members.find((m) => normalizeForCompare(m.name) === target);
}

async function newMember({ name, pin, isAdmin = false }) {
  return {
    id: newId(),
    name,
    pinHash: await hashPin(pin),
    isAdmin,
    wishlist: '',
    joinedAt: new Date().toISOString(),
    revealedAt: null,
    tokenVersion: 0, // subirlo invalida las sesiones abiertas de esta persona
  };
}

/** Crea el grupo. Quien lo crea queda como organizador y entra con sesión abierta. */
router.post('/groups', crearGrupoLimiter, async (req, res, next) => {
  try {
    const groupName = cleanText(req.body?.groupName, { max: 60, label: 'El nombre del grupo' });
    if (!groupName) throw new HttpError(400, 'Ponle un nombre al grupo');
    const name = cleanName(req.body?.yourName);
    const pin = cleanPin(req.body?.pin);
    const description = cleanText(req.body?.description, { max: 300, label: 'La descripción' });
    const budget = cleanText(req.body?.budget, { max: 40, label: 'El presupuesto' });
    const exchangeDate = cleanText(req.body?.exchangeDate, { max: 40, label: 'La fecha' });
    const previas = sesionesPrevias(req);
    const admin = await newMember({ name, pin, isAdmin: true });

    const group = await db.write((data) => {
      if (Object.keys(data.groups).length >= config.limits.maxGroups) {
        throw new HttpError(503, 'El servidor está lleno de grupos ahora mismo. Intentá más tarde');
      }
      const code = newGroupCode(new Set(Object.values(data.groups).map((g) => g.code)));
      const created = {
        id: newId(),
        code,
        name: groupName,
        description,
        budget,
        exchangeDate,
        createdAt: new Date().toISOString(),
        drawnAt: null,
        drawAt: null,
        autoDrawStatus: null,
        members: [admin],
        exclusions: [],
        assignments: {},
      };
      data.groups[created.id] = created;
      return created;
    });

    await startSession(res, { groupId: group.id, member: admin, previas });
    req.auth = { group, member: admin, sesiones: [...(req.auth?.sesiones ?? []), { group, member: admin }] };
    res.status(201).json({
      group: serializeGroup(group, admin.id),
      me: serializeMe(admin),
      sesiones: serializeSesiones(req.auth),
    });
  } catch (err) {
    next(err);
  }
});

/** Unirse a un grupo existente con el código. Registra al participante y abre sesión. */
router.post('/groups/join', unirseLimiter, async (req, res, next) => {
  try {
    const code = cleanCode(req.body?.code);
    const name = cleanName(req.body?.name);
    const pin = cleanPin(req.body?.pin);
    const previas = sesionesPrevias(req);
    const member = await newMember({ name, pin });

    const result = await db.write((data) => {
      const group = Object.values(data.groups).find((g) => g.code === code);
      if (!group) throw new HttpError(404, 'No existe un grupo con ese código');
      if (group.drawnAt) throw new HttpError(409, 'El sorteo ya se hizo, el grupo está cerrado');
      if (findMemberByName(group, name)) {
        throw new HttpError(409, 'Ya hay alguien con ese nombre en el grupo. Si eres tú, inicia sesión con tu PIN');
      }
      if (group.members.length >= config.limits.maxMembersPerGroup) {
        throw new HttpError(409, `Este grupo llegó al máximo de ${config.limits.maxMembersPerGroup} participantes`);
      }
      group.members.push(member);
      return { group, member };
    });

    await startSession(res, { groupId: result.group.id, member: result.member, previas });
    req.auth = {
      group: result.group,
      member: result.member,
      sesiones: [...(req.auth?.sesiones ?? []), { group: result.group, member: result.member }],
    };
    res.status(201).json({
      group: serializeGroup(result.group, result.member.id),
      me: serializeMe(result.member),
      sesiones: serializeSesiones(req.auth),
    });
  } catch (err) {
    next(err);
  }
});

/** Volver a entrar: código de grupo + nombre + PIN. */
router.post('/login', loginLimiter, async (req, res, next) => {
  try {
    const code = cleanCode(req.body?.code);
    const name = cleanName(req.body?.name);
    const pin = cleanPin(req.body?.pin);

    const cuenta = `${code}:${normalizeForCompare(name)}`;
    const bloqueo = loginLockout.check(cuenta);
    if (bloqueo) {
      res.set('Retry-After', String(bloqueo.retryAfter));
      throw new HttpError(429, bloqueo.message);
    }

    const data = await db.read();
    const group = Object.values(data.groups).find((g) => g.code === code);
    const member = group ? findMemberByName(group, name) : null;

    if (!member) {
      await burnTime(); // mismo costo que un intento real: no se deduce quién existe
      loginLockout.fail(cuenta);
      throw new HttpError(401, 'Código, nombre o PIN incorrectos');
    }
    if (!(await verifyPin(pin, member.pinHash))) {
      loginLockout.fail(cuenta);
      throw new HttpError(401, 'Código, nombre o PIN incorrectos');
    }

    loginLockout.succeed(cuenta);
    const previas = sesionesPrevias(req).filter((s) => s.groupId !== group.id);
    await startSession(res, { groupId: group.id, member, previas });
    req.auth = {
      group,
      member,
      sesiones: [...(req.auth?.sesiones ?? []).filter((s) => s.group.id !== group.id), { group, member }],
    };
    res.json({
      group: serializeGroup(group, member.id),
      me: serializeMe(member),
      sesiones: serializeSesiones(req.auth),
    });
  } catch (err) {
    next(err);
  }
});

/**
 * Cerrar sesión invalida de verdad el token, no solo borra la cookie.
 * Por defecto sale solo del grupo activo; con { todas: true } sale de todos.
 */
router.post('/logout', async (req, res, next) => {
  try {
    if (!req.auth) {
      clearSessionCookie(res);
      return res.json({ ok: true, sesiones: [] });
    }

    const todas = req.body?.todas === true;
    const aCerrar = todas ? req.auth.sesiones : [{ group: req.auth.group, member: req.auth.member }];

    await db.write((data) => {
      for (const { group, member } of aCerrar) {
        const vivo = data.groups[group.id]?.members.find((m) => m.id === member.id);
        if (vivo) vivo.tokenVersion = (vivo.tokenVersion ?? 0) + 1;
      }
    });

    const quedan = todas ? [] : req.auth.sesiones.filter((s) => s.group.id !== req.auth.group.id);
    if (quedan.length === 0) {
      clearSessionCookie(res);
      return res.json({ ok: true, sesiones: [] });
    }

    const restante = { ...req.auth, group: quedan[0].group, member: quedan[0].member, sesiones: quedan };
    await rewriteSession(res, { sesiones: sesionesCrudas(restante), activa: quedan[0].group.id });
    return res.json({ ok: true, sesiones: serializeSesiones(restante) });
  } catch (err) {
    return next(err);
  }
});

/** Cambia cuál de los grupos abiertos es el activo. No pide PIN: ya está autenticada. */
router.post('/switch', async (req, res, next) => {
  try {
    if (!req.auth) throw new HttpError(401, 'Necesitas iniciar sesión');
    const code = cleanCode(req.body?.code);
    const destino = req.auth.sesiones.find((s) => s.group.code === code);
    if (!destino) throw new HttpError(404, 'No tenés una sesión abierta en ese grupo');

    const actualizado = { ...req.auth, group: destino.group, member: destino.member };
    await rewriteSession(res, { sesiones: sesionesCrudas(req.auth), activa: destino.group.id });
    res.json({
      group: serializeGroup(destino.group, destino.member.id),
      me: serializeMe(destino.member),
      sesiones: serializeSesiones(actualizado),
    });
  } catch (err) {
    next(err);
  }
});

/** Estado de la sesión actual: lo primero que consulta el frontend al cargar. */
router.get('/me', (req, res) => {
  if (!req.auth) return res.json({ authenticated: false });
  const { group, member } = req.auth;
  return res.json({
    authenticated: true,
    me: serializeMe(member),
    group: serializeGroup(group, member.id),
    sesiones: serializeSesiones(req.auth),
  });
});

export { router as authRouter };
