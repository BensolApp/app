// Prueba de navegador del arranque con service worker: la primera visita no se recarga sola, la
// copia sin red se baja después de los datos y, ya instalada, la app abre sin red.
// Uso: node tests/arranque.test.mjs [raíz de la app]
import { chromium } from 'playwright';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { servirApp, crearSim, sesionFalsa } from './sim-supabase.mjs';

const RAIZ = path.resolve(process.argv[2] || path.join(path.dirname(fileURLToPath(import.meta.url)), '..'));
const app = await servirApp(RAIZ);
const nav = await chromium.launch();
let fallos = 0;
const ok = (cond, msg) => { console.log((cond ? 'OK   ' : 'FALLO') + ' ' + msg); if (!cond) fallos++; };
const BOTON = '.semaforo [data-a="pedirFichaje"]:not([disabled])';

const ctx = await nav.newContext({ viewport: { width: 390, height: 900 }, timezoneId: 'Europe/Madrid' });
const sim = crearSim(); await sim.instalar(ctx);
const fuera = [];
ctx.on('request', (r) => { if (!r.url().startsWith(app.url) && !r.url().includes('.supabase.co') && /^http/.test(r.url())) fuera.push(r.url()); });
await ctx.addInitScript((s) => {
  if (!localStorage.getItem('bensol_auth')) localStorage.setItem('bensol_auth', JSON.stringify(s));
  sessionStorage.cargas = 1 + Number(sessionStorage.cargas || 0);
  const reg = navigator.serviceWorker && navigator.serviceWorker.register;
  if (reg) navigator.serviceWorker.register = function (...a) { window.__botonAlRegistrar = !!document.querySelector('.semaforo [data-a="pedirFichaje"]:not([disabled])'); return reg.apply(this, a); };
}, sesionFalsa());
const page = await ctx.newPage();
await page.goto(app.url);
await page.waitForSelector(BOTON, { timeout: 15000 });
await page.waitForFunction(() => navigator.serviceWorker.controller, null, { timeout: 30000 });
await page.waitForTimeout(3000);
ok(await page.evaluate(() => sessionStorage.cargas) === '1', 'la primera instalación no recarga la página');
ok(await page.evaluate(() => window.__botonAlRegistrar === true), 'la copia sin red empieza a bajarse con el botón de fichar ya listo');
ok(!fuera.length, 'no se pide nada a servidores ajenos ' + fuera.slice(0, 2).join(' '));
ok(await page.evaluate(async () => (await document.fonts.load('700 20px "Barlow Semi Condensed"')).length === 1), 'la letra de los títulos carga desde la app');

// Sin red de verdad: servidor apagado y Supabase inalcanzable.
app.cerrar(); await ctx.setOffline(true);
const p2 = await ctx.newPage();
const errores = []; p2.on('pageerror', (e) => errores.push(e.message));
await p2.goto(app.url).catch((e) => console.log('  ' + e.message.split('\n')[0]));
ok(await p2.waitForSelector(BOTON, { timeout: 20000 }).then(() => true, () => false), 'ya instalada, abre sin red y se puede fichar');
await p2.click(BOTON).catch(() => {});
ok((await p2.evaluate(() => JSON.parse(localStorage.getItem('bensol.colaFichajes') || '[]').length).catch(() => 0)) === 1, 'el fichaje sin red entra en la cola del móvil');
ok(!errores.length, 'sin errores de página ' + errores.join(' | '));

await nav.close();
console.log(fallos ? '\n' + fallos + ' FALLOS' : '\nTodo OK');
process.exit(fallos ? 1 : 0);
