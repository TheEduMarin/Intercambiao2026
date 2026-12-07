/** Selector de grupos en el navegador: sumar grupos, cambiar y salir de uno solo. */
import puppeteer from 'puppeteer-core';
import { setField, clickText, textOf } from './ui-helpers.mjs';

const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const URL = process.env.APP_URL ?? 'http://localhost:5173';
const errores = [];
const problemas = [];
const check = (cond, msg) => { if (!cond) problemas.push(msg); };

const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ['--no-sandbox'] });
const page = await browser.newPage();
await page.setViewport({ width: 1200, height: 900 });
page.on('pageerror', (e) => errores.push(`pageerror: ${e.message}`));
page.on('console', (m) => { if (m.type() === 'error') errores.push(`console: ${m.text()}`); });

const type = (label, value) => setField(page, label, value);
const click = (texto) => clickText(page, texto);
const texto = (sel) => textOf(page, sel);

await page.goto(URL, { waitUntil: 'networkidle2' });

// 1. primer grupo
await click('Crear grupo');
await type('Nombre del grupo', 'Navidad familia');
await type('Tu nombre', 'Sofi');
await type('Tu PIN', '1234');
await click('Crear el grupo');
await page.waitForSelector('.code__value');
check((await texto('.topbar h1')) === 'Navidad familia', 'no entró al primer grupo');
check((await page.$('.switcher')) === null, 'con un solo grupo no debería haber selector');

// 2. sumar un segundo grupo sin cerrar el primero
await click('+ Otro grupo');
await page.waitForSelector('.hero h1');
check((await texto('.hero h1')) === 'Entrar a otro grupo', 'el formulario no se abrió en modo "otro grupo"');
await click('Cancelar');
await page.waitForSelector('.topbar h1');
check((await texto('.topbar h1')) === 'Navidad familia', 'cancelar no volvió al grupo');

await click('+ Otro grupo');
await page.waitForSelector('.hero h1');
await click('Crear grupo');
await type('Nombre del grupo', 'Navidad oficina');
await type('Tu nombre', 'Sofi');
await type('Tu PIN', '1234');
await click('Crear el grupo');
await page.waitForSelector('.switcher select');
check((await texto('.topbar h1')) === 'Navidad oficina', 'no quedó activo el grupo nuevo');

const opciones = await page.$$eval('.switcher option', (os) => os.map((o) => o.textContent.trim()));
check(opciones.length === 2, `el selector debería listar 2 grupos, lista ${opciones.length}`);
check(opciones.every((o) => o.includes('(organizas)')), 'no marca los grupos que organiza');

// 3. cambiar de grupo desde el selector
const codigoOficina = await texto('.code__value');
const valores = await page.$$eval('.switcher option', (os) => os.map((o) => o.value));
const otro = valores.find((v) => v !== codigoOficina);
await page.select('.switcher select', otro);
await new Promise((r) => setTimeout(r, 700));
check((await texto('.topbar h1')) === 'Navidad familia', 'el selector no cambió de grupo');

// 4. el cambio sobrevive a recargar
await page.reload({ waitUntil: 'networkidle2' });
await page.waitForSelector('.topbar h1');
check((await texto('.topbar h1')) === 'Navidad familia', 'el grupo activo no persistió al recargar');

// 5. salir de uno deja vivo el otro
await click('Salir de este');
await page.waitForSelector('.topbar h1');
check((await texto('.topbar h1')) === 'Navidad oficina', 'salir de un grupo no dejó el otro abierto');
check((await page.$('.switcher')) === null, 'con un grupo no debería quedar selector');

// 6. salir del último lleva al formulario
await click('Salir');
await page.waitForSelector('.hero h1');
check((await texto('.hero h1')) === 'Amigo Secreto', 'no volvió a la pantalla de entrada');

await page.screenshot({ path: '/tmp/amigo-shot-multigroup.png' });
await browser.close();

if (errores.length) { console.log('ERRORES DE CONSOLA:\n' + errores.join('\n')); process.exitCode = 1; }
if (problemas.length) { console.log('PROBLEMAS:\n' + problemas.join('\n')); process.exitCode = 1; }
if (!errores.length && !problemas.length) console.log('== UI VARIOS GRUPOS OK ==');
