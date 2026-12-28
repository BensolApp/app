// Prueba de navegador: en Hoy, Administración ve «N pendientes» y abre la Bandeja; los demás no la ven ni la piden.
// Uso: node tests/hoy-pendientes.test.mjs [raíz de la app]   (Supabase simulado)
import { chromium } from 'playwright';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { servirApp, crearSim, sesionFalsa, EMP } from './sim-supabase.mjs';

const RAIZ = path.resolve(process.argv[2] || path.join(path.dirname(fileURLToPath(import.meta.url)), '..'));
const app = await servirApp(RAIZ);
const nav = await chromium.launch();
let fallos = 0;
const ok = (cond, msg) => { console.log((cond ? 'OK   ' : 'FALLO') + ' ' + msg); if (!cond) fallos++; };
const avisos = (n) => [{ tipo: 'fichajes', n, de_quien: 'tu' }, { tipo: 'acuses', n: 6, de_quien: 'otros' }, { tipo: 'facturas', n: n ? 2 : 0 }];
async function abrir(rol, n, falla) {
  const sim = crearSim(), yo = { ...EMP, marca: 'BENSOL', rol };
  sim.emp = yo; sim.db.empleados = [yo]; sim.db.v_inicio_bandeja = avisos(n);
  if (falla) sim.fallos.push((r) => (r.ruta === '/rest/v1/v_inicio_bandeja' ? { status: 500 } : null));
  const ctx = await nav.newContext({ serviceWorkers: 'block', viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
  await sim.instalar(ctx);
  await ctx.addInitScript((s) => localStorage.setItem('bensol_auth', JSON.stringify(s)), sesionFalsa(yo));
  const page = await ctx.newPage(); const errores = []; page.on('pageerror', (e) => errores.push(e.message));
  await page.goto(app.url); await page.waitForSelector('.semaforo', { timeout: 15000 }); await page.waitForTimeout(2500);
  return { ctx, page, errores, sim };
}
{ const x = await abrir('admin', 3), t = x.page.locator('#hoy-bandeja');
  ok(await t.count() === 1 && (await t.innerText()).includes('5 pendientes'), 'Administración ve 5 pendientes, sin contar lo que espera a otros');
  const c = await t.boundingBox().catch(() => null);
  ok(c && c.x >= 0 && c.x + c.width <= 390 && c.height >= 44, 'la línea cabe en el móvil y se puede tocar');
  if (process.env.CAPTURAS) await x.page.screenshot({ path: path.join(process.env.CAPTURAS, 'hoy-pendientes.png') });
  await t.click(); await x.page.waitForURL(/\/admin\/#\/bandeja$/, { timeout: 10000 }).catch(() => {});
  ok(/\/admin\/#\/bandeja$/.test(x.page.url()), 'al tocarla se abre la Bandeja');
  await x.ctx.close(); }
{ const x = await abrir('admin', 0); ok(!await x.page.locator('#hoy-bandeja').count() && !x.errores.length, 'sin nada pendiente no sale'); await x.ctx.close(); }
{ const x = await abrir('admin', 3, true); ok(!await x.page.locator('#hoy-bandeja').count() && !x.errores.length, 'si falla la lectura, Hoy sigue funcionando'); await x.ctx.close(); }
{ const x = await abrir('jefe', 3); ok(!await x.page.locator('#hoy-bandeja').count() && !x.sim.log.some((l) => l.includes('v_inicio_bandeja')), 'un encargado ni la ve ni la pide'); await x.ctx.close(); }

await nav.close(); app.cerrar();
console.log(fallos ? '\n' + fallos + ' FALLOS' : '\nTodo OK');
process.exit(fallos ? 1 : 0);
