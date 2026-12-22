// Prueba de navegador: salida olvidada (aviso en «Hoy» y «¿A qué hora salisteis?») y salida a
// menos de 2 minutos de la entrada. Supabase simulado y reloj fijado: lunes 21-12-2026.
// Uso: node tests/salidas.test.mjs [raíz de la app]
import { chromium } from 'playwright';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { servirApp, crearSim, sesionFalsa, EMP, EMPS } from './sim-supabase.mjs';

const RAIZ = path.resolve(process.argv[2] || path.join(path.dirname(fileURLToPath(import.meta.url)), '..'));
const app = await servirApp(RAIZ);
const nav = await chromium.launch();
let fallos = 0;
const ok = (cond, msg) => { console.log((cond ? 'OK   ' : 'FALLO') + ' ' + msg); if (!cond) fallos++; };
const esperar = async (fn, ms) => { const fin = Date.now() + ms; while (Date.now() < fin) { if (await fn()) return true; await new Promise((r) => setTimeout(r, 200)); } return false; };
const M = (hm, dia = 21) => new Date(`2026-12-${dia}T${hm}:00+01:00`);   // hora de Madrid
const abierto = (e, entrada) => ({ id: crypto.randomUUID(), empleado_id: e.id, obra_id: null, entrada: entrada.toISOString(), salida: null, estado: 'ok' });
const boton = (e, a = 'pedirFichaje') => `[data-a="${a}"][data-id="e_${e.id}"]`;
const cola = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('bensol.colaFichajes') || '[]'));
const fila = (sim, e) => sim.db.fichajes.find((f) => f.empleado_id === e.id);

// Una prueba: reloj a `ahora`, fichajes de partida y persona que entra. Un fallo no para las demás.
async function prueba(titulo, { ahora, fichajes = [], emp = EMP }, fn) {
  console.log('-- ' + titulo);
  const sim = crearSim(), arranque = Date.now();
  sim.ahora = () => ahora.getTime() + Date.now() - arranque;
  sim.emp = emp;
  if (!sim.db.empleados.some((e) => e.id === emp.id)) sim.db.empleados.push({ ...emp });
  sim.db.empleados.find((e) => e.id === emp.id).rol = emp.rol;
  sim.db.fichajes.push(...fichajes);
  const ctx = await nav.newContext({ serviceWorkers: 'block', viewport: { width: 390, height: 900 }, timezoneId: 'Europe/Madrid' });
  ctx.setDefaultTimeout(8000);
  await sim.instalar(ctx);
  await ctx.clock.install({ time: ahora });
  await ctx.addInitScript((s) => {
    if (!localStorage.getItem('bensol_auth')) localStorage.setItem('bensol_auth', JSON.stringify(s));
    const geo = { getCurrentPosition(bien) { setTimeout(() => bien({ coords: { latitude: 39.57, longitude: 2.65, accuracy: 12 } }), 100); } };
    Object.defineProperty(navigator, 'geolocation', { get: () => geo });
  }, { ...sesionFalsa(emp), expires_at: Math.floor(ahora / 1000) + 86400 * 30 });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => { ok(false, 'error de página: ' + e.message); });
  page.on('dialog', (d) => { ok(false, 'cuadro nativo del navegador: ' + d.message()); d.dismiss(); });
  try {
    await page.goto(app.url);
    await page.waitForSelector('.semaforo [data-a="pedirFichaje"]:not([disabled]), [data-a="adminFichar"]', { timeout: 15000 });
    await fn(page, sim);
  } catch (e) { ok(false, titulo + ': ' + String(e.message).split('\n')[0]); }
  await ctx.close();
}
const [JEFE, DOS, TRES, CUATRO] = EMPS;

await prueba('Antes de las 18:30 no avisa', { ahora: M('18:20'), fichajes: [abierto(DOS, M('09:00'))] }, async (page) => {
  ok(await page.locator('#sin-salida').count() === 0, 'a las 18:20 no hay aviso');
});
await prueba('Pasadas las 18:30 avisa al encargado y ficha a todos a la hora que diga',
  { ahora: M('21:00'), fichajes: [abierto(DOS, M('08:00')), abierto(TRES, M('08:30')), abierto(CUATRO, M('18:40'))] }, async (page, sim) => {
    const t = await page.locator('#sin-salida').innerText();
    ok(/2 personas/i.test(t) && t.includes(DOS.nombre) && t.includes(TRES.nombre) && !t.includes(CUATRO.nombre), 'avisa de los 2 que siguen dentro (no de quien entró a las 18:40)');
    await page.click('#sin-salida button');
    ok(await page.locator('#cuadrilla-lista input:checked').count() === 2, 'abre la lista con los 2 marcados');
    await page.click('[data-a="cuadrillaFichar"]');
    ok(/¿A qué hora salisteis\?/i.test(await page.locator('.sheet').innerText()), 'más de 12 h: pregunta la hora');
    await page.fill('[data-f="salidaHora"]', '08:15');
    await page.click('[data-a="salidaConHora"]');
    ok(/no valen para/.test(await page.locator('.sheet [role="alert"]').innerText()) && !(await cola(page)).length, 'una hora que no cuadra con todos se rechaza y no se ficha nada');
    await page.fill('[data-f="salidaHora"]', '18:00');
    await page.click('[data-a="salidaConHora"]');
    ok(await esperar(() => fila(sim, DOS).salida && fila(sim, TRES).salida, 15000), 'salidas guardadas');
    ok([DOS, TRES].every((e) => fila(sim, e).salida === M('18:00').toISOString() && fila(sim, e).salida_diferida === true), 'las dos a las 18:00, marcadas como diferidas (' + fila(sim, DOS).salida + ')');
    ok(fila(sim, DOS).entrada === M('08:00').toISOString() && !fila(sim, CUATRO).salida, 'la entrada no cambia y quien no estaba marcado sigue dentro');
    ok(fila(sim, DOS).salida_lat == null, 'sin posición: la de ahora no es la de la salida');
  });
await prueba('Olvidado del día anterior', { ahora: M('09:00', 22), fichajes: [abierto(DOS, M('08:00'))] }, async (page, sim) => {
  ok(await page.locator('#sin-salida').count() === 1, 'a la mañana siguiente sigue avisando');
  await page.click(boton(DOS));
  await page.fill('[data-f="salidaHora"]', '17:30');
  await page.click('[data-a="salidaConHora"]');
  await esperar(() => fila(sim, DOS).salida, 15000);
  ok(fila(sim, DOS).salida === M('17:30').toISOString(), 'la salida queda en el día de la entrada (' + fila(sim, DOS).salida + ')');
});
await prueba('Más de 3 días: la hora la pone Administración', { ahora: M('21:00', 21), fichajes: [abierto(DOS, M('08:00', 17))] }, async (page) => {
  await page.click(boton(DOS));
  await page.fill('[data-f="salidaHora"]', '17:30');
  await page.click('[data-a="salidaConHora"]');
  ok(/Administración/.test(await page.locator('.sheet [role="alert"]').innerText()) && !(await cola(page)).length, 'lo dice y no manda una hora que el servidor cambiaría');
});
await prueba('Más de 12 h con «Ahora» (la propia)', { ahora: M('21:00'), fichajes: [abierto(JEFE, M('08:00'))] }, async (page, sim) => {
  await page.click('.semaforo ' + boton(JEFE));
  ok(!(await cola(page)).length, 'pregunta antes de fichar');
  await page.click('[data-a="salidaAhora"]');
  await page.click('[data-a="gf_geoAhoraNo"]');   // comunicación de geolocalización, sin firmar en la simulación
  await esperar(() => fila(sim, JEFE).salida, 20000);
  ok(Math.abs(Date.parse(fila(sim, JEFE).salida) - M('21:00')) < 60000 && !fila(sim, JEFE).salida_diferida, 'salida a la hora de ahora (' + fila(sim, JEFE).salida + (fila(sim, JEFE).salida_diferida ? ', diferida' : '') + ')');
});
await prueba('Más de 12 h con hora (la propia, pasando por el aviso de geolocalización)', { ahora: M('21:00'), fichajes: [abierto(JEFE, M('08:00'))] }, async (page, sim) => {
  await page.click('.semaforo ' + boton(JEFE));
  await page.fill('[data-f="salidaHora"]', '18:00');
  await page.click('[data-a="salidaConHora"]');
  await page.click('[data-a="gf_geoAhoraNo"]');
  await esperar(() => fila(sim, JEFE).salida, 20000);
  ok(fila(sim, JEFE).salida === M('18:00').toISOString(), 'la hora indicada no se pierde por el camino (' + fila(sim, JEFE).salida + ')');
});
await prueba('Jornada normal: sin preguntas', { ahora: M('18:00'), fichajes: [abierto(DOS, M('06:55'))] }, async (page) => {
  await page.click(boton(DOS));
  ok((await cola(page)).length === 1 && await page.locator('[data-a="salidaAhora"]').count() === 0, 'a las 11 h (jornada larga de obra) se ficha en un toque, como siempre');
});
await prueba('Salida a menos de 2 minutos: propia, por otro y cuadrilla',
  { ahora: M('08:01'), fichajes: [abierto(JEFE, M('08:00')), abierto(DOS, M('08:00')), abierto(TRES, M('07:50')), abierto(CUATRO, M('07:50'))] }, async (page, sim) => {
    for (const [que, sel] of [['propia', '.semaforo ' + boton(JEFE)], ['de otro', '.hoja ' + boton(DOS)]]) {
      await page.click(sel);
      ok(/hace menos de 2 minutos/.test(await page.locator('.sheet').innerText({ timeout: 3000 }).catch(() => '')) && !(await cola(page)).length, 'salida ' + que + ': pide confirmar y no ficha nada');
      await page.click('[data-a="salidaNo"]');
    }
    ok(!fila(sim, JEFE).salida && !fila(sim, DOS).salida, '«Cancelar» los deja dentro');
    sim.cuadrilla = [];
    await page.click('[data-a="cuadrillaAbrir"]');
    await page.click('[data-a="cuadrillaTipo"][data-v="salida"]');
    for (const e of [DOS, TRES]) await page.click(`#cuadrilla-lista [data-id="e_${e.id}"]`);
    await page.click('[data-a="cuadrillaFichar"]');
    const t = await page.locator('.sheet').innerText();
    ok(t.includes(DOS.nombre) && !t.includes(TRES.nombre) && !(await cola(page)).length, 'cuadrilla: pide confirmar y nombra solo a quien acaba de entrar');
    await page.click('[data-a="salidaNo"]');
    ok(await page.locator('#cuadrilla-lista input:checked').count() === 2, '«Cancelar» vuelve a la lista sin perder lo marcado');
    await page.click('[data-a="cuadrillaFichar"]');
    await page.click('[data-a="salidaAhora"]');
    ok(await esperar(() => fila(sim, DOS).salida && fila(sim, TRES).salida, 15000) && !fila(sim, CUATRO).salida, 'al confirmar se fichan los 2 marcados');
  });
const ADMIN = { ...EMP, rol: 'admin' };
await prueba('Administración: hora exacta y confirmación', { ahora: M('21:00'), emp: ADMIN, fichajes: [abierto(DOS, M('08:00')), abierto(TRES, M('20:59'))] }, async (page, sim) => {
  await page.click(boton(TRES, 'adminFichar'));
  ok(/hace menos de 2 minutos/.test(await page.locator('.sheet').innerText()), 'menos de 2 minutos: pide confirmar');
  await page.click('[data-a="salidaNo"]');
  await page.click(boton(DOS, 'adminFichar'));
  await page.fill('[data-f="salidaHora"]', '18:00');
  await page.click('[data-a="salidaConHora"]');
  await esperar(() => fila(sim, DOS).salida, 15000);
  ok(fila(sim, DOS).salida === M('18:00').toISOString(), 'más de 12 h: guarda la hora indicada (' + fila(sim, DOS).salida + ')');
});
await prueba('Operario: sin aviso del equipo', { ahora: M('21:00'), emp: DOS, fichajes: [abierto(DOS, M('08:30')), abierto(TRES, M('08:30'))] }, async (page) => {
  ok(await page.locator('#sin-salida').count() === 0, 'el aviso es solo del encargado');
});

await nav.close(); app.cerrar();
console.log(fallos ? '\n' + fallos + ' FALLOS' : '\nTodo OK');
process.exit(fallos ? 1 : 0);
