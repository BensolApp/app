// Prueba de navegador de la cola local de fichajes (S8 · MEM-021).
// Uso: node tests/fichajes-cola.test.mjs [raíz de la app]   (necesita el paquete playwright y Chromium)
// Supabase simulado (tests/sim-supabase.mjs): no toca el servidor real.
import { chromium } from 'playwright';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { servirApp, crearSim, sesionFalsa, EMPS } from './sim-supabase.mjs';

const RAIZ = path.resolve(process.argv[2] || path.join(path.dirname(fileURLToPath(import.meta.url)), '..'));
const app = await servirApp(RAIZ);
const nav = await chromium.launch();
let fallos = 0;
const ok = (cond, msg) => { console.log((cond ? 'OK   ' : 'FALLO') + ' ' + msg); if (!cond) fallos++; };
const esperar = async (fn, ms) => { const fin = Date.now() + ms; while (Date.now() < fin) { if (await fn()) return true; await new Promise((r) => setTimeout(r, 250)); } return false; };
const uid = (e) => 'e_' + e.id;

// GPS simulado: tarda `gpsMs` (o no contesta nunca si es null).
async function abrir(sim, gpsMs, ctxPrevio) {
  const ctx = ctxPrevio || await nav.newContext({ serviceWorkers: 'block', viewport: { width: 390, height: 900 }, permissions: ['geolocation'] });
  if (!ctxPrevio) {
    await sim.instalar(ctx);
    await ctx.addInitScript(([s, ms]) => {
      if (!localStorage.getItem('bensol_auth')) localStorage.setItem('bensol_auth', JSON.stringify(s));
      const geo = { getCurrentPosition(ok) { if (ms != null) setTimeout(() => ok({ coords: { latitude: 39.57, longitude: 2.65, accuracy: 12 } }), ms); } };
      Object.defineProperty(navigator, 'geolocation', { get: () => geo });
    }, [sesionFalsa(), gpsMs]);
  }
  const page = await ctx.newPage();
  page.on('pageerror', (e) => console.log('  [error de página]', e.message));
  await page.goto(app.url);
  await page.waitForSelector('[data-a="pedirFichaje"][data-id="' + uid(EMPS[1]) + '"]', { timeout: 15000 });
  return { ctx, page };
}
const tocar = (page, e) => page.click('[data-a="pedirFichaje"][data-id="' + uid(e) + '"]');
const filasDe = (sim, e) => sim.db.fichajes.filter((f) => f.empleado_id === e.id);
const esFich = (r) => r.ruta === '/rest/v1/fichajes';

// 1) Fichar a 5 seguidos con GPS (8 s) y red (3 s) lentos: se guardan los 5.
{
  const sim = crearSim(); sim.retardo['POST /rest/v1/fichajes'] = 3000;
  const { ctx, page } = await abrir(sim, 8000);
  const cinco = EMPS.slice(1);   // 5 operarios
  for (const e of cinco) { await tocar(page, e); await page.waitForTimeout(400); }
  const todos = await esperar(() => cinco.every((e) => filasDe(sim, e).length === 1), 60000);
  ok(todos, '5 fichajes seguidos con GPS y red lentos: ' + cinco.filter((e) => filasDe(sim, e).length).length + ' de 5 guardados');
  ok(sim.db.fichajes.length === 5, 'sin duplicados (' + sim.db.fichajes.length + ' filas)');
  await ctx.close();
}

// 2) Fichaje sin cobertura; al volver la red el servidor responde 500, 504 y 401: no se borra y acaba subiendo.
{
  const sim = crearSim();
  const { ctx, page } = await abrir(sim, 100);
  await ctx.setOffline(true);
  await tocar(page, EMPS[1]);
  await page.waitForTimeout(6500);
  const cartel = await page.locator('#cartel-cola').innerText().catch(() => '');
  ok(/1 fichaje pendiente de enviar/.test(cartel), 'aviso visible sin red: «' + cartel + '»');
  sim.falloUnaVez((r) => r.metodo === 'POST' && esFich(r), { status: 500 });
  sim.falloUnaVez((r) => r.metodo === 'POST' && esFich(r), { status: 504, tipo: 'text/html', body: '<html>504 Gateway Time-out</html>' });
  sim.falloUnaVez((r) => r.metodo === 'POST' && esFich(r), { status: 401, body: JSON.stringify({ code: 'PGRST301', message: 'JWT expired' }) });
  await ctx.setOffline(false);
  const subio = await esperar(() => filasDe(sim, EMPS[1]).length === 1, 45000);
  ok(subio, 'tras 500/504/401 el fichaje no se borra y sube (' + filasDe(sim, EMPS[1]).length + ' fila)');
  ok(sim.refrescos >= 1, '401: se renovó la sesión (' + sim.refrescos + ' renovaciones)');
  ok(sim.fallos.length === 0, 'pasó por los 3 errores del servidor');
  const vacia = await esperar(async () => (await page.evaluate(() => JSON.parse(localStorage.getItem('bensol.colaFichajes') || '[]').length)) === 0, 5000);
  ok(vacia, 'la cola del móvil queda vacía tras la confirmación');
  await ctx.close();
}

// 3) Cerrar la app mientras busca el GPS (a 1 s, dentro del «Deshacer», y a 7 s, ya fuera): se recupera al abrir.
for (const [e, ms] of [[EMPS[2], 1000], [EMPS[3], 7000]]) {
  const sim = crearSim();
  const { ctx, page } = await abrir(sim, null);   // el GPS no contesta
  await tocar(page, e);
  await page.waitForTimeout(ms);
  ok(filasDe(sim, e).length === 0, 'cerrar a ' + ms / 1000 + ' s: aún no ha llegado al servidor');
  await page.close();
  const otra = await abrir(sim, null, ctx);
  const rec = await esperar(() => filasDe(sim, e).length === 1, 45000);
  ok(rec, 'cerrar a ' + ms / 1000 + ' s: se recupera al abrir (' + filasDe(sim, e).length + ' fila, ' + ((filasDe(sim, e)[0] || {}).geo_motivo || '-') + ')');
  await otra.page.close(); await ctx.close();
}

// 4) Sin duplicados: el servidor guarda pero la respuesta se pierde (504), en entrada y en salida.
{
  const sim = crearSim();
  const { ctx, page } = await abrir(sim, 100);
  const e = EMPS[4];
  sim.falloUnaVez((r) => r.metodo === 'POST' && esFich(r), { procesar: true, status: 504, tipo: 'text/html', body: '<html>504</html>' });
  await tocar(page, e);
  await esperar(() => sim.fallos.length === 0, 15000);
  await esperar(async () => (await page.evaluate(() => JSON.parse(localStorage.getItem('bensol.colaFichajes') || '[]').length)) === 0, 30000);
  ok(filasDe(sim, e).length === 1, 'entrada con respuesta perdida: 1 fila (' + filasDe(sim, e).length + ')');
  await page.waitForSelector('[data-a="pedirFichaje"][data-id="' + uid(e) + '"]:has-text("Salida")', { timeout: 15000 });
  sim.falloUnaVez((r) => r.metodo === 'PATCH' && esFich(r), { procesar: true, status: 504, tipo: 'text/html', body: '<html>504</html>' });
  await tocar(page, e);
  await page.click('[data-a="salidaAhora"]');   // entrada de hace menos de 2 minutos: pide confirmar
  const cerrada = await esperar(async () => filasDe(sim, e).every((f) => f.salida) && (await page.evaluate(() => JSON.parse(localStorage.getItem('bensol.colaFichajes') || '[]').length)) === 0, 40000);
  ok(cerrada && filasDe(sim, e).length === 1, 'salida con respuesta perdida: 1 fila cerrada, sin duplicar (' + filasDe(sim, e).length + ')');
  ok(!!(filasDe(sim, e)[0] || {}).salida_cliente_id, 'la salida lleva salida_cliente_id');
  await ctx.close();
}

await nav.close(); app.cerrar();
console.log(fallos ? '\n' + fallos + ' FALLOS' : '\nTodo OK');
process.exit(fallos ? 1 : 0);
