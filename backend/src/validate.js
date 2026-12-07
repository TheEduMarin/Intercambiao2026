export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export function badRequest(message) {
  return new HttpError(400, message);
}

export function cleanName(value) {
  const name = String(value ?? '').trim().replace(/\s+/g, ' ');
  if (name.length < 2) throw badRequest('El nombre debe tener al menos 2 caracteres');
  if (name.length > 30) throw badRequest('El nombre no puede pasar de 30 caracteres');
  return name;
}

export function cleanPin(value) {
  const pin = String(value ?? '').trim();
  if (!/^\d{4,8}$/.test(pin)) throw badRequest('El PIN debe ser de 4 a 8 dígitos');
  return pin;
}

export function cleanText(value, { max, label }) {
  const text = String(value ?? '').trim();
  if (text.length > max) throw badRequest(`${label} no puede pasar de ${max} caracteres`);
  return text;
}

export function cleanCode(value) {
  const code = String(value ?? '').trim().toUpperCase();
  if (!/^[A-Z0-9]{6}$/.test(code)) throw badRequest('El código de grupo son 6 caracteres');
  return code;
}

/** Dos personas distintas se consideran el mismo nombre si solo cambian mayúsculas/acentos. */
export function normalizeForCompare(name) {
  return name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

/** Convierte un instante ISO (lo que manda el navegador) en Date, o falla claro. */
export function cleanInstant(value) {
  const date = new Date(String(value ?? ''));
  if (Number.isNaN(date.getTime())) throw badRequest('La fecha y hora del sorteo no son válidas');
  return date;
}
