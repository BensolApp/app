// Prueba de navegador: fotos de un parte hecho CON red que no suben (S8 · MEM-021).
// La foto que falla queda en la cola del móvil y se reintenta sola, sin duplicar.
// Uso: node tests/fotos-parte.test.mjs [raíz de la app]   (Supabase simulado: no toca el servidor real)
import { chromium } from 'playwright';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { servirApp, crearSim, sesionFalsa } from './sim-supabase.mjs';

const RAIZ = path.resolve(process.argv[2] || path.join(path.dirname(fileURLToPath(import.meta.url)), '..'));
const app = await servirApp(RAIZ);
const nav = await chromium.launch();
let fallos = 0;
const ok = (cond, msg) => { console.log((cond ? 'OK   ' : 'FALLO') + ' ' + msg); if (!cond) fallos++; };
const esperar = async (fn, ms) => { const fin = Date.now() + ms; while (Date.now() < fin) { if (await fn()) return true; await new Promise((r) => setTimeout(r, 250)); } return false; };
// PNG de 1×1 px.
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
const OBRA = { id: '00000000-0000-4000-9000-000000000001', nombre: 'Obra de prueba', cliente: 'Cliente', direccion: 'Calle 1', marca: 'BENSOL', estado: 'activa', creado_en: new Date().toISOString() };
const esSubida = (r) => r.metodo === 'POST' && r.ruta.startsWith('/storage/v1/object/');

async function abrir(sim) {
  const ctx = await nav.newContext({ serviceWorkers: 'block', viewport: { width: 390, height: 900 } });
  await sim.instalar(ctx);
  await ctx.addInitScript((s) => { if (!localStorage.getItem('bensol_auth')) localStorage.setItem('bensol_auth', JSON.stringify(s)); }, sesionFalsa());
  const page = await ctx.newPage();
  page.on('pageerror', (e) => console.log('  [error de página]', e.message));
  await page.goto(app.url);
  await page.waitForSelector('[data-a="pedirFichaje"]', { timeout: 15000 });
  await page.waitForTimeout(1000);
  return { ctx, page };
}
// Lanza una acción de la app como si se tocara un botón con data-a.
const accion = (page, a, datos = {}) => page.evaluate(([a, datos]) => {
  const b = document.createElement('button'); b.dataset.a = a; Object.assign(b.dataset, datos); b.style.display = 'none';
  document.body.appendChild(b); b.click(); b.remove();
}, [a, datos]);

async function hacerParteConFotos(page, n) {
  await accion(page, 'nuevoParte', { id: OBRA.id });
  for (let i = 0; i < n; i++) {
    const [fc] = await Promise.all([page.waitForEvent('filechooser'), accion(page, 'pedirArchivo', { galeria: '1' })]);
    await fc.setFiles({ name: 'foto' + (i + 1) + '.png', mimeType: 'image/png', buffer: PNG });
    await page.waitForTimeout(500);
  }
  await accion(page, 'guardarEnviar', { enviar: '' });
}

// 1) Parte con 2 fotos y red: la 2.ª falla (500 y luego 503) → queda en la cola y sube sola.
{
  const sim = crearSim(); sim.db.obras.push({ ...OBRA });
  const { ctx, page } = await abrir(sim);
  let n = 0;
  sim.fallos.push((r) => { if (!esSubida(r)) return null; n++; return n === 2 ? { status: 500, body: JSON.stringify({ statusCode: '500', error: 'Internal', message: 'error 500' }) } : n === 3 ? { status: 503, body: JSON.stringify({ statusCode: '503', error: 'Unavailable', message: 'error 503' }) } : null; });
  await hacerParteConFotos(page, 2);
  await esperar(() => sim.db.partes.length === 1, 15000);
  ok(sim.db.partes.length === 1, 'el parte se guarda (' + sim.db.partes.length + ')');
  const cartel = await esperar(async () => /1 parte pendiente de enviar/.test(await page.locator('#cartel-cola').innerText().catch(() => '')), 10000);
  ok(cartel, 'aviso visible «1 parte pendiente de enviar» con la foto que falló');
  const subio = await esperar(() => sim.db.parte_adjuntos.length === 2, 60000);
  ok(subio, 'la foto que falló se reintenta y sube (' + sim.db.parte_adjuntos.length + ' de 2, ' + n + ' intentos de subida)');
  ok(new Set(sim.db.parte_adjuntos.map((a) => a.ruta)).size === sim.db.parte_adjuntos.length, 'sin fotos duplicadas');
  const vacia = await esperar(async () => !(await page.locator('#cartel-cola').count()), 10000);
  ok(vacia, 'la cola del móvil queda vacía');
  await ctx.close();
}

// 2) La foto llega al almacén pero la respuesta se pierde (504): al reintentar no se duplica.
{
  const sim = crearSim(); sim.db.obras.push({ ...OBRA });
  const { ctx, page } = await abrir(sim);
  sim.falloUnaVez(esSubida, { procesar: true, status: 504, tipo: 'text/html', body: '<html>504</html>' });
  await hacerParteConFotos(page, 1);
  const subio = await esperar(() => sim.db.parte_adjuntos.length >= 1, 60000);
  await page.waitForTimeout(3000);
  ok(subio && sim.db.parte_adjuntos.length === 1 && sim.db.storage.length === 1, 'respuesta perdida: 1 archivo y 1 fila (' + sim.db.storage.length + ' / ' + sim.db.parte_adjuntos.length + ')');
  await ctx.close();
}

await nav.close(); app.cerrar();
console.log(fallos ? '\n' + fallos + ' FALLOS' : '\nTodo OK');
process.exit(fallos ? 1 : 0);
