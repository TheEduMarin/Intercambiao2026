/**
 * Qué sale del servidor y para quién.
 *
 * Criterio: cada quien recibe lo mínimo que su pantalla necesita.
 *  - Los ids internos solo viajan al organizador, que es el único que los usa
 *    (exclusiones, sacar gente). Un participante no necesita identificar a nadie.
 *  - Las exclusiones solo las ve el organizador: dicen quién es pareja de quién
 *    o quiénes no se llevan bien, y eso no tiene por qué ser público.
 *  - La asignación del sorteo no sale nunca por acá, ni para el organizador.
 */
export function serializeMember(member, { viewerId, viewerIsAdmin }) {
  const isYou = member.id === viewerId;
  const out = {
    name: member.name,
    isAdmin: Boolean(member.isAdmin),
    isYou,
    hasWishlist: Boolean(member.wishlist && member.wishlist.trim()),
  };
  // Quién ya abrió su resultado es seguimiento del organizador (nunca *qué* le tocó).
  if (viewerIsAdmin) {
    out.id = member.id;
    out.hasRevealed = Boolean(member.revealedAt);
  } else if (isYou) {
    out.hasRevealed = Boolean(member.revealedAt);
  }
  return out;
}

export function serializeGroup(group, viewerId) {
  const viewer = group.members.find((m) => m.id === viewerId);
  const viewerIsAdmin = Boolean(viewer?.isAdmin);
  const out = {
    code: group.code,
    name: group.name,
    description: group.description ?? '',
    budget: group.budget ?? '',
    exchangeDate: group.exchangeDate ?? '',
    drawnAt: group.drawnAt ?? null,
    // Instante UTC del sorteo programado: el navegador lo muestra en la hora de cada quien.
    drawAt: group.drawAt ?? null,
    autoDrawStatus: group.autoDrawStatus ?? null,
    memberCount: group.members.length,
    members: group.members.map((m) => serializeMember(m, { viewerId, viewerIsAdmin })),
  };
  if (viewerIsAdmin) {
    out.exclusions = group.exclusions ?? [];
    out.revealedCount = group.members.filter((m) => m.revealedAt).length;
  }
  return out;
}

/**
 * Grupos a los que esta persona tiene sesión abierta, para el selector.
 * Solo lo indispensable para pintarlo: nombre, código y si es la activa.
 */
export function serializeSesiones(auth) {
  return (auth?.sesiones ?? []).map(({ group, member }) => ({
    code: group.code,
    name: group.name,
    isAdmin: Boolean(member.isAdmin),
    nombreEnElGrupo: member.name, // puede ser distinto en cada grupo
    activa: group.id === auth.group.id,
  }));
}

/** Datos propios. El id, el id del grupo y el hash del PIN no salen nunca. */
export function serializeMe(member) {
  return {
    name: member.name,
    isAdmin: Boolean(member.isAdmin),
    wishlist: member.wishlist ?? '',
  };
}
