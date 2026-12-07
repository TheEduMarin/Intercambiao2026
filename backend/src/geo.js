import fs from 'node:fs';
import path from 'node:path';

/**
 * Filtro geográfico por rangos de IP.
 *
 * Qué es y qué no es: sirve para que el ruido automatizado de internet (escáneres,
 * bots, intentos desde botnets) no llegue siquiera a la lógica de la app. NO es una
 * barrera seria contra alguien decidido: cualquier VPN con salida en Bolivia la
 * pasa. Es un filtro de ruido, no un control de acceso.
 *
 * Los rangos salen de los datos oficiales de los RIR (scripts/update-prefixes.mjs).
 */

const DATA_FILE = path.join(import.meta.dirname, 'data', 'country-prefixes.json');

function cargarRangos() {
  const crudo = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
  return {
    paises: crudo.paises,
    generadoEl: crudo.generadoEl,
    ipv4: crudo.ipv4, // [[inicio, fin], …] como enteros, ya ordenados
    ipv6: crudo.ipv6.map(([a, b]) => [BigInt(a), BigInt(b)]),
  };
}

export const rangosPais = cargarRangos();

/** Convierte una IP a un número comparable. Devuelve null si no se entiende. */
export function parseIp(ip) {
  if (typeof ip !== 'string') return null;
  let valor = ip.trim();
  if (valor.startsWith('[') && valor.endsWith(']')) valor = valor.slice(1, -1);
  // Las IPv4 llegan a veces mapeadas dentro de IPv6: ::ffff:200.87.1.1
  if (valor.toLowerCase().startsWith('::ffff:') && valor.includes('.')) valor = valor.slice(7);

  if (!valor.includes(':')) {
    const partes = valor.split('.');
    if (partes.length !== 4) return null;
    let numero = 0;
    for (const parte of partes) {
      if (!/^\d{1,3}$/.test(parte)) return null;
      const octeto = Number(parte);
      if (octeto > 255) return null;
      numero = numero * 256 + octeto;
    }
    return { version: 4, valor: numero };
  }

  const [izq, der] = valor.split('::');
  if (der !== undefined && valor.indexOf('::') !== valor.lastIndexOf('::')) return null;
  const grupos = izq ? izq.split(':') : [];
  const grupos2 = der ? der.split(':') : [];
  if (der === undefined && grupos.length !== 8) return null;
  if (grupos.length + grupos2.length > 8) return null;
  const relleno = Array(8 - grupos.length - grupos2.length).fill('0');
  let numero = 0n;
  for (const grupo of [...grupos, ...relleno, ...grupos2]) {
    if (!/^[0-9a-fA-F]{0,4}$/.test(grupo)) return null;
    numero = (numero << 16n) + BigInt(parseInt(grupo || '0', 16));
  }
  return { version: 6, valor: numero };
}

/** Búsqueda binaria sobre rangos ordenados. */
function dentroDe(rangos, valor) {
  let lo = 0;
  let hi = rangos.length - 1;
  while (lo <= hi) {
    const medio = (lo + hi) >> 1;
    const [inicio, fin] = rangos[medio];
    if (valor < inicio) hi = medio - 1;
    else if (valor > fin) lo = medio + 1;
    else return true;
  }
  return false;
}

const PRIVADAS_V4 = [
  ['10.0.0.0', '10.255.255.255'],
  ['127.0.0.0', '127.255.255.255'],
  ['169.254.0.0', '169.254.255.255'],
  ['172.16.0.0', '172.31.255.255'],
  ['192.168.0.0', '192.168.255.255'],
].map(([a, b]) => [parseIp(a).valor, parseIp(b).valor]);

/** ¿Es una IP de red interna? (localhost, LAN, o la IP interna de un proxy) */
export function esLocal(parsed) {
  if (!parsed) return false;
  if (parsed.version === 4) return PRIVADAS_V4.some(([a, b]) => parsed.valor >= a && parsed.valor <= b);
  if (parsed.valor === 1n) return true; // ::1
  const primerByte = parsed.valor >> 120n;
  return primerByte === 0xfcn || primerByte === 0xfdn || (parsed.valor >> 118n) === 0x3fan; // fc00::/7, fe80::/10
}

/** "200.87.1.1", "200.87.0.0/16" o "2800:68::/32" -> rango comparable. */
export function parseCidr(texto) {
  const [ipTexto, bitsTexto] = String(texto).trim().split('/');
  const parsed = parseIp(ipTexto);
  if (!parsed) return null;
  const maxBits = parsed.version === 4 ? 32 : 128;
  const bits = bitsTexto === undefined ? maxBits : Number(bitsTexto);
  if (!Number.isInteger(bits) || bits < 0 || bits > maxBits) return null;
  if (parsed.version === 4) {
    const tamano = 2 ** (32 - bits);
    const inicio = Math.floor(parsed.valor / tamano) * tamano;
    return { version: 4, rango: [inicio, inicio + tamano - 1] };
  }
  const tamano = 1n << BigInt(128 - bits);
  const inicio = (parsed.valor / tamano) * tamano;
  return { version: 6, rango: [inicio, inicio + tamano - 1n] };
}

/**
 * Construye el verificador. `extra` son CIDR adicionales siempre permitidos
 * (por ejemplo, un amigo que está de viaje).
 */
export function crearVerificador({ extra = [] } = {}) {
  const extraV4 = [];
  const extraV6 = [];
  const invalidos = [];
  for (const texto of extra) {
    const parsed = parseCidr(texto);
    if (!parsed) { invalidos.push(texto); continue; }
    (parsed.version === 4 ? extraV4 : extraV6).push(parsed.rango);
  }
  extraV4.sort((a, b) => a[0] - b[0]);
  extraV6.sort((a, b) => (a[0] < b[0] ? -1 : 1));

  return {
    invalidos,
    extraCount: extraV4.length + extraV6.length,
    /** Devuelve 'pais' | 'local' | 'extra' si pasa, o null si no. */
    motivo(ip) {
      const parsed = parseIp(ip);
      if (!parsed) return null;
      if (esLocal(parsed)) return 'local';
      const rangosExtra = parsed.version === 4 ? extraV4 : extraV6;
      if (dentroDe(rangosExtra, parsed.valor)) return 'extra';
      const rangos = parsed.version === 4 ? rangosPais.ipv4 : rangosPais.ipv6;
      return dentroDe(rangos, parsed.valor) ? 'pais' : null;
    },
  };
}
