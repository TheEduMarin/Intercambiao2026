/** Mínimo de participantes para que un sorteo tenga sentido. */
export const MIN_MEMBERS = 3;

/** Márgenes para programar el sorteo. */
export const MIN_SCHEDULE_AHEAD_MS = 60 * 1000; // al menos 1 minuto en el futuro
export const MAX_SCHEDULE_AHEAD_MS = 365 * 24 * 60 * 60 * 1000; // y como mucho un año
