// Prueba de navegador de la obra por medición (etapa237): página del jefe de obra y módulo de Administración.
// Supabase simulado y datos inventados. Uso: node tests/medicion.test.mjs   (CAPTURAS=carpeta guarda imágenes)
import { chromium } from 'playwright';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { servirApp, crearSim, sesionFalsa, EMP } from './sim-supabase.mjs';

const RAIZ = path.resolve(process.argv[2] || path.join(path.dirname(fileURLToPath(import.meta.url)), '..'));
const CAPTURAS = process.env.CAPTURAS;
const app = await servirApp(RAIZ);
const nav = await chromium.launch();
let fallos = 0;
const ok = (cond, msg) => { console.log((cond ? 'OK   ' : 'FALLO') + ' ' + msg); if (!cond) fallos++; };

const HOY = '2026-03-10', OB = '00000000-0000-4000-8000-0000000000aa';
const JEFE = { ...EMP, id: 'jefe-1', nombre: 'Jefe de prueba', rol: 'jefe_obra', marca: 'TUCUMAN', email: 'jefe-obra@ejemplo.test', user_id: 'u-jefe' };
const ADMIN = { ...EMP, rol: 'admin', marca: 'BENSOL' };
const par = (i, cap, codigo, resumen, unidad, medicion, ejecutado) => ({ id: 'par-' + i, obra_id: OB, capitulo_codigo: cap, capitulo: cap === '01' ? 'Estructura' : 'Cubierta', codigo, resumen, unidad, medicion, orden: i, activa: true, ejecutado });
function sim(quien) {
  const s = crearSim(); s.emp = quien; s.guardados = [];
  const parte = { id: 'parte-ayer', obra_id: OB, fecha: '2026-03-09', autor_id: JEFE.id, personal: 7, incidencias: 'Lluvia por la tarde.', actualizado_en: '2026-03-09T20:00:00+00:00', med_parte_lineas: [{ partida_id: 'par-1', cantidad: 8 }], med_parte_fotos: [], med_parte_ediciones: [{ id: 1, en: '2026-03-09', motivo: '' }] };
  Object.assign(s.db, {
    empleados: quien === ADMIN ? [ADMIN, JEFE] : [JEFE],
    usuario_marcas: quien === ADMIN ? [{ user_id: ADMIN.user_id, marca: 'BENSOL', rol: 'admin' }, { user_id: ADMIN.user_id, marca: 'TUCUMAN', rol: 'admin' }] : [],
    med_obras: [{ id: OB, nombre: 'Obra de prueba', ubicacion: 'Lugar de prueba', moneda: 'USD', zona: 'America/Argentina/Tucuman', inicio: '2026-03-02', dias_laborables: [1, 2, 3, 4, 5], dias_libres: [], activa: true }],
    v_med_hoy: [{ obra_id: OB, hoy: HOY }],
    v_med_avance: [par(1, '01', '01.01', 'Montaje de estructura metálica', 'kg', 1200, 8), par(2, '01', '01.02', 'Hormigón de bases', 'm3', 10, 0), par(3, '02', '02.01', 'Chapa de cubierta', 'm2', 350, 360)],
    med_partida_precios: [1, 2, 3].map((i) => ({ partida_id: 'par-' + i, precio: i * 10, 'med_partidas.obra_id': OB })),
    med_obra_jefes: [{ obra_id: OB, empleado_id: JEFE.id }],
    med_importaciones: [{ id: 1, obra_id: OB, en: '2026-03-02T12:00:00Z', autor: 'Administración', moneda: 'USD', resumen: { partidas: 3, total: 22700 } }],
    med_partes: [parte], v_med_dias_sin_parte: [{ obra_id: OB, fecha: '2026-03-06' }],
  });
  s.fallos.push((r) => {
    if (r.ruta === '/rest/v1/rpc/med_guardar_parte') {
      const p = JSON.parse(r.cuerpo).p; s.guardados.push(p);
      if (!s.db.med_partes.some((x) => x.id === p.id)) s.db.med_partes.unshift({ id: p.id, obra_id: OB, fecha: p.fecha, autor_id: JEFE.id, med_parte_fotos: [], med_parte_ediciones: [] });
      Object.assign(s.db.med_partes.find((x) => x.id === p.id), { personal: p.personal, incidencias: p.incidencias, med_parte_lineas: p.lineas, actualizado_en: 'v' + s.guardados.length });
      for (const l of p.lineas) s.db.v_med_avance.find((x) => x.id === l.partida_id).ejecutado = s.db.med_partes.flatMap((x) => x.med_parte_lineas).filter((x) => x.partida_id === l.partida_id).reduce((t, x) => t + x.cantidad, 0);
      return { status: 200, body: JSON.stringify({ id: p.id, version: 'v' + s.guardados.length, exceso: p.lineas.filter((l) => l.cantidad > 10 && l.partida_id === 'par-2').map(() => ({ codigo: '01.02', unidad: 'm3', medicion: 10, ejecutado: 12.5 })) }) };
    }
    if (r.ruta === '/rest/v1/rpc/med_importar') { const c = JSON.parse(r.cuerpo); (s.importes ||= []).push(c); return { status: 200, body: JSON.stringify({ partidas: c.p_filas.length, total: 1000, nuevas: 1, cambian: 0, se_quitan: 2, se_quitan_con_avance: 1, aplicado: c.p_aplicar }) }; }
    return null;
  });
  return s;
}
const BC3 = Buffer.from('~V|P|FIEBDC-3/2016|x||ANSI|\r\n~C|P##||Obra|0||0|\r\n~C|01#||Cap|0||0|\r\n~C|01.01|m3|Partida|100||0|\r\n~D|P##|01#\\1\\1\\|\r\n~D|01#|01.01\\1\\10\\|\r\n');
async function abrir(s, ruta, ancho, quien) {
  const ctx = await nav.newContext({ serviceWorkers: 'block', viewport: { width: ancho, height: ancho < 900 ? 844 : 900 }, deviceScaleFactor: 2, colorScheme: 'light' });
  await s.instalar(ctx);
  if (quien) await ctx.addInitScript((x) => { if (!sessionStorage.getItem('puesta')) { localStorage.setItem('bensol_auth', JSON.stringify(x)); sessionStorage.setItem('puesta', '1'); } }, sesionFalsa(quien));
  const page = await ctx.newPage(); const errores = [];
  page.on('pageerror', (e) => errores.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errores.push(m.text()));
  await page.goto(app.url + ruta);
  return { ctx, page, errores };
}
const foto = (page, n) => CAPTURAS && page.screenshot({ path: path.join(CAPTURAS, n + '.png'), fullPage: true });
const desborde = (page) => page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1);

// 1 · Jefe de obra en el móvil
{
  const s = sim(JEFE), { ctx, page, errores } = await abrir(s, 'medicion.html', 390, JEFE);
  await page.waitForSelector('[data-l="par-1"]');
  const t = await page.innerText('#m');
  ok(/10 de marzo/.test(t), 'El día es el de la obra (servidor), no el del móvil');
  ok(!s.log.some((l) => /\/rest\/v1\/(?!med_|v_med_|empleados)/.test(l)), 'No consulta ninguna tabla de BENSOL');
  ok(!(await desborde(page)), 'Sin desborde a 390 px');
  await page.fill('[data-l="par-2"]', '12,5');
  ok(/Pasa de lo previsto en 2,5 m3/.test(await page.innerText('[data-p="par-2"]')), 'Avisa al pasarse de la medición');
  await page.click('[data-a=guardar]');
  ok(/cuántas personas/.test(await page.innerText('.m-aviso')) && !s.guardados.length, 'Sin personal no se envía');
  await page.fill('[data-c=personal]', '6'); await page.fill('[data-c=incidencias]', 'Falta de grúa por la mañana.');
  await foto(page, 'jefe-obra-parte');
  await page.reload(); await page.waitForSelector('[data-l="par-2"]');
  ok(await page.inputValue('[data-l="par-2"]') === '12,5', 'Lo escrito sigue ahí al cerrar y abrir');
  await page.click('[data-a=guardar]'); await page.waitForSelector('text=Parte guardado');
  ok(s.guardados.length === 1 && s.guardados[0].lineas.length === 1 && s.guardados[0].lineas[0].cantidad === 12.5 && s.guardados[0].fecha === HOY, 'Se guarda la cantidad del día aunque pase de la medición');
  ok(/Pasa de la medición prevista: 01\.02/.test(await page.innerText('.m-aviso')), 'Y lo dice al guardar');
  ok(/12,5 de 10/.test(await page.innerText('[data-p="par-2"]')), 'El acumulado no cuenta dos veces lo ya guardado');
  await page.fill('[data-l="par-2"]', '9'); await page.click('[data-a=guardar]'); await page.waitForFunction(() => /^Parte guardado\.$/.test(document.querySelector('.m-aviso')?.innerText || ''));
  ok(s.guardados[1].id === s.guardados[0].id && s.guardados[1].version === 'v1', 'El mismo día se corrige el mismo parte, con su versión');
  // Foto
  const img = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
  await page.setInputFiles('#m-foto', { name: 'f.png', mimeType: 'image/png', buffer: img });
  await page.waitForSelector('text=Foto añadida');
  ok(s.db.storage.length === 1 && s.db.storage[0].startsWith(`${OB}/${s.guardados[0].id}/`), 'La foto va a la carpeta de su parte');
  // Sin red
  const corte = (r) => (r.ruta.includes('med_guardar_parte') ? { abortar: true } : null); s.fallos.unshift(corte);
  await page.fill('[data-l="par-1"]', '3'); await page.click('[data-a=guardar]'); await page.waitForSelector('text=Sin conexión');
  s.fallos.splice(s.fallos.indexOf(corte), 1);
  await page.evaluate(() => dispatchEvent(new Event('online'))); await page.waitForSelector('text=Parte guardado');
  ok(s.guardados.length === 3 && s.guardados[2].lineas.some((l) => l.partida_id === 'par-1' && l.cantidad === 3), 'Sin red queda en el móvil y se envía al volver');
  // Borrador de un día ya cerrado
  await page.fill('[data-l="par-1"]', '5'); s.db.v_med_hoy[0].hoy = '2026-03-11';
  await page.reload(); await page.waitForSelector('[data-l="par-1"]');
  ok(/no se llegó a enviar/.test(await page.innerText('.m-aviso')) && /01\.01: 5 kg/.test(await page.innerText('.m-aviso')), 'Un parte no enviado de ayer no se pierde en silencio');
  ok(await page.inputValue('[data-l="par-1"]') === '', 'El día nuevo empieza en blanco');
  // Lo mismo que Administración: avance valorado y presupuesto
  const plano = async () => (await page.innerText('#m')).replace(/\u00a0/g, ' ');
  await page.click('[data-t=avance]'); const av = await plano();
  ok(/22\.700,00 USD/.test(av) && /102,9 %/.test(av) && /Precio 30,00 USD/.test(av) && /viernes, 6 de marzo/.test(av), 'Ve el avance valorado, los precios y los días sin parte');
  ok(!(await desborde(page)), 'Avance sin desborde a 390 px'); await foto(page, 'jefe-obra-avance');
  await page.click('[data-t=presupuesto]'); ok(/Administración · 3 partidas · 22\.700,00 USD/.test(await plano()), 'Ve quién cargó el presupuesto');
  await page.setInputFiles('#m-archivo', { name: 'prueba.bc3', mimeType: 'text/plain', buffer: BC3 });
  await page.waitForSelector('[data-a=guardarPresupuesto]');
  ok(s.importes.length === 1 && !s.importes[0].p_aplicar && s.importes[0].p_filas[0].medicion === 10 && /1 con avance/.test(await plano()), 'Carga el presupuesto: primero enseña qué cambia');
  ok(!(await desborde(page)), 'Presupuesto sin desborde a 390 px'); await foto(page, 'jefe-obra-presupuesto');
  await page.click('[data-a=guardarPresupuesto]'); await page.waitForSelector('text=Presupuesto cargado');
  ok(s.importes[1].p_aplicar === true && s.importes[1].p_obra === OB, 'Y se guarda al confirmar');
  await page.click('[data-t=antes]');
  ok(/80,00 USD/.test(await plano()) && /Días laborables sin parte \(1\)/.test(await plano()), 'Partes valorados y días sin parte');
  await foto(page, 'jefe-obra-partes');
  ok(/9 de marzo/.test(await page.innerText('#m')) && !(await page.$('.m-pag input')), 'Los días anteriores solo se leen');
  const malos = errores.filter((e) => !/ERR_FAILED|Failed to load resource/.test(e));
  ok(!malos.length, 'Sin errores de consola' + (malos.length ? ': ' + malos.join(' | ') : ''));
  await ctx.close();
}
// 2 · Entrada de siempre (nombre y PIN) y redirecciones
{
  const s = sim(JEFE), { ctx, page } = await abrir(s, 'medicion.html', 390);
  await page.waitForSelector('text=No salgo en la lista', { timeout: 15000 });
  ok(!new URL(page.url()).pathname.includes('medicion'), 'Sin sesión, va a la entrada de siempre');
  const cuerpos = [];
  s.rpc.lista_login = [{ id: EMP.id, nombre: 'Encargado Uno', rol: 'jefe' }];
  s.rpc.entrada_por_nombre = [{ id: JEFE.id, nombre: JEFE.nombre, marca: 'TUCUMAN' }];
  s.fallos.unshift((r) => { if (!r.ruta.endsWith('/entrar') || r.metodo !== 'POST') return null; cuerpos.push(JSON.parse(r.cuerpo)); return cuerpos.length === 1 ? { status: 401, body: '{"error":"PIN incorrecto."}' } : { status: 200, body: JSON.stringify({ ...sesionFalsa(JEFE), access_token: sesionFalsa(JEFE).access_token.replace(/firma$/, 'ZmlybWE') }) }; });
  const pin = async () => { for (const k of '1234') await page.click(`[data-k="${k}"]`); };
  await page.click('text=No salgo en la lista'); await page.fill('#login-nombre', 'jefe de prueba'); await page.click('[data-a=otroUsuarioSeguir]');
  await page.waitForSelector('.pin-pad'); await pin();
  await page.waitForFunction(() => !document.querySelector('.pin-dots i.on'), null, { timeout: 5000 }); await page.waitForTimeout(600);
  ok(!page.url().includes('medicion'), 'Con el PIN mal no entra');
  await pin(); await page.waitForURL('**/medicion.html', { timeout: 15000 }); await page.waitForSelector('[data-l="par-1"]');
  ok(cuerpos[1].marca === 'TUCUMAN' && cuerpos[1].empleado_id === JEFE.id, 'Entra con nombre y PIN y cae en su pantalla');
  await page.click('[data-a=salir]'); await page.waitForSelector('[data-a=elegirJefe]', { timeout: 15000 });
  await foto(page, 'entrada');
  await page.click('[data-a=elegirJefe]'); await page.waitForSelector('.pin-pad');
  ok(true, 'La segunda vez su nombre ya sale en ese móvil');
  await ctx.close();
  const b = await abrir(sim(JEFE), 'index.html', 390, JEFE);
  await b.page.waitForURL('**/medicion.html', { timeout: 15000 }).then(() => ok(true, 'Si abre la app de BENSOL, va a su página'), () => ok(false, 'Si abre la app de BENSOL, va a su página'));
  await b.ctx.close();
  const c = await abrir(sim(ADMIN), 'medicion.html', 390, ADMIN);
  await c.page.waitForURL((u) => !u.pathname.includes('medicion'), { timeout: 15000 }).then(() => ok(true, 'Quien no es jefe de obra vuelve a la app'), () => ok(false, 'Quien no es jefe de obra vuelve a la app'));
  await c.ctx.close();
}
// 3 · Administración
for (const ancho of [1440, 390]) {
  const s = sim(ADMIN), { ctx, page, errores } = await abrir(s, 'admin/#/medicion/avance', ancho, ADMIN);
  await page.waitForSelector('.med-tabla', { timeout: 15000 });
  const t = (await page.innerText('.principal')).replace(/\u00a0/g, ' ');
  ok(/22\.?\s?700,00 USD|22\.700,00 USD/.test(t) && /10\.880,00 USD/.test(t), `${ancho}: presupuesto y ejecutado valorados en su moneda`);
  ok(/102,9 %/.test(t) && /06\/03\/2026/.test(t), `${ancho}: partida pasada y día sin parte`);
  ok(!(await desborde(page)), `${ancho}: sin desborde`);
  ok(/Obra de prueba/.test(await page.evaluate(() => document.querySelector('.lateral').textContent)), `${ancho}: sale en el menú con su nombre`);
  await foto(page, `administracion-avance-${ancho}`);
  await page.goto(app.url + 'admin/#/medicion/partes'); await page.waitForSelector('.med-parte');
  await foto(page, `administracion-partes-${ancho}`);
  await page.click('.med-parte >> text=Corregir'); await page.fill('.med-form input[type=number]', '8'); await page.click('text=Guardar parte');
  ok(!s.guardados.length, `${ancho}: sin motivo no se corrige`);
  await page.fill('.med-form .campo:last-of-type input', 'Error al contar'); await page.click('text=Guardar parte'); await page.waitForSelector('text=Parte del 09/03/2026 guardado');
  ok(s.guardados[0].motivo === 'Error al contar' && s.guardados[0].personal === 8, `${ancho}: corrige con motivo`);
  if (ancho > 900) {
    await page.goto(app.url + 'admin/#/medicion/presupuesto'); await page.waitForSelector('input[type=file]');
    await page.setInputFiles('input[type=file]', { name: 'prueba.bc3', mimeType: 'text/plain', buffer: BC3 });
    await page.waitForSelector('text=Guardar presupuesto');
    ok(s.importes.length === 1 && !s.importes[0].p_aplicar && s.importes[0].p_filas[0].medicion === 10, 'El presupuesto se enseña antes de guardar');
    await page.click('text=Guardar presupuesto'); await page.waitForSelector('text=Presupuesto cargado');
    ok(s.importes[1].p_aplicar === true, 'Y se guarda al confirmar');
    await page.goto(app.url + 'admin/#/medicion/jefes'); await page.waitForSelector('text=Nuevo jefe de obra');
    ok(/No salgo en la lista/.test(await page.innerText('.principal')) && await page.getAttribute('.med-form input[inputmode=numeric]', 'type') === 'password', 'Alta de jefe de obra, con el PIN oculto');
    await page.click('text=Quitar de la obra'); await page.waitForSelector('text=Sin obra asignada');
    ok(!s.db.med_obra_jefes.length, 'Se le puede quitar la obra');
    await page.click('text=Asignar la obra'); await page.waitForSelector('text=Quitar de la obra');
    ok(s.db.med_obra_jefes.length === 1, 'Y volver a asignársela'); await foto(page, 'administracion-jefes');
  }
  ok(!errores.length, `${ancho}: sin errores de consola` + (errores.length ? ': ' + errores.join(' | ') : ''));
  await ctx.close();
}
// Obras de la app, con sesión de Administración
{
  const s = sim(ADMIN), { ctx, page } = await abrir(s, 'index.html', 390, ADMIN);
  await page.waitForSelector('[data-a=ir][data-v=obras]', { timeout: 15000 }); await page.click('[data-a=ir][data-v=obras]');
  const a = await page.waitForSelector('a[href="admin/#/medicion/avance"]', { timeout: 10000 }).catch(() => null);
  ok(a && /Obra de prueba/.test(await a.innerText()) && /Obras aparte de BENSOL/.test(await page.innerText('#app')), 'En Obras de la app sale aparte de las de BENSOL');
  await foto(page, 'administracion-obras-app');
  await ctx.close();
}
// 4 · Sin el espacio, no existe el módulo
{
  const s = sim(ADMIN); s.db.usuario_marcas = s.db.usuario_marcas.slice(0, 1); s.db.empleados = [ADMIN];
  const { ctx, page } = await abrir(s, 'admin/#/medicion/avance', 1440, ADMIN);
  await page.waitForSelector('.sin-acceso, .med-tabla', { timeout: 15000 });
  ok(!(await page.$('.med-tabla')) && !/Obra de prueba|Obra por medición/.test(await page.innerText('.lateral')), 'Sin acceso al espacio no sale en el menú ni se abre');
  await ctx.close();
}
await nav.close(); app.cerrar();
console.log(fallos ? `\n${fallos} fallos` : '\nTodo bien');
process.exit(fallos ? 1 : 0);
