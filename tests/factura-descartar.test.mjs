// Prueba de navegador: «Descartar» en «Revisa la factura» (siempre que esté sin revisar, con dos toques) y campos dentro de la pantalla.
// Uso: node tests/factura-descartar.test.mjs [raíz de la app]   (Supabase simulado)
import { chromium } from 'playwright';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { servirApp, crearSim, sesionFalsa, EMP } from './sim-supabase.mjs';

const RAIZ = path.resolve(process.argv[2] || path.join(path.dirname(fileURLToPath(import.meta.url)), '..'));
const app = await servirApp(RAIZ);
const nav = await chromium.launch();
let fallos = 0;
const ok = (cond, msg) => { console.log((cond ? 'OK   ' : 'FALLO') + ' ' + msg); if (!cond) fallos++; };
const factura = (id, x) => ({ id, marca: 'BENSOL', proveedor: 'Proveedor ' + id, numero: 'N-' + id, cif: 'B00000000', fecha: '2026-01-10', base: 100, iva: 21, total: 121, estado: 'pendiente_revision', creado_en: '2026-01-10T10:00:00Z', ...x });
const yo = { ...EMP, marca: 'BENSOL', rol: 'admin' };
const sim = crearSim(); sim.emp = yo; sim.db.empleados = [yo];
sim.db.facturas_recibidas = [factura('f1'), factura('f2', { estado: 'revisada' })];
const ctx = await nav.newContext({ serviceWorkers: 'block', viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
await sim.instalar(ctx);
await ctx.addInitScript((s) => localStorage.setItem('bensol_auth', JSON.stringify(s)), sesionFalsa(yo));
const llamadas = []; let falla = true;
const page = await ctx.newPage(); const errores = []; page.on('pageerror', (e) => errores.push(e.message));
await page.route('**/functions/v1/factura-recibida', (r) => {
  if (r.request().method() === 'OPTIONS') return r.fulfill({ status: 200, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' } });
  llamadas.push(r.request().postDataJSON());
  return r.fulfill({ status: falla ? 500 : 200, headers: { 'access-control-allow-origin': '*' }, contentType: 'application/json', body: JSON.stringify(falla ? { error: 'Fallo de prueba' } : { ok: true }) });
});
await page.goto(app.url); await page.waitForSelector('.semaforo', { timeout: 15000 }); await page.waitForTimeout(1500);
const abrir = async (estado, id) => { await page.evaluate(() => document.querySelector('[data-a="cerrarSheet"]')?.click());
  await page.locator('[data-a="facturasLista"]').first().click(); if (estado) await page.locator(`.sheet [data-a="facturasLista"][data-e="${estado}"]`).first().click();
  await page.locator(`[data-a="facturaAbrir"][data-id="${id}"]`).click(); await page.waitForSelector('text=Revisa la factura'); };
const B = page.locator('#factura-descartar'), pregunta = async () => (await B.textContent()).includes('Seguro');

await abrir('', 'f1');
ok(await B.count() === 1, 'sin revisar y sin duplicada: se puede descartar');
const cajas = await page.evaluate(() => [...document.querySelectorAll('.sheet .inp, #factura-descartar')].map((e) => { const r = e.getBoundingClientRect(); return [r.left, r.right, r.height]; }));
ok(cajas.every(([l, d]) => l >= 0 && d <= 390) && cajas.at(-1)[2] >= 44, 'los campos y el botón caben a 390 px');
const css = await page.evaluate(() => { const c = getComputedStyle(document.querySelector('.sheet input[type="date"]')); return c.appearance + ' ' + c.minWidth; });
ok(css === 'none 0px', 'la fecha no impone un ancho propio (' + css + ')');
if (process.env.CAPTURAS) { await B.scrollIntoViewIfNeeded(); await page.screenshot({ path: path.join(process.env.CAPTURAS, 'factura-descartar.png') }); }
await B.click(); ok(!llamadas.length && (await pregunta()), 'el primer toque solo pregunta');
await page.waitForTimeout(3800); ok(!(await pregunta()), 'si no se confirma, vuelve a su texto');
await B.click(); await B.click(); await page.waitForSelector('text=Fallo de prueba');
ok(await page.locator('text=Revisa la factura').count() === 1, 'si el servidor falla, se dice y la factura sigue');
falla = false; if (!(await pregunta())) await B.click(); await B.click(); await page.waitForSelector('text=Factura descartada');
ok(llamadas.length === 2 && llamadas.every((l) => l.accion === 'descartar' && l.id === 'f1'), 'el segundo toque la descarta');
ok(!errores.length, 'sin errores de página ' + errores.join(' | '));
// Una factura ya revisada no se puede descartar
await page.waitForTimeout(500); await abrir('revisada', 'f2').catch((e) => console.log('  ' + e.message.split('\n')[0]));
ok(await page.locator('text=Revisa la factura').count() === 1 && !await B.count(), 'ya revisada: no sale «Descartar»');
await nav.close(); app.cerrar();
console.log(fallos ? '\n' + fallos + ' FALLOS' : '\nTodo OK');
process.exit(fallos ? 1 : 0);
