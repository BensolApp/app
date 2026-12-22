// Prueba de navegador: «Fichar a la cuadrilla» (S8 · MEM-021). Supabase simulado.
// Cuadrilla de 6 con red lenta: 6 fichajes guardados, sin duplicados; quitar a uno de la lista.
// Uso: node tests/cuadrilla.test.mjs [raíz de la app]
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
const HOY = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Madrid' }).format(new Date());
const OBRA = { id: '00000000-0000-4000-9000-000000000001', nombre: 'Obra de prueba', cliente: 'Cliente', direccion: 'Calle 1', marca: 'BENSOL', estado: 'activa', creado_en: new Date().toISOString() };
const SEPTIMO = { id: '00000000-0000-4000-8000-000000000007', nombre: 'Peón 7', email: 'p7@ejemplo.test', rol: 'operario', activo: true, user_id: 'u-7' };

async function abrir(sim) {
  const ctx = await nav.newContext({ serviceWorkers: 'block', viewport: { width: 390, height: 900 }, timezoneId: 'Europe/Madrid' });
  await sim.instalar(ctx);
  await ctx.addInitScript((s) => {
    if (!localStorage.getItem('bensol_auth')) localStorage.setItem('bensol_auth', JSON.stringify(s));
    const geo = { getCurrentPosition(ok) { setTimeout(() => ok({ coords: { latitude: 39.57, longitude: 2.65, accuracy: 12 } }), 4000); } };
    Object.defineProperty(navigator, 'geolocation', { get: () => geo });
  }, sesionFalsa());
  const page = await ctx.newPage();
  page.on('pageerror', (e) => console.log('  [error de página]', e.message));
  await page.goto(app.url);
  await page.waitForSelector('[data-a="cuadrillaAbrir"]', { timeout: 15000 });
  await page.waitForTimeout(1000);
  return { ctx, page };
}
const filasDe = (sim, e) => sim.db.fichajes.filter((f) => f.empleado_id === e.id);

// 1) Cuadrilla planificada de 6, red lenta (3 s por fichaje): 6 entradas guardadas, sin duplicados.
{
  const sim = crearSim();
  sim.db.empleados.push({ ...SEPTIMO });
  sim.db.obras.push({ ...OBRA });
  sim.db.v_planificacion_dia = [{ id: 'pl1', fecha: HOY, obra_id: OBRA.id, empleado_id: EMPS[0].id, codigo: 'OB-1', obra: 'Obra de prueba' }];
  const seis = [...EMPS.slice(1), SEPTIMO];
  sim.cuadrilla = seis.map((e) => ({ empleado_id: e.id, nombre: e.nombre, origen: 'plan' }));
  sim.retardo['POST /rest/v1/fichajes'] = 3000;
  const { ctx, page } = await abrir(sim);
  await page.click('[data-a="cuadrillaAbrir"]');
  await page.waitForSelector('#cuadrilla-lista [data-a="cuadrillaMarcar"]');
  const marcadas = await page.locator('#cuadrilla-lista input:checked').count();
  ok(marcadas === 6, 'lista previa con las 6 personas marcadas (' + marcadas + ')');
  ok(/Planificados hoy/.test(await page.locator('.sheet').innerText()), 'dice de dónde sale la cuadrilla (plan de hoy)');
  await page.click('[data-a="cuadrillaFichar"]');
  const cartel = await esperar(async () => /6 fichajes pendientes de enviar/.test(await page.locator('#cartel-cola').innerText().catch(() => '')), 5000);
  ok(cartel, 'aviso «6 fichajes pendientes de enviar» mientras sube');
  const todos = await esperar(() => seis.every((e) => filasDe(sim, e).length === 1), 90000);
  ok(todos, 'cuadrilla de 6 con red lenta: ' + seis.filter((e) => filasDe(sim, e).length).length + ' de 6 guardados');
  ok(sim.db.fichajes.length === 6, 'sin duplicados (' + sim.db.fichajes.length + ' filas)');
  ok(sim.db.fichajes.every((f) => f.lat != null), 'el GPS llega después y se apunta en cada fichaje');
  // 2) Salida de la cuadrilla quitando a uno de la lista.
  await esperar(async () => (await page.evaluate(() => JSON.parse(localStorage.getItem('bensol.colaFichajes') || '[]').length)) === 0, 20000);
  await page.waitForTimeout(1500);
  await page.click('[data-a="cuadrillaAbrir"]');
  await page.waitForSelector('#cuadrilla-lista [data-a="cuadrillaMarcar"]');
  ok(/Fichar salida/i.test(await page.locator('[data-a="cuadrillaFichar"]').innerText()), 'con todos dentro propone la salida');
  await page.click('#cuadrilla-lista [data-a="cuadrillaMarcar"][data-id="e_' + SEPTIMO.id + '"]');
  ok(/\(5\)/.test(await page.locator('[data-a="cuadrillaFichar"]').innerText()), 'quitar a uno: 5 marcados');
  await page.click('[data-a="cuadrillaFichar"]');
  await page.click('[data-a="salidaAhora"]');   // entradas de hace menos de 2 minutos: pide confirmar
  const cerradas = await esperar(() => seis.slice(0, 5).every((e) => filasDe(sim, e)[0].salida), 90000);
  ok(cerradas && !filasDe(sim, SEPTIMO)[0].salida, 'salida de 5; el que se quitó sigue dentro');
  ok(sim.db.fichajes.length === 6, 'sigue sin duplicados (' + sim.db.fichajes.length + ' filas)');
  await ctx.close();
}

await nav.close(); app.cerrar();
console.log(fallos ? '\n' + fallos + ' FALLOS' : '\nTodo OK');
process.exit(fallos ? 1 : 0);
