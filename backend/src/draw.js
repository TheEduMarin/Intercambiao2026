import crypto from 'node:crypto';

/** Fisher-Yates con crypto.randomInt (no Math.random: el sorteo debe ser imparcial). */
export function shuffle(items) {
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i -= 1) {
    const j = crypto.randomInt(i + 1);
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

/**
 * Asigna a cada participante alguien a quien regalar.
 * Reglas: nadie se saca a sí mismo y se respetan las exclusiones (pares que no deben tocarse).
 *
 * Backtracking con orden aleatorio: siempre encuentra solución si existe, y la
 * aleatoriedad del orden evita caer siempre en el mismo emparejamiento.
 *
 * @param {string[]} memberIds
 * @param {[string, string][]} exclusions pares mutuamente excluidos
 * @returns {Record<string,string>|null} giverId -> receiverId, o null si no hay solución
 */
export function drawAssignments(memberIds, exclusions = []) {
  if (memberIds.length < 3) return null;

  const forbidden = new Map(memberIds.map((id) => [id, new Set([id])]));
  for (const [a, b] of exclusions) {
    if (forbidden.has(a)) forbidden.get(a).add(b);
    if (forbidden.has(b)) forbidden.get(b).add(a);
  }

  // Los participantes con menos opciones se resuelven primero (heurística MRV):
  // reduce muchísimo el backtracking cuando hay varias exclusiones.
  const givers = shuffle(memberIds).sort(
    (x, y) => forbidden.get(y).size - forbidden.get(x).size,
  );

  const assignment = {};
  const taken = new Set();

  const place = (index) => {
    if (index === givers.length) return true;
    const giver = givers[index];
    const candidates = shuffle(memberIds).filter(
      (receiver) => !taken.has(receiver) && !forbidden.get(giver).has(receiver),
    );
    for (const receiver of candidates) {
      taken.add(receiver);
      assignment[giver] = receiver;
      if (place(index + 1)) return true;
      taken.delete(receiver);
      delete assignment[giver];
    }
    return false;
  };

  return place(0) ? assignment : null;
}
