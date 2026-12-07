import puppeteer from 'puppeteer-core';
import { setField, setTextarea, clickText as clickTexto } from './ui-helpers.mjs';

const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const URL = process.env.APP_URL ?? 'http://localhost:5173';
const errors = [];

const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: true,
  args: ['--no-sandbox', '--window-size=1200,900'],
});

async function newPage(tag) {
  const ctx = await browser.createBrowserContext(); // contexto aislado = otra "persona"
  const page = await ctx.newPage();
  await page.setViewport({ width: 1200, height: 900 });
  page.on('pageerror', (e) => errors.push(`[${tag}] pageerror: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`[${tag}] console: ${m.text()}`); });
  return page;
}

const type = (page, label, value) => setField(page, label, value);

const clickText = (page, text) => clickTexto(page, text);

// --- 1. El organizador crea el grupo ---
const sofi = await newPage('Sofi');
await sofi.goto(URL, { waitUntil: 'networkidle2' });
await sofi.waitForSelector('.hero h1');
console.log('landing:', await sofi.$eval('.hero h1', (n) => n.textContent));
await sofi.screenshot({ path: '/tmp/amigo-shot-landing.png' });

await clickText(sofi, 'Crear grupo');
await type(sofi, 'Nombre del grupo', 'Navidad 2026');
await type(sofi, 'Presupuesto', '150 Bs');
await type(sofi, 'Fecha del intercambio', '24/12/2026');
await type(sofi, 'Reglas o notas', 'Nada de calcetines');
await type(sofi, 'Tu nombre', 'Sofi');
await type(sofi, 'Tu PIN', '1234');
await clickText(sofi, 'Crear el grupo');
await sofi.waitForSelector('.code__value');
const code = await sofi.$eval('.code__value', (n) => n.textContent.trim());
console.log('grupo creado, codigo =', code);

// --- 2. Tres amigos se unen ---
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
console.log('se unieron Ana, Bruno y Carla');

// Ana escribe su lista de deseos
await setTextarea(pages.Ana, 'textarea', 'Libros de ciencia ficcion y plantas');
await clickText(pages.Ana, 'Guardar');
console.log('wishlist de Ana guardada');

// --- 3. Exclusión + sorteo desde el panel del organizador ---
await sofi.reload({ waitUntil: 'networkidle2' });
await sofi.waitForSelector('.exclusions__form select');
const selects = await sofi.$$('.exclusions__form select');
const ids = await sofi.$$eval('.exclusions__form select option', (opts) =>
  opts.filter((o) => o.value).map((o) => ({ id: o.value, name: o.textContent })),
);
const idOf = (n) => ids.find((o) => o.name === n).id;
await selects[0].select(idOf('Ana'));
await selects[1].select(idOf('Bruno'));
await clickText(sofi, 'Añadir');
console.log('exclusiones en pantalla:', await sofi.$$eval('.chip', (c) => c.map((x) => x.textContent.replace('×', '').trim())));
await sofi.screenshot({ path: '/tmp/amigo-shot-admin.png' });

sofi.on('dialog', async (d) => d.accept()); // confirm() del sorteo
await clickText(sofi, 'Sortear ahora');
await sofi.waitForSelector('.card--reveal', { timeout: 5000 });
console.log('sorteo hecho');

// --- 4. Cada uno revela solo lo suyo ---
const result = {};
for (const [name, page] of Object.entries(pages)) {
  await page.reload({ waitUntil: 'networkidle2' });
  await page.waitForSelector('.card--reveal');
  await clickText(page, 'Ver a quién me toca');
  await page.waitForSelector('.reveal__name');
  result[name] = await page.$eval('.reveal__name', (n) => n.textContent.trim());
  if (name === 'Bruno') await page.screenshot({ path: '/tmp/amigo-shot-reveal.png' });
  if (name === 'Ana') await page.screenshot({ path: '/tmp/amigo-shot-group.png' });
}
console.log('asignaciones vistas por cada uno:', result);

// --- 5. Verificaciones ---
const problemas = [];
for (const [giver, receiver] of Object.entries(result)) {
  if (giver === receiver) problemas.push(`${giver} se saco a si mismo`);
}
if (new Set(Object.values(result)).size !== 4) problemas.push('alguien recibe dos regalos');
if (result.Ana === 'Bruno' || result.Bruno === 'Ana') problemas.push('exclusion violada');
const anaWishVisible = await pages[Object.keys(result).find((n) => result[n] === 'Ana')]
  .$eval('.reveal__wishlist p', (n) => n.textContent)
  .catch(() => '');
if (!anaWishVisible.includes('ciencia ficcion')) problemas.push('quien saco a Ana no ve su wishlist');
console.log('wishlist visible para quien saco a Ana:', JSON.stringify(anaWishVisible));

await browser.close();
if (errors.length) { console.log('ERRORES DE CONSOLA:\n' + errors.join('\n')); process.exitCode = 1; }
if (problemas.length) { console.log('PROBLEMAS:\n' + problemas.join('\n')); process.exitCode = 1; }
if (!errors.length && !problemas.length) console.log('== UI END-TO-END OK ==');
