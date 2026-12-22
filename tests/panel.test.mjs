// Prueba de navegador del panel (/admin, el build publicado) con Supabase simulado y datos inventados.
// A 1440 y 390 px: Panel, Bandeja, ficha de obra, Proyectos, Emitidas y Previsión sin errores de consola, sin desborde
// horizontal y con contraste suficiente; los textos de estado; guardar el aviso de la obra; y que un 500 se ve.
// Uso: node tests/panel.test.mjs [raíz de la app]   (CAPTURAS=carpeta guarda una imagen de cada pantalla)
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

const O = 'obra-1', M = { marca: 'BENSOL' };
const ADMIN = { ...EMP, ...M, rol: 'admin' };
const URL_REF = 'https://ejemplo.test/documento/1';
const partida = (n, x) => ({ id: 'par-' + n, obra_id: O, capitulo_id: 'cap-1', codigo: '01.0' + n, resumen: 'Partida de prueba ' + n, unidad: 'm2', medicion: 10, orden: n, clase: 'contrato', aprobado: false, aprobado_ref: null, sustituye_id: null, certificado_estado: null, ...x });
function simPanel() {
  const sim = crearSim();
  sim.emp = ADMIN;
  Object.assign(sim.db, {
    empleados: [ADMIN],
    obras: [{ id: O, numero: 901, nombre: 'Obra de prueba', cliente: 'Cliente inventado', poblacion: 'Palma', estado: 'en_curso', ...M }],
    v_obra_margen: [{ obra_id: O, numero: 901, codigo: 'OB-901', nombre: 'Obra de prueba', cliente: 'Cliente inventado', estado: 'en_curso', venta_presupuestada: 1500, certificado: 500, pendiente_certificar: 1000, ingreso_devengado: 500, gastado: 300, margen_devengado: 200, margen_devengado_pct: 40, pendiente_aprobar: 700, partidas_sin_importe: 1, ...M }],
    obra_capitulos: [{ id: 'cap-1', obra_id: O, nombre: 'Capítulo de prueba', orden: 1 }],
    obra_partidas: [partida(1), partida(2, { clase: 'contradictorio', certificado_estado: 'pagada', aprobado_ref: `Correo del cliente ${URL_REF}.` }),
      partida(3, { clase: 'contradictorio', certificado_estado: 'descartada', medicion: null }), partida(4, { clase: 'adicional', aprobado: true, certificado_estado: 'certificada' })],
    obra_partidas_precios: [[1, 100], [2, 70], [3, null], [4, 50]].map(([n, precio]) => ({ id: 'par-' + n, obra_id: O, precio, coste_objetivo: null })),
    obra_condiciones_factura: [{ obra_id: O, anticipo_importe: 0, anticipo_pct: 0, retencion_pct: 5, tipo_iva: 10, regimen_iva: 'ordinario', aviso: 'No facturar sin avisar a la dirección facultativa.', ...M }],
    v_inicio_bandeja: [{ tipo: 'facturas', titulo: 'Facturas por revisar', n: 2, desde: '2026-01-10', ruta: '#/facturas' }],
    v_inicio_caja: [{ tipo: 'empresa', saldo: 1000, saldo_fecha: '2026-01-10', ...M }],
    v_prevision_tesoreria: [30, 60, 90].map((dias) => ({ dias, saldo_hoy: 1000, entradas: 10, salidas: 20, saldo_previsto: 990, saldo_firme: 880, sin_fecha_cobrar: 77, sin_fecha_pagar: 0, se_compensa: 55, ...M })),
    v_previsiones_duplicadas: [{ prevision_id: 'pre-1', concepto: 'Certificación de prueba', importe: 121, tipo: 'emitida', factura_id: 'fac-1', factura: 'X-001', factura_fecha: '2026-01-01', segura: true, ...M }],
    teso_previsiones: [{ id: 'pre-1', concepto: 'Certificación de prueba', importe: 121, fecha: '2026-01-10', repetir: 'no', obra_id: O, cert_numero: 1, importe_confirmado: true, fecha_confirmada: false, estado: 'estimado', ...M }],
    teso_terceros: [{ id: 'ter-1', nombre: 'Tercero de prueba', ...M }],
    auditoria: [{ id: 1, tabla: 'teso_previsiones', registro_id: 'pre-1', accion: 'U', cambios: { importe: [100, 121] }, usuario: ADMIN.user_id, en: '2026-01-05T10:00:00Z', ...M }],
    v_saldos_terceros: [{ id: 'sal-1', tercero_id: 'ter-1', importe: 77, tercero: 'Tercero de prueba', concepto: 'Acuerdo', sentido: 'cobrar', pendiente: 77, vencimiento: null, situacion: 'abierto', se_compensa: false, fecha: '2026-01-01', ...M }],
    teso_saldos_terceros: [{ id: 'sal-1', se_compensa: false, ...M }],
    v_emitida_cobro: [1, 2].map((n) => ({ factura_id: 'fac-' + n, numero: 'X-00' + n, fecha: '2026-01-0' + n, cliente_nombre: 'Cliente inventado', total: 121, cobrado: n === 1 ? 121 : 0, pendiente: n === 1 ? 0 : 121, vencimiento: '2026-02-01', obra_id: null, ...M })),
    facturas_emitidas: [1, 2].map((n) => ({ id: 'fac-' + n, estado: 'emitida', base: 100, cuota_iva: 21, tipo_iva: 21, ...M })),
    proyecto_facturas: [{ factura_id: 'fac-1', proyecto: { id: 'pro-1', nombre: 'Proyecto de ejemplo' }, ...M }],
    proyectos_cliente: [{ id: 'pro-1', nota: `Encargo: ${URL_REF}`, ...M }],
    v_proyecto_margen: [['pro-1', 'Proyecto de ejemplo', 2026], ['pro-2', 'Proyecto con un nombre bastante largo para ver que parte', 2025]].map(([proyecto_id, proyecto, anio], i) => ({ proyecto_id, proyecto, anio, cliente_id: 'cli-1', cliente: 'Cliente inventado', facturas: 'X-001 + X-002', ingreso: 100000, coste: 60000 * i, margen: 100000 - 60000 * i, margen_pct: 100 - 60 * i, cobrado_con_iva: 121000, ...M })),
    v_proyecto_reparto: ['exigible', 'previsto', 'en_espera', 'pagado'].map((estado, i) => ({ id: 'rep-' + i, proyecto_id: 'pro-1', factura_id: 'fac-1', factura: 'X-001', hito: 'Entrega', tercero_id: 't-' + (i % 2), colaborador: 'Colaborador ' + (i % 2 ? 'B' : 'A'), importe: 1000 * (i + 1), estado, nota: i ? null : `Según ${URL_REF}`, ...M })),
    v_saldo_socio_pendiente: [{ saldo_documentado: 100, pendiente_justificar: 30, saldo_con_pendiente: 130, ...M }],
    socio_pendiente_justificar: [{ id: 'soc-1', concepto: 'Compra de prueba', importe: 30, nota: 'Falta el tique', estado: 'pendiente', fecha: '2026-01-02', ...M }, { id: 'soc-2', concepto: 'Ya justificada', importe: 9, estado: 'justificado', ...M }],
  });
  sim.rpc.obra_venta = [{ obra_id: O, venta_contrato: 1000, adicionales: 500, contradictorios: 0, venta_vigente: 1500, pendiente_aprobar: 700, partidas_sin_importe: 1 }];
  return sim;
}

async function abrir(sim, ancho, hash) {
  const ctx = await nav.newContext({ serviceWorkers: 'block', viewport: { width: ancho, height: ancho < 900 ? 844 : 900 }, deviceScaleFactor: 2, colorScheme: 'light' });
  await sim.instalar(ctx);
  await ctx.addInitScript((s) => localStorage.setItem('bensol_auth', JSON.stringify(s)), sesionFalsa(ADMIN));
  const page = await ctx.newPage();
  const errores = [];
  page.on('pageerror', (e) => errores.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errores.push(m.text()));
  await page.goto(app.url + 'admin/' + hash);
  await page.waitForSelector('.principal h1', { timeout: 15000 });
  await page.waitForFunction(() => !document.querySelector('.esqueleto'), null, { timeout: 15000 }).catch(() => {});
  await page.waitForTimeout(500);
  return { ctx, page, errores };
}
const texto = (page, sel = '.principal') => page.evaluate((s) => [...document.querySelectorAll(s)].map((x) => x.innerText).join('\n').replace(/\u00a0/g, ' '), sel);
// Lo que se sale de la pantalla (página o contenido) y textos con contraste menor de 4,5:1
const revisar = (page) => page.evaluate(() => {
  const p = document.querySelector('.principal');
  const lum = (c) => { const [r, g, b] = c.map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
  const rgba = (s) => { const m = (s.match(/[\d.]+/g) || [0, 0, 0, 0]).map(Number); return [m.slice(0, 3), m[3] ?? 1]; };
  const mezcla = (a, k, b) => a.map((v, i) => v * k + b[i] * (1 - k));
  const fondo = (el) => { const capas = []; for (let e = el; e; e = e.parentElement) { const [c, a] = rgba(getComputedStyle(e).backgroundColor); if (a) capas.push([c, a]); if (a === 1) break; } return capas.reverse().reduce((f, [c, a]) => mezcla(c, a, f), [255, 255, 255]); };
  const mal = [];
  for (const el of p.querySelectorAll('*')) {
    if (!el.offsetParent || el.closest('svg, :disabled, .barra-avance') || ![...el.childNodes].some((x) => x.nodeType === 3 && x.data.trim())) continue;
    const f = fondo(el), [c, a] = rgba(getComputedStyle(el).color);
    const [x, y] = [lum(f), lum(mezcla(c, a, f))].sort((m, n) => n - m), k = (x + 0.05) / (y + 0.05);
    if (k < 4.5) mal.push(`${el.className || el.tagName} «${el.textContent.trim().slice(0, 30)}» ${k.toFixed(1)}`);
  }
  return { sale: Math.max(document.documentElement.scrollWidth - innerWidth, p.scrollWidth - p.clientWidth), mal: [...new Set(mal)] };
});

const PANTALLAS = [
  ['panel', '#/inicio', ['Obra de prueba', 'Pendiente de cobro']],
  ['bandeja', '#/bandeja', ['Facturas por revisar']],
  ['obra-resumen', `#/obra/${O}`, ['Aviso de la obra:', 'No facturar sin avisar', 'AD/PC: falta aprobación escrita']],
  ['obra-presupuesto', `#/obra/${O}/presupuesto`, ['Partida de prueba 2', 'AD/PC sin aprobación escrita 700,00 €']],
  ['proyectos', '#/facturacion/proyectos/pro-1', ['A pagar', 'Previsto, cuando se cobre la factura', 'En espera de confirmar', 'Pagado', 'Cliente inventado', 'Reparto por colaborador y factura']],
  ['emitidas', '#/facturacion/emitidas/fac-1', ['X-001', 'Proyecto de ejemplo']],
  ['prevision', '#/tesoreria/prevision', ['Saldo documentado', 'Pendiente de justificante', 'Con lo pendiente', 'Compra de prueba', 'Falta el tique', 'Por cobrar sin fecha', 'Se compensa, no es dinero', 'Ya está facturada', 'Estimado · falta la fecha', 'Con estimados', 'cuenta todos los pagos, también los estimados', 'Añadir saldo', 'Tercero de prueba', 'sin fecha']],
];
for (const ancho of [1440, 390]) {
  for (const [nombre, hash, pide] of PANTALLAS) {
    const { ctx, page, errores } = await abrir(simPanel(), ancho, hash);
    const t = await texto(page), r = await revisar(page);
    const falta = pide.filter((x) => !t.includes(x));
    ok(!falta.length, `${nombre} ${ancho}: se ve lo esperado${falta.length ? ' · falta: ' + falta.join(' | ') : ''}`);
    ok(!errores.length, `${nombre} ${ancho}: sin errores de consola${errores.length ? ' · ' + errores.join(' | ') : ''}`);
    ok(r.sale <= 0, `${nombre} ${ancho}: sin desborde horizontal${r.sale > 0 ? ` · ${r.sale} px` : ''}`);
    ok(!r.mal.length, `${nombre} ${ancho}: contraste${r.mal.length ? ' · ' + r.mal.slice(0, 6).join(' | ') : ''}`);
    if (CAPTURAS) await page.screenshot({ path: path.join(CAPTURAS, `${nombre}-${ancho}.png`), fullPage: true });
    if (CAPTURAS && nombre === 'prevision') { await page.locator('.saldo-socio').scrollIntoViewIfNeeded(); await page.screenshot({ path: path.join(CAPTURAS, `cuenta-socio-${ancho}.png`) }); }
    if (nombre === 'proyectos') {
      ok(await page.locator(`.detalle a[href="${URL_REF}"][rel="noopener"]`).count() === 2, `proyectos ${ancho}: la nota del proyecto y la del reparto llevan su enlace`);
      ok(!t.includes('en_espera') && !t.includes('exigible'), `proyectos ${ancho}: ningún código interno`);
      await page.click('text=Proyecto con un nombre bastante largo');
      await page.waitForFunction(() => document.querySelector('.detalle').innerText.includes('no tiene reparto'));
      ok(page.url().endsWith('/pro-2'), `proyectos ${ancho}: al elegir otro proyecto cambia el detalle`);
    }
    if (nombre === 'obra-presupuesto') {
      ok(!/sin importe|pendiente de precio/i.test(t), `obra ${ancho}: la descartada no cuenta como «sin importe»`);
      const fila = async (n) => { await page.locator(`.hoja [row-id="par-${n}"] .ag-cell`).first().click(); await page.waitForFunction((k) => document.querySelector('.detalle').innerText.includes('Partida de prueba ' + k), n); return texto(page, '.detalle'); };
      const p2 = await fila(2);
      ok(/70,00 €/.test(p2) && p2.includes('Certificada y pagada') && p2.includes('Falta aprobación escrita') && !/pendiente/i.test(p2), `obra ${ancho}: partida con precio, pagada y sin aprobar, cada cosa en su sitio`);
      ok(await page.locator(`.detalle a[href="${URL_REF}"][target="_blank"][rel="noopener"]`).count() === 1, `obra ${ancho}: la referencia enlaza al documento`);
      if (CAPTURAS) await page.screenshot({ path: path.join(CAPTURAS, `obra-partida-${ancho}.png`), fullPage: true });
      ok(await page.evaluate(() => { const h = document.querySelector('.hoja-caja'), d = document.querySelector('.detalle'), x = h.getBoundingClientRect(), y = d.getBoundingClientRect(); return h.scrollHeight <= h.clientHeight + 1 || x.right <= y.left; }), `obra ${ancho}: la hoja no tapa la ficha de la partida`);
      const p3 = await fila(3);
      ok(p3.includes('Sin precio') && p3.includes('Descartada') && !p3.includes('Falta'), `obra ${ancho}: la descartada no pide aprobación`);
    }
    await ctx.close();
  }
}

// Aviso de la obra: se cambia y se quita en «Condiciones y aviso»; el resto de las condiciones no cambia
{
  const sim = simPanel();
  const { ctx, page } = await abrir(sim, 390, `#/obra/${O}`);
  const envios = [];
  sim.fallos.push((r) => { if (r.metodo !== 'POST' || !r.ruta.endsWith('/obra_condiciones_factura')) return null; const f = JSON.parse(r.cuerpo); envios.push(f); Object.assign(sim.db.obra_condiciones_factura[0], f); return { status: 201, body: '' }; });
  const guardar = async (t) => { await page.click('text=Condiciones y aviso'); await page.fill('.confirmar textarea:enabled', t); if (CAPTURAS && t.trim()) await page.screenshot({ path: path.join(CAPTURAS, 'condiciones-390.png'), fullPage: true }); await page.click('text=Guardar condiciones'); await page.waitForSelector('.confirmar', { state: 'detached' }); await page.waitForTimeout(300); };
  await guardar('Aviso nuevo <b>x</b>');
  ok((await texto(page, '.aviso-obra')).includes('Aviso nuevo <b>x</b>'), 'aviso: se guarda y sale en la cabecera, escapado');
  ok(envios[0].retencion_pct === 5 && envios[0].tipo_iva === 10 && envios[0].marca === 'BENSOL', 'aviso: las demás condiciones se guardan igual');
  await guardar('  ');
  ok(envios[1].aviso === null && !(await page.$('.aviso-obra')), 'aviso: vacío = sin aviso');
  await ctx.close();
}

// Saldos y previsiones: todo se cambia y se añade a mano, también en el móvil
for (const ancho of [1440, 390]) {
  const sim = simPanel();
  const { ctx, page } = await abrir(sim, ancho, '#/tesoreria/prevision');
  const S = '.saldos-terceros ';
  await page.click(S + 'td button'); await page.check(S + 'input[type=checkbox]');
  await page.fill(S + 'input[list]', 'Se compensa con alquiler'); await page.click(S + 'form .btn-pri'); await page.waitForTimeout(300);
  let x = sim.db.teso_saldos_terceros[0];
  ok(x.se_compensa === true && x.motivo_compensa === 'Se compensa con alquiler' && x.importe === 77, `saldos ${ancho}: el motivo se escribe a mano y el importe no cambia`);
  await page.click(S + '> .acciones button'); await page.selectOption(S + 'select', 'ter-1');
  await page.fill(S + 'input[inputmode=decimal]', '50,5'); await page.fill(S + 'input[maxlength="160"]', 'Saldo nuevo'); await page.click(S + 'form .btn-pri'); await page.waitForTimeout(300);
  x = sim.db.teso_saldos_terceros[1];
  ok(x && x.importe === 50.5 && x.sentido === 'cobrar' && x.se_compensa === false, `saldos ${ancho}: se añade uno nuevo`);
  await page.click('.contab .aviso-error button:has-text("Ver previsión")');
  await page.waitForSelector('.historial-prev'); await page.click('.historial-prev summary');
  ok((await texto(page, '.historial-prev')).includes('100,00'), `previsión ${ancho}: se ve el valor anterior`);
  await page.fill('.contab-prev form input[type=date]', '2026-02-02'); await page.click('.contab-prev button:has-text("Confirmar")'); await page.waitForTimeout(300);
  x = sim.db.teso_previsiones[0];
  ok(x.importe_confirmado && x.fecha_confirmada && x.fecha === '2026-02-02' && x.importe === 121, `previsión ${ancho}: confirmar guarda la fecha nueva y no toca el importe`);
  await page.click('.contab .aviso-error button:has-text("Es esta factura")'); await page.waitForTimeout(300);
  ok(sim.db.teso_previsiones[0].factura_emitida_id === 'fac-1', `previsión ${ancho}: se enlaza a su factura`);
  await ctx.close();
}

// Pendiente de justificar a 0: solo el saldo documentado
{
  const sim = simPanel();
  Object.assign(sim.db.v_saldo_socio_pendiente[0], { pendiente_justificar: 0, saldo_con_pendiente: 100 }); sim.db.socio_pendiente_justificar = [];
  const { ctx, page } = await abrir(sim, 1440, '#/tesoreria/prevision');
  const t = await texto(page, '.saldo-socio');
  ok(t.includes('Saldo documentado') && !t.includes('Con lo pendiente') && !t.includes('justificante'), 'socio: sin nada pendiente, solo el saldo documentado');
  await ctx.close();
}

// Un 500 del servidor se ve en pantalla
for (const [tabla, hash, dice] of [
  ['v_inicio_caja', '#/inicio', 'No se pudo cargar el panel'], ['v_inicio_bandeja', '#/bandeja', 'No se pudo leer'],
  ['obra_condiciones_factura', `#/obra/${O}`, 'No se pudo leer el aviso de la obra'], ['obra_partidas', `#/obra/${O}/presupuesto`, 'error 500'],
  ['v_proyecto_margen', '#/facturacion/proyectos', 'No se pudieron cargar los proyectos'], ['v_proyecto_reparto', '#/facturacion/proyectos', 'No se pudieron cargar los proyectos'],
  ['proyecto_facturas', '#/facturacion/emitidas', 'No se pudo cargar el proyecto'], ['v_saldo_socio_pendiente', '#/tesoreria/prevision', 'No se pudo cargar la cuenta con el socio'],
]) {
  const sim = simPanel();
  sim.fallos.push((r) => (r.ruta === '/rest/v1/' + tabla ? { status: 500 } : null));
  const { ctx, page } = await abrir(sim, 390, hash);
  const t = await texto(page, '.aviso-error');
  ok(t.includes(dice), `500 en ${tabla}: se ve en pantalla${t.includes(dice) ? '' : ' · ' + t}`);
  if (CAPTURAS && tabla === 'v_proyecto_margen') await page.screenshot({ path: path.join(CAPTURAS, 'error-500-390.png') });
  await ctx.close();
}

await nav.close(); app.cerrar();
console.log(fallos ? `\n${fallos} FALLOS` : '\nTodo bien');
process.exit(fallos ? 1 : 0);
