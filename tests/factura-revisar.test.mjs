// Prueba de navegador: en «Revisa la factura» los campos caben en el móvil, la fecha incluida, y «Descartar» solo sale con una repetida.
// Uso: node tests/factura-revisar.test.mjs [raíz de la app]   (Supabase simulado)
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
sim.db.facturas_recibidas = [factura('f1')];
const ctx = await nav.newContext({ serviceWorkers: 'block', viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
await sim.instalar(ctx);
await ctx.addInitScript((s) => localStorage.setItem('bensol_auth', JSON.stringify(s)), sesionFalsa(yo));
const page = await ctx.newPage(); const errores = []; page.on('pageerror', (e) => errores.push(e.message));
await page.goto(app.url); await page.waitForSelector('.semaforo', { timeout: 15000 }); await page.waitForTimeout(1500);
await page.locator('[data-a="facturasLista"]').first().click();
await page.locator('[data-a="facturaAbrir"][data-id="f1"]').click(); await page.waitForSelector('text=Revisa la factura');
const cajas = await page.evaluate(() => [...document.querySelectorAll('.sheet .inp')].map((e) => { const r = e.getBoundingClientRect(); return [r.left, r.right]; }));
ok(cajas.length > 5 && cajas.every(([l, d]) => l >= 0 && d <= 390), 'los campos caben a 390 px');
const css = await page.evaluate(() => { const c = getComputedStyle(document.querySelector('.sheet input[type="date"]')); return c.appearance + ' ' + c.minWidth; });
ok(css === 'none 0px', 'la fecha no impone un ancho propio (' + css + ')');
ok(!await page.locator('[data-a="facturaDescartar"]').count(), 'sin repetida no sale «Descartar»');
ok(!errores.length, 'sin errores de página ' + errores.join(' | '));
await nav.close(); app.cerrar();
console.log(fallos ? '\n' + fallos + ' FALLOS' : '\nTodo OK');
process.exit(fallos ? 1 : 0);
