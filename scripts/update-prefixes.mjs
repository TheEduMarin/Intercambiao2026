/**
 * Genera la lista de rangos de IP de un país a partir de los datos públicos de
 * los cinco registros regionales (RIR). Esos archivos son la fuente oficial de
 * qué bloque está asignado a qué país.
 *
 *   node scripts/update-prefixes.mjs          # Bolivia (por defecto)
 *   node scripts/update-prefixes.mjs BO PE    # varios países
 *
 * Se guarda como rangos [inicio, fin] en vez de CIDR: la comparación en tiempo
 * de ejecución es una búsqueda binaria, sin tener que expandir máscaras.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RIRS = {
  lacnic: 'https://ftp.lacnic.net/pub/stats/lacnic/delegated-lacnic-extended-latest',
  arin: 'https://ftp.arin.net/pub/stats/arin/delegated-arin-extended-latest',
  ripencc: 'https://ftp.ripe.net/pub/stats/ripencc/delegated-ripencc-extended-latest',
  apnic: 'https://ftp.apnic.net/stats/apnic/delegated-apnic-extended-latest',
  afrinic: 'https://ftp.afrinic.net/pub/stats/afrinic/delegated-afrinic-extended-latest',
};

const paises = (process.argv.slice(2).length ? process.argv.slice(2) : ['BO']).map((c) => c.toUpperCase());
const destino = path.join(fileURLToPath(new URL('../backend/src/data/', import.meta.url)), 'country-prefixes.json');

const ipv4ANumero = (ip) => ip.split('.').reduce((acc, oct) => acc * 256 + Number(oct), 0);

function ipv6ABigInt(ip) {
  const [izq, der = ''] = ip.split('::');
  const grupos = izq ? izq.split(':') : [];
  const grupos2 = der ? der.split(':') : [];
  const relleno = Array(8 - grupos.length - grupos2.length).fill('0');
  return [...grupos, ...relleno, ...grupos2]
    .reduce((acc, g) => (acc << 16n) + BigInt(parseInt(g || '0', 16)), 0n);
}

/** Une rangos que se tocan o solapan, para que la lista quede lo más corta posible. */
function fusionar(rangos) {
  if (rangos.length === 0) return [];
  const uno = typeof rangos[0][0] === 'bigint' ? 1n : 1; // IPv4 usa Number, IPv6 BigInt
  const ordenados = [...rangos].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  const salida = [];
  for (const [inicio, fin] of ordenados) {
    const ultimo = salida[salida.length - 1];
    if (ultimo && inicio <= ultimo[1] + uno) {
      if (fin > ultimo[1]) ultimo[1] = fin;
    } else {
      salida.push([inicio, fin]);
    }
  }
  return salida;
}

const ipv4 = [];
const ipv6 = [];
const porRir = {};

for (const [nombre, url] of Object.entries(RIRS)) {
  process.stdout.write(`bajando ${nombre}… `);
  let texto;
  try {
    // Estos archivos pesan varios MB y los espejos a veces van lentos: dos intentos.
    for (let intento = 1; ; intento += 1) {
      try {
        const res = await fetch(url, { signal: AbortSignal.timeout(90000) });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        texto = await res.text();
        break;
      } catch (err) {
        if (intento === 2) throw err;
        process.stdout.write('reintentando… ');
      }
    }
  } catch (err) {
    console.log(`FALLÓ (${err.message})`);
    if (nombre === 'lacnic') {
      // Sin LACNIC la lista quedaría inservible para Latinoamérica.
      console.error('LACNIC es imprescindible para países de Latinoamérica. Abortando sin tocar el archivo.');
      process.exit(1);
    }
    continue;
  }

  let encontrados = 0;
  for (const linea of texto.split('\n')) {
    if (!linea || linea.startsWith('#')) continue;
    const [, cc, tipo, inicio, valor, , estado] = linea.split('|');
    if (!paises.includes(cc)) continue;
    if (!['allocated', 'assigned'].includes(estado)) continue;
    if (tipo === 'ipv4') {
      const desde = ipv4ANumero(inicio);
      ipv4.push([desde, desde + Number(valor) - 1]);
      encontrados += 1;
    } else if (tipo === 'ipv6') {
      const desde = ipv6ABigInt(inicio);
      ipv6.push([desde, desde + (1n << (128n - BigInt(valor))) - 1n]);
      encontrados += 1;
    }
  }
  porRir[nombre] = encontrados;
  console.log(`${encontrados} bloque(s)`);
}

const v4 = fusionar(ipv4);
const v6 = fusionar(ipv6);
const totalDirecciones = v4.reduce((acc, [a, b]) => acc + (b - a + 1), 0);

await fs.writeFile(
  destino,
  `${JSON.stringify(
    {
      _comentario: 'Generado por scripts/update-prefixes.mjs con datos de los RIR. No editar a mano.',
      generadoEl: new Date().toISOString().slice(0, 10),
      paises,
      porRir,
      ipv4: v4,
      ipv6: v6.map(([a, b]) => [a.toString(), b.toString()]),
    },
    null,
    1,
  )}\n`,
);

console.log(`\n${paises.join(', ')}: ${v4.length} rangos IPv4 (${totalDirecciones.toLocaleString('es')} direcciones) y ${v6.length} IPv6`);
console.log(`escrito en ${path.relative(process.cwd(), destino)}`);
