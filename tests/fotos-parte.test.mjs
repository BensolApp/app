// Prueba de navegador: fotos de un parte hecho CON red que no suben (S8 · MEM-021).
// La foto que falla queda en la cola del móvil y se reintenta sola, sin duplicar.
// También: cerrar la app a mitad de la subida, y el borrador con 15 fotos o más.
// Uso: node tests/fotos-parte.test.mjs [raíz de la app]   (Supabase simulado: no toca el servidor real)
import { chromium } from 'playwright';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { servirApp, crearSim, sesionFalsa, EMP } from './sim-supabase.mjs';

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

let INICIO = '[data-a="pedirFichaje"], .adj.row';
async function abrir(sim, cuota, sw = 'block') {
  const ctx = await nav.newContext({ serviceWorkers: sw, viewport: { width: 390, height: 900 } });
  await sim.instalar(ctx);
  await ctx.addInitScript((s) => { if (!localStorage.getItem('bensol_auth')) localStorage.setItem('bensol_auth', JSON.stringify(s)); }, sesionFalsa());
  return { ctx, page: await abrirPagina(ctx, cuota) };
}
async function abrirPagina(ctx, cuota) {
  const page = await ctx.newPage();
  // Antes de cargar la app: el navegador recuerda la cuota desde el primer uso.
  if (cuota) await (await ctx.newCDPSession(page)).send('Storage.overrideQuotaForOrigin', { origin: new URL(app.url).origin, quotaSize: cuota });
  await page.addInitScript(() => {   // guarda todos los avisos que salen, aunque duren poco
    window.__avisos = [];
    new MutationObserver((ms) => ms.forEach((m) => m.addedNodes.forEach((n) => { const t = n.textContent || ''; if (t && t.length < 400) window.__avisos.push(t); }))).observe(document, { childList: true, subtree: true });
  });
  page.on('pageerror', (e) => console.log('  [error de página]', e.message));
  await page.goto(app.url);
  await page.waitForSelector(INICIO, { timeout: 15000 });   // inicio, o el parte a medias recuperado
  await page.waitForTimeout(1000);
  return page;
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

// Fotos con ruido, del tamaño de una foto real ya comprimida: 15 no caben en localStorage.
async function fotosGrandes(n) {
  const p = await nav.newPage();
  const urls = await p.evaluate((n) => Array.from({ length: n }, () => {
    const c = document.createElement('canvas'); c.width = 1100; c.height = 825;
    const x = c.getContext('2d'), im = x.createImageData(1100, 825);
    for (let i = 0; i < im.data.length; i += 4) { const v = 90 + Math.random() * 90; im.data[i] = im.data[i + 1] = im.data[i + 2] = v; im.data[i + 3] = 255; }
    x.putImageData(im, 0, 0); return c.toDataURL('image/jpeg', 0.8);
  }), n);
  await p.close();
  return urls.map((u, i) => ({ name: 'foto' + (i + 1) + '.jpg', mimeType: 'image/jpeg', buffer: Buffer.from(u.split(',')[1], 'base64') }));
}
const pequenas = (n) => Array.from({ length: n }, (_, i) => ({ name: 'foto' + (i + 1) + '.png', mimeType: 'image/png', buffer: PNG }));
async function parteConFotos(page, fotos) {
  await accion(page, 'nuevoParte', { id: OBRA.id });
  const [fc] = await Promise.all([page.waitForEvent('filechooser'), accion(page, 'pedirArchivo', { galeria: '1' })]);
  await fc.setFiles(fotos);
  return esperar(async () => await page.locator('.adj.row').count() === fotos.length, 30000);
}
// Mata el proceso de la página, como hace el móvil: sin pagehide ni nada que se ejecute al salir.
async function matar(page) {
  const caida = page.waitForEvent('crash', { timeout: 10000 }).catch(() => console.log('  [no se pudo matar: se cierra sin más]'));
  page.context().newCDPSession(page).then((c) => c.send('Page.crash')).catch(() => {});
  await caida; await page.close().catch(() => {});
}
const nombres = (sim) => sim.db.parte_adjuntos.map((a) => a.nombre).sort().join();
const esperados = (n, ext) => Array.from({ length: n }, (_, i) => 'foto' + (i + 1) + '.' + ext).sort().join();
const esFila = (r) => r.metodo === 'POST' && r.ruta === '/rest/v1/parte_adjuntos';

// 3) La app se cierra a mitad de la subida de 15 fotos: al abrirla suben las que faltan.
//    El corte cae: antes de subir la 13.ª; con la 8.ª subida pero sin su fila; con la fila puesta y sin respuesta.
for (const [caso, en, regla] of [
  ['cerrar con 12 de 15 subidas', 13, (r) => esSubida(r) && { colgar: true }],
  ['corte entre el archivo y su fila', 8, (r) => esFila(r) && { colgar: true }],
  ['corte entre la fila y la confirmación', 8, (r) => esFila(r) && { procesar: true, colgar: true }],
]) {
  const sim = crearSim(); sim.db.obras.push({ ...OBRA });
  const { ctx, page } = await abrir(sim);
  let n = 0, cortado = false, activa = true;
  sim.fallos.push((r) => { const x = activa && regla(r); if (!x) return null; if (++n !== en) return null; cortado = true; return x; });
  ok(await parteConFotos(page, pequenas(15)), caso + ': 15 fotos puestas en el parte');
  await accion(page, 'guardarEnviar', { enviar: '' });
  await esperar(() => cortado, 30000);
  await page.waitForTimeout(300);
  const antes = sim.db.parte_adjuntos.length;
  await matar(page); activa = false;
  const p2 = await abrirPagina(ctx);
  await esperar(() => sim.db.parte_adjuntos.length >= 15, 20000);
  await p2.waitForTimeout(4000);
  ok(cortado && nombres(sim) === esperados(15, 'png'), caso + ': llegan las 15, ninguna repetida (' + antes + ' al cerrar, ' + sim.db.parte_adjuntos.length + ' al final)');
  ok(sim.db.storage.length === 15 && sim.db.partes.length === 1, caso + ': 15 archivos y 1 parte (' + sim.db.storage.length + ' / ' + sim.db.partes.length + ')');
  ok(!(await p2.locator('#cartel-cola').count()) && !(await p2.locator('.adj.row').count()), caso + ': cola vacía y sin borrador que reenviar');
  await ctx.close();
}

// 4) El borrador del parte guarda 15 y 20 fotos y las recupera al volver a abrir.
for (const num of [15, 20]) {
  const sim = crearSim(); sim.db.obras.push({ ...OBRA });
  const { ctx, page } = await abrir(sim);
  const fotos = await fotosGrandes(num);
  ok(await parteConFotos(page, fotos), 'borrador: ' + num + ' fotos puestas (' + Math.round(fotos[0].buffer.length / 1024) + ' KB cada una)');
  await page.waitForTimeout(3000);
  ok(!(await page.evaluate(() => window.__avisos.some((t) => /No queda espacio/.test(t)))), 'borrador: ' + num + ' fotos sin aviso de espacio');
  await matar(page);
  const p2 = await abrirPagina(ctx);
  await esperar(async () => await p2.locator('.adj.row').count() === num, 10000);
  const hay = await p2.locator('.adj.row').count();
  ok(hay === num, 'borrador: se recuperan ' + hay + ' de ' + num);
  await accion(p2, 'guardarEnviar', { enviar: '' });
  await esperar(() => sim.db.parte_adjuntos.length >= num, 30000);
  ok(nombres(sim) === esperados(num, 'jpg') && sim.db.parte_adjuntos.every((a) => a.bytes > 100000), 'borrador recuperado: se envía con sus ' + num + ' fotos enteras (' + sim.db.parte_adjuntos.length + ')');
  await esperar(async () => !(await p2.locator('.adj.row').count()), 10000);
  const restos = await p2.evaluate(() => new Promise((res) => { const r = indexedDB.open('bensol-sin-red'); r.onsuccess = () => { const g = r.result.transaction('copia').objectStore('copia').getAllKeys(); g.onsuccess = () => res(g.result.filter((k) => String(k).startsWith('foto:')).length + (localStorage.getItem('bensol.parte.borrador') ? 1 : 0)); }; }));
  ok(restos === 0, 'borrador enviado: no queda nada en el móvil (' + restos + ')');
  await ctx.close();
}

// 5) Móvil sin espacio (cuota real del navegador): se dice cuántas no se guardan y las demás se conservan.
{
  const sim = crearSim(); sim.db.obras.push({ ...OBRA });
  const { ctx, page } = await abrir(sim, 3e6);
  await parteConFotos(page, await fotosGrandes(20));
  await page.waitForTimeout(6000);
  const avisos = await page.evaluate(() => window.__avisos.filter((t) => /No queda espacio/.test(t)));
  const n = Number((/: (\d+) de las 20 fotos/.exec(avisos.at(-1) || '') || [])[1] || 0);
  ok(n > 0 && n < 20, 'sin espacio: aviso «' + (avisos.at(-1) || 'ninguno') + '»');
  ok(await page.evaluate(() => { try { localStorage.setItem('prueba', 'x'.repeat(150000)); localStorage.removeItem('prueba'); return true; } catch (e) { return false; } }), 'sin espacio: queda sitio para la cola de fichajes');
  await matar(page);
  const p2 = await abrirPagina(ctx);
  await esperar(async () => await p2.locator('.adj.row').count() > 0, 10000);
  const hay = await p2.locator('.adj.row').count();
  ok(n > 0 && hay === 20 - n, 'sin espacio: se conservan las demás (' + hay + ' de 20, ' + n + ' avisadas)');
  ok(await p2.evaluate((n) => window.__avisos.some((t) => t.includes(n + (n === 1 ? ' foto no se pudo guardar' : ' fotos no se pudieron guardar'))), n), 'sin espacio: al abrir se dice cuántas faltan');
  await ctx.close();
}

// 6) Formatos de la versión anterior: borrador con las fotos dentro y cola con fotos sin uid.
{
  const sim = crearSim(); sim.db.obras.push({ ...OBRA });
  const { ctx, page } = await abrir(sim);
  await parteConFotos(page, pequenas(1));
  await page.waitForTimeout(1500);
  await page.evaluate((png) => {
    const foto = (i) => ({ id: 'a' + i, nombre: 'foto' + i + '.png', ext: 'PNG', peso: '1 KB', img: true, data: 'data:image/png;base64,' + png });
    const V = JSON.parse(localStorage.getItem('bensol.parte.borrador'));
    V.draft.desc = 'Borrador antiguo'; V.draft.adjuntos = [1, 2, 3].map(foto); delete V.draft.idCliente;
    window.__viejo = JSON.stringify(V);
  }, PNG.toString('base64'));
  const viejo = await page.evaluate(() => window.__viejo);
  await accion(page, 'parteCancelar'); await accion(page, 'parteCancelarSi');
  await matar(page);
  const pv = await ctx.newPage(); await pv.goto(app.url + 'manifest.webmanifest');
  await pv.evaluate((v) => localStorage.setItem('bensol.parte.borrador', v), viejo); await pv.close();
  const p2 = await abrirPagina(ctx);
  await esperar(async () => await p2.locator('.adj.row').count() === 3, 10000);
  await p2.waitForTimeout(1500);   // ya guardado con el formato nuevo
  await matar(p2);
  const p3 = await abrirPagina(ctx);
  await esperar(async () => await p3.locator('.adj.row').count() === 3, 10000);
  const hay = await p3.locator('.adj.row').count();
  ok(hay === 3, 'borrador antiguo: se recupera con sus fotos, también tras pasar al formato nuevo (' + hay + ' de 3)');
  await accion(p3, 'guardarEnviar', { enviar: '' });
  await esperar(() => sim.db.parte_adjuntos.length >= 3, 15000);
  ok(nombres(sim) === esperados(3, 'png'), 'borrador antiguo: se envía con las 3 fotos');
  await esperar(async () => !(await p3.locator('.adj.row').count()), 10000);
  sim.db.parte_adjuntos.length = 0;
  await p3.evaluate(({ png, obra, user }) => new Promise((res) => {
    const id = crypto.randomUUID(), adjuntos = [1, 2].map((i) => ({ id: 'q' + i, nombre: 'foto' + i + '.png', img: true, data: 'data:image/png;base64,' + png }));
    const r = indexedDB.open('bensol-sin-red');
    r.onsuccess = () => { const tx = r.result.transaction('partes', 'readwrite'); tx.objectStore('partes').put({ id, userId: user, t: Date.now(), draft: { id: 'x', idCliente: id, obraId: obra, fecha: '2026-12-01', desc: 'Cola antigua', horas: {}, incluidos: [], mats: [], nivel: 'Sin incidencias', adjuntos }, enviar: false, estado: 'pendiente', error: null }); tx.oncomplete = () => res(); };
  }), { png: PNG.toString('base64'), obra: OBRA.id, user: await p3.evaluate(() => JSON.parse(sessionStorage.getItem('ch_user') || 'null')).then((u) => (u && u.id) || u) });
  await p3.close();
  const p4 = await abrirPagina(ctx);
  await esperar(() => sim.db.parte_adjuntos.length >= 2, 15000);
  await p4.waitForTimeout(2000);
  ok(nombres(sim) === esperados(2, 'png') && sim.db.partes.length === 2, 'cola antigua (fotos sin uid): sube entera (' + sim.db.parte_adjuntos.length + ' de 2)');
  await ctx.close();
}

// 7) Una foto que el servidor rechaza no se pierde ni frena a las demás.
{
  const sim = crearSim(); sim.db.obras.push({ ...OBRA });
  const { ctx, page } = await abrir(sim);
  let n = 0, rechazar = true;
  sim.fallos.push((r) => { if (!rechazar || !esFila(r) || JSON.parse(r.cuerpo).nombre !== 'foto1.png') return null; n++; return { status: 400, body: JSON.stringify({ code: '23514', message: 'foto no admitida' }) }; });
  await parteConFotos(page, pequenas(3));
  await accion(page, 'guardarEnviar', { enviar: '' });
  const rojo = await esperar(async () => /No se pudo enviar \(1\)/.test(await page.locator('#cartel-cola').innerText().catch(() => '')), 20000);
  ok(rojo && sim.db.parte_adjuntos.length === 2, 'foto rechazada: suben las otras 2 y queda en rojo en el móvil (' + sim.db.parte_adjuntos.length + ')');
  rechazar = false;
  await accion(page, 'colaReintentar');
  await esperar(() => sim.db.parte_adjuntos.length >= 3, 10000);
  ok(nombres(sim) === esperados(3, 'png'), 'foto rechazada: con «Reintentar» sube');
  await ctx.close();
}

// 8) Corregir un parte ya enviado: 5 fotos nuevas y 1 antigua fuera. Entero, y cerrando la app con 2 de 5 subidas.
for (const cerrar of [false, true]) {
  const caso = cerrar ? 'corregir y cerrar con 2 de 5' : 'corregir';
  const sim = crearSim(); sim.db.obras.push({ ...OBRA });
  INICIO = '.nav';   // la portada de Administración no lleva botón de fichar
  sim.db.empleados[0].rol = 'admin';   // un parte enviado solo lo corrige Administración
  const parte = { id: '00000000-0000-4000-a000-000000000001', fecha: new Date().toISOString().slice(0, 10), creado_en: new Date().toISOString(), obra_id: OBRA.id, autor_id: EMP.id, descripcion: 'Texto antiguo', nivel_incidencia: 'Sin incidencias', estado: 'enviado' };
  sim.db.partes.push(parte);
  for (const i of [1, 2]) sim.db.parte_adjuntos.push({ id: 'vieja' + i, parte_id: parte.id, ruta: parte.id + '/vieja' + i + '.png', nombre: 'vieja' + i + '.png', tipo: 'image/png', bytes: 100, es_imagen: true, creado_en: new Date().toISOString() });
  const { ctx, page } = await abrir(sim);
  let n = 0, cortado = false;
  sim.fallos.push((r) => (cerrar && !cortado && esSubida(r) && ++n === 3 ? (cortado = true, { colgar: true }) : null));
  await accion(page, 'editarParte', { id: parte.id });
  await page.waitForSelector('#parte-desc', { timeout: 10000 });
  await page.fill('#parte-desc', 'Texto corregido');
  const [fc] = await Promise.all([page.waitForEvent('filechooser'), accion(page, 'pedirArchivo', { galeria: '1' })]);
  await fc.setFiles(pequenas(5));
  await esperar(async () => await page.locator('[data-a="quitarAdj"]').count() === 5, 10000);
  await accion(page, 'quitarAdjExist', { id: 'vieja1' });
  await accion(page, 'guardarEdicionParte');
  let fin = page;
  if (cerrar) {
    await esperar(() => cortado, 15000); await page.waitForTimeout(300);
    ok(cortado && sim.db.parte_adjuntos.filter((a) => a.nombre.startsWith('foto')).length === 2, caso + ': al cerrar hay 2 de 5');
    await matar(page); fin = await abrirPagina(ctx);
  }
  const nuevas = () => sim.db.parte_adjuntos.filter((a) => a.nombre.startsWith('foto'));
  await esperar(() => nuevas().length >= 5, 20000);
  await fin.waitForTimeout(4000);
  ok(nuevas().map((a) => a.nombre).sort().join() === esperados(5, 'png') && sim.db.storage.length === 5, caso + ': llegan las 5 nuevas, ninguna repetida (' + nuevas().length + ' filas, ' + sim.db.storage.length + ' archivos)');
  ok(parte.descripcion === 'Texto corregido', caso + ': la corrección del texto está guardada');
  const viejas = sim.db.parte_adjuntos.filter((a) => a.nombre.startsWith('vieja')).map((a) => a.nombre).join();
  if (cerrar) console.log('  [dato] fotos antiguas en el servidor tras el cierre: ' + viejas + ' (se quitó vieja1)');
  else ok(viejas === 'vieja2.png', caso + ': la foto quitada se borra y la otra sigue (' + viejas + ')');
  ok(!(await fin.locator('#cartel-cola').count()), caso + ': cola vacía');
  await ctx.close();
}

INICIO = '[data-a="pedirFichaje"], .adj.row';

// 9) Se va la red a mitad de 15 fotos con la app abierta y vuelve sin recargar.
for (const [caso, ms] of [['corte de red largo', 6000], ['corte de red de un instante', 300]]) {
  const sim = crearSim(); sim.db.obras.push({ ...OBRA });
  const { ctx, page } = await abrir(sim);
  let sinRed = false, n = 0;
  sim.retardo['POST /storage/v1/object'] = 100;
  // setOffline no corta lo que atiende el simulador: se corta aquí.
  sim.fallos.push((r) => { if (esSubida(r) && ++n === 7) { sinRed = true; ctx.setOffline(true); } return sinRed ? { abortar: true } : null; });
  await parteConFotos(page, pequenas(15));
  await accion(page, 'guardarEnviar', { enviar: '' });
  await esperar(() => sinRed, 20000);
  await page.waitForTimeout(ms);
  const antes = sim.db.parte_adjuntos.length;
  const cartel = await page.locator('#cartel-cola').innerText().catch(() => '');
  ok(/1 parte pendiente de enviar/.test(cartel) && antes < 15, caso + ': sin red, ' + antes + ' de 15 y aviso «' + cartel + '»');
  sinRed = false; await ctx.setOffline(false);
  await esperar(() => sim.db.parte_adjuntos.length >= 15, 30000);
  const vacia = await esperar(async () => !(await page.locator('#cartel-cola').count()), 10000);
  await page.waitForTimeout(3000);
  ok(nombres(sim) === esperados(15, 'png') && sim.db.storage.length === 15 && sim.db.partes.length === 1, caso + ': vuelve la red y llegan las 15, ninguna repetida (' + sim.db.parte_adjuntos.length + ' filas, ' + sim.db.storage.length + ' archivos)');
  ok(vacia, caso + ': el aviso «Pendiente de enviar» desaparece');
  await ctx.close();
}

// 10) Actualización desde la v84 (service worker activo) con un parte de 3 fotos a medias.
{
  const vieja = fs.mkdtempSync(path.join(os.tmpdir(), 'app-v84-'));
  let hay = true;
  try { execSync('git archive 8adf2f4 | tar x -C "' + vieja + '"', { cwd: RAIZ, shell: '/bin/bash', stdio: 'ignore' }); hay = fs.existsSync(path.join(vieja, 'sw.js')); } catch (e) { hay = false; }
  if (!hay) console.log('SALTADA actualización desde v84: el commit 8adf2f4 no está en esta copia del repo');
  // Con el mensaje que manda el botón «Actualizar» y cerrando la app con la versión nueva en espera.
  for (const modo of hay ? ['activar', 'cerrar'] : []) {
    app.cambiarRaiz(vieja);
    const sim = crearSim(); sim.db.obras.push({ ...OBRA });
    const { ctx, page } = await abrir(sim, 0, 'allow');
    const caches = (p) => p.evaluate(async () => (await window.caches.keys()).join());
    await page.waitForFunction(() => navigator.serviceWorker.controller, null, { timeout: 30000 });
    ok(await caches(page) === 'bensol-v84', 'actualizar (' + modo + '): se parte de la v84 instalada');
    await parteConFotos(page, pequenas(3));
    await page.fill('#parte-desc', 'A medias en la v84');
    await page.waitForTimeout(1500);
    const antiguo = await page.evaluate(() => JSON.parse(localStorage.getItem('bensol.parte.borrador')).draft.adjuntos.every((a) => a.data && !a.uid));
    app.cambiarRaiz(RAIZ);
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));   // volver a la app: busca versión nueva
    const espera = await esperar(() => page.evaluate(async () => !!(await navigator.serviceWorker.getRegistration()).waiting), 30000);
    ok(antiguo && espera && !(await page.locator('#actualizar').count()) && await page.locator('.adj.row').count() === 3, 'actualizar (' + modo + '): la nueva espera y el cartel no corta el parte');
    let p2 = page;
    if (modo === 'activar') {
      await Promise.all([page.waitForEvent('load', { timeout: 20000 }), page.evaluate(async () => { (await navigator.serviceWorker.getRegistration()).waiting.postMessage({ tipo: 'activar' }); })]);
    } else { await matar(page); p2 = await abrirPagina(ctx); }
    await esperar(async () => await p2.locator('.adj.row').count() === 3, 15000);
    await p2.waitForTimeout(3000);
    const c = await caches(p2);
    const estado = await p2.evaluate(() => { const b = JSON.parse(localStorage.getItem('bensol.parte.borrador') || '{}'); return { texto: (document.querySelector('#parte-desc') || {}).value, nuevo: ((b.draft || {}).adjuntos || []).filter((a) => a.uid && !a.data).length }; });
    const num = await p2.locator('.adj.row').count();
    ok(!/v84/.test(c) && /bensol-v/.test(c), 'actualizar (' + modo + '): queda la versión nueva (' + c + ')');
    ok(num === 3 && estado.texto === 'A medias en la v84' && estado.nuevo === 3, 'actualizar (' + modo + '): siguen el texto y las 3 fotos, ya en el formato nuevo (' + num + ' / ' + estado.nuevo + ')');
    await accion(p2, 'guardarEnviar', { enviar: '' });
    await esperar(() => sim.db.parte_adjuntos.length >= 3, 15000);
    ok(nombres(sim) === esperados(3, 'png'), 'actualizar (' + modo + '): el parte se envía con las 3 fotos');
    await ctx.close();
  }
  app.cambiarRaiz(RAIZ); fs.rmSync(vieja, { recursive: true, force: true });
}

await nav.close(); app.cerrar();
console.log(fallos ? '\n' + fallos + ' FALLOS' : '\nTodo OK');
process.exit(fallos ? 1 : 0);
