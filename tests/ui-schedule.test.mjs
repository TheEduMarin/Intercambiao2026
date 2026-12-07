import puppeteer from 'puppeteer-core';
import { setField, setTextarea, clickText as clickTexto } from './ui-helpers.mjs';

const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const URL = process.env.APP_URL ?? 'http://localhost:5173';
const errors = [];
const problemas = [];

const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: true,
  args: ['--no-sandbox', '--window-size=1200,900'],
});

async function newPage(tag) {
  const ctx = await browser.createBrowserContext();
  const page = await ctx.newPage();
  await page.setViewport({ width: 1200, height: 900 });
  page.on('pageerror', (e) => errors.push(`[${tag}] pageerror: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`[${tag}] console: ${m.text()}`); });
  return page;
}

const type = (page, label, value) => setField(page, label, value);

const clickText = (page, text) => clickTexto(page, text);

const text = (page, sel) => page.$eval(sel, (n) => n.textContent.trim()).catch(() => null);

// --- 1. grupo con 4 participantes ---
const sofi = await newPage('Sofi');
await sofi.goto(URL, { waitUntil: 'networkidle2' });
await clickText(sofi, 'Crear grupo');
await type(sofi, 'Nombre del grupo', 'Navidad 2026');
await type(sofi, 'Tu nombre', 'Sofi');
await type(sofi, 'Tu PIN', '1234');
await clickText(sofi, 'Crear el grupo');
await sofi.waitForSelector('.code__value');
const code = await text(sofi, '.code__value');

const pages = { Sofi: sofi };
for (const name of ['Ana', 'Bruno', 'Carla']) {
  const p = await newPage(name);
  await p.goto(URL, { waitUntil: 'networkidle2' });
  await type(p, 'Código del grupo', code);
  await type(p, 'Tu nombre', name);
  await type(p, 'Tu PIN', '4321');
  await clickText(p, 'Unirme al grupo');
  await p.waitForSelector('.code__value');
  pages[name] = p;
}
await setTextarea(pages.Ana, 'textarea', 'Libros de ciencia ficcion');
await clickText(pages.Ana, 'Guardar');
console.log('grupo', code, 'con 4 participantes');

// --- 2. exclusión + programar el sorteo desde la UI ---
await sofi.reload({ waitUntil: 'networkidle2' });
await sofi.waitForSelector('.exclusions__form select');
const selects = await sofi.$$('.exclusions__form select');
const ids = await sofi.$$eval('.exclusions__form select option', (o) =>
  o.filter((x) => x.value).map((x) => ({ id: x.value, name: x.textContent })));
await selects[0].select(ids.find((o) => o.name === 'Ana').id);
await selects[1].select(ids.find((o) => o.name === 'Bruno').id);
await clickText(sofi, 'Añadir');

// Siguiente minuto en punto que esté al menos 70 s adelante (el input es a minutos).
const target = new Date(Math.ceil((Date.now() + 70000) / 60000) * 60000);
const pad = (n) => String(n).padStart(2, '0');
const inputValue = `${target.getFullYear()}-${pad(target.getMonth() + 1)}-${pad(target.getDate())}T${pad(target.getHours())}:${pad(target.getMinutes())}`;
await sofi.$eval('input[type="datetime-local"]', (el, value) => {
  // setter nativo + evento: así React se entera del cambio
  Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set.call(el, value);
  el.dispatchEvent(new Event('input', { bubbles: true }));
}, inputValue);
await clickText(sofi, 'Programar');
const aviso = await text(sofi, '.schedule .alert--info');
console.log('organizador ->', aviso);
if (!aviso?.includes('Programado para el')) problemas.push('el organizador no ve la programación');
await sofi.screenshot({ path: '/tmp/amigo-shot-schedule.png' });

// --- 3. el participante ve el contador en su hora ---
const ana = pages.Ana;
await ana.reload({ waitUntil: 'networkidle2' });
await ana.waitForSelector('.countdown__units');
const unidades = await ana.$$eval('.countdown__unit', (us) => us.map((u) => u.textContent.trim()));
const pie = await text(ana, '.countdown + .muted, .countdown .muted');
console.log('contador de Ana:', unidades.join(' | '));
console.log('pie:', pie);
if (!/\d\d/.test(unidades.join(''))) problemas.push('el contador no muestra números');
if (!pie?.includes('GMT')) problemas.push('el contador no indica la zona horaria del participante');
await ana.screenshot({ path: '/tmp/amigo-shot-countdown.png' });

// el contador avanza solo
const antes = await text(ana, '.countdown__unit:last-child .countdown__value');
await new Promise((r) => setTimeout(r, 2500));
const despues = await text(ana, '.countdown__unit:last-child .countdown__value');
if (antes === despues) problemas.push('el contador no avanza');
console.log('segundos:', antes, '->', despues);

// --- 4. esperar SIN recargar: el sorteo y la pantalla deben actualizarse solos ---
const espera = target.getTime() - Date.now();
console.log(`esperando ${Math.round(espera / 1000)} s al sorteo automático (sin recargar la página)…`);
await ana.waitForFunction(
  () => !!document.querySelector('.card--reveal:not(.is-open)'),
  { timeout: espera + 60000, polling: 1000 },
);
console.log('la página de Ana se actualizó sola tras el sorteo ✔');
await ana.screenshot({ path: '/tmp/amigo-shot-after-draw.png' });

// --- 5. cada uno abre lo suyo ---
const result = {};
for (const [name, page] of Object.entries(pages)) {
  if (name !== 'Ana') await page.reload({ waitUntil: 'networkidle2' });
  await page.waitForSelector('.card--reveal');
  await clickText(page, 'Ver a quién me toca');
  await page.waitForSelector('.reveal__name');
  result[name] = await text(page, '.reveal__name');
}
console.log('asignaciones:', result);
if (Object.entries(result).some(([g, r]) => g === r)) problemas.push('alguien se sacó a sí mismo');
if (new Set(Object.values(result)).size !== 4) problemas.push('alguien recibe dos regalos');
if (result.Ana === 'Bruno' || result.Bruno === 'Ana') problemas.push('exclusión violada');

// --- 6. lo que ve y lo que NO ve el organizador ---
await sofi.reload({ waitUntil: 'networkidle2' });
await sofi.waitForSelector('.card--admin');
const panel = await text(sofi, '.card--admin .alert--info');
console.log('panel del organizador:', panel);
if (!panel?.includes('4 de 4')) problemas.push('el organizador no ve el conteo de quién ya miró');
const badgesSofi = await sofi.$$eval('.members__item', (li) => li.map((x) => x.textContent.replace(/\s+/g, ' ').trim()));
console.log('lista que ve el organizador:', badgesSofi);
if (!badgesSofi.every((b) => b.toLowerCase().includes('ya vio'))) problemas.push('faltan los "ya vio" para el organizador');

const badgesAna = await ana.$$eval('.members__item', (li) => li.map((x) => x.textContent.replace(/\s+/g, ' ').trim()));
const otrosConYaVio = badgesAna.filter((b) => !b.includes('TÚ') && b.toLowerCase().includes('ya vio'));
console.log('lista que ve un participante:', badgesAna);
if (otrosConYaVio.length) problemas.push('un participante ve el "ya vio" de otros');

// el HTML del organizador no debe contener los nombres emparejados de nadie más
const htmlSofi = await sofi.content();
if (/assignments|receiver/i.test(htmlSofi)) problemas.push('fuga de asignaciones en la vista del organizador');
await sofi.screenshot({ path: '/tmp/amigo-shot-admin-after.png' });

await browser.close();
if (errors.length) { console.log('ERRORES DE CONSOLA:\n' + errors.join('\n')); process.exitCode = 1; }
if (problemas.length) { console.log('PROBLEMAS:\n' + problemas.join('\n')); process.exitCode = 1; }
else if (!errors.length) console.log('== UI + SORTEO PROGRAMADO OK ==');
