// Prueba de navegador del panel (/admin, el build publicado) con Supabase simulado y datos inventados.
// A 1440 y 390 px: Panel, Bandeja, ficha de obra, Proyectos, Emitidas, Previsión y Comercial (el de cada empresa) sin errores de consola, sin desborde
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

async function abrir(sim, ancho, hash, empresa) {
  const ctx = await nav.newContext({ serviceWorkers: 'block', viewport: { width: ancho, height: ancho < 900 ? 844 : 900 }, deviceScaleFactor: 2, colorScheme: 'light' });
  await sim.instalar(ctx);
  await ctx.addInitScript((s) => localStorage.setItem('bensol_auth', JSON.stringify(s)), sesionFalsa(ADMIN));
  if (empresa) await ctx.addInitScript((m) => localStorage.setItem('erp-marca', m), empresa);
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

// ---------- Comercial ----------
const HOY = new Date(), dias = (n) => { const d = new Date(HOY); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const LISTAS = { aviso: [['antes', 'Aviso inventado antes de llamar']], segmento: [['hotel', 'Hotel'], ['constructora', 'Constructora'], ['otro', 'Otro', true]], estado: [['sin_contactar', 'Sin contactar', true], ['contactado', 'Contactado', true], ['descartado', 'Descartado', true]],
  prioridad: [['alta', 'Alta', true], ['media', 'Media', true], ['baja', 'Baja', true]], resultado_llamada: [['hablado', 'Hablado'], ['no_contesta', 'No contesta']], motivo_perdida: [['precio', 'Precio'], ['otro', 'Otro', true]], motivo_baja: [['baja', 'Baja de prueba', true]],
  oposicion: [['no_aplica', 'No consta comprobación', true], ['sin_verificar', 'Oposición a publicidad sin verificar', true], ['verificada', 'Verificado: sin oposición', true], ['opuesto', 'Se opone a la publicidad: no llamar', true]],
  resultado_filtro: [['oferta', 'Visita y oferta completa', true], ['estimacion', 'Estimación de una página', true], ['volver', 'Volver a llamar en 2-3 meses', true], ['estudio', 'Estudio de pago']] };
const PREGUNTAS = ['Dinero', 'Proyecto y licencia', 'Fecha', 'Quién decide', 'Importe orientativo'];
function simComercial() {
  const sim = simPanel();
  const c = (n, x) => ({ id: 'con-' + n, nombre: 'Empresa inventada ' + n, segmento: 'hotel', prioridad: 'media', estado: 'sin_contactar', municipio: 'Pueblo', telefono: '600 000 00' + n, telefono_norm: '60000000' + n, email: `c${n}@ejemplo.test`, email_norm: `c${n}@ejemplo.test`,
    preguntar_por: 'Dirección técnica', objetivo: 'Objetivo inventado', senal_obra: 'Señal inventada de una obra larga que ocupa más de una línea en la lista', senal_fecha: '2026-01-05', fuente_url: 'https://ejemplo.test/a | https://ejemplo.test/b', oposicion: 'no_aplica', tel_verificado: false, proximo_seguimiento: null, ...M, ...x });
  Object.assign(sim.db, {
    crm_empresas: [c(1, { prioridad: 'baja' }), c(2, { prioridad: 'alta', oposicion: 'sin_verificar', proximo_seguimiento: dias(9) }), c(3, { segmento: 'constructora', telefono: null, telefono_norm: null, proximo_seguimiento: dias(-1) }), c(4, { oposicion: 'opuesto' }),
      { ...c(5), marca: 'MARES', nombre: 'Despacho de la otra empresa', segmento: 'administrador' }],
    crm_listas: Object.entries(LISTAS).flatMap(([lista, xs]) => xs.map(([codigo, etiqueta, fijo], i) => ({ lista, codigo, etiqueta, orden: i + 1, activo: true, fijo: !!fijo, ...M }))),
    crm_exclusiones: [], crm_oportunidades: [], crm_actividades: [], crm_gastos: [], usuario_marcas: [{ user_id: ADMIN.user_id, marca: 'BENSOL', rol: 'admin' }, { user_id: ADMIN.user_id, marca: 'MARES', rol: 'admin' }],
  });
  sim.llamadas = [];
  // Lo que hace la base: llamada de una vez (sin duplicar) y quién y cuándo verificó
  sim.fallos.push((r) => {
    const f = r.cuerpo && !Array.isArray(r.cuerpo) ? JSON.parse(r.cuerpo) : {};
    if (r.ruta.endsWith('/rpc/crm_registrar_llamada')) {
      if (sim.llamadas.some((x) => x.p_clave === f.p_clave)) return { status: 200, body: '"act"' };
      sim.llamadas.push(f);
      const e = sim.db.crm_empresas.find((x) => x.id === f.p_empresa);
      sim.db.crm_actividades.push({ id: 'act-' + sim.llamadas.length, empresa_id: e.id, tipo: 'llamada', resultado: f.p_resultado, texto: f.p_texto, at: new Date().toISOString(), por: ADMIN.user_id, ...M });
      Object.assign(e, f.p_no_llamar ? { estado: 'descartado', proximo_seguimiento: null, oposicion: 'opuesto' } : { estado: f.p_estado, proximo_seguimiento: f.p_proximo });
      if (f.p_no_llamar) sim.db.crm_exclusiones.push({ id: 'exc-1', telefono_norm: e.telefono_norm, email_norm: e.email_norm, empresa: e.nombre, motivo: 'baja', canal: 'llamada', at: new Date().toISOString(), ...M });
      return { status: 200, body: '"act"' };
    }
    if (r.metodo === 'PATCH' && r.ruta.endsWith('/crm_empresas')) {
      const e = sim.db.crm_empresas.find((x) => 'eq.' + x.id === r.q.get('id')), sello = { en: new Date().toISOString(), por: ADMIN.user_id };
      if ('tel_verificado' in f) Object.assign(e, { tel_verificado_en: sello.en, tel_verificado_por: sello.por });
      if ('oposicion' in f) Object.assign(e, { oposicion_en: sello.en, oposicion_por: sello.por });
    }
    return null;
  });
  return sim;
}
const DE_LA_OTRA = /Mar[eè]s|administrador|comunidad|fachada|embudo|agenda|llamada IA/i;
for (const ancho of [1440, 390]) {
  const foto = async (page, n) => { if (CAPTURAS) await page.screenshot({ path: path.join(CAPTURAS, `crm-${n}-${ancho}.png`), fullPage: true }); };
  const bien = async (page, n) => { const r = await revisar(page); ok(r.sale <= 0 && !r.mal.length, `comercial ${n} ${ancho}: sin desborde y con contraste${r.sale > 0 ? ` · ${r.sale} px` : ''} ${r.mal.slice(0, 5).join(' | ')}`); ok(!DE_LA_OTRA.test(await texto(page, '.com-bensol, .com-ficha')), `comercial ${n} ${ancho}: ningún texto de la otra empresa`); };
  const espera = (page, t, sel = '.com-ficha') => page.waitForFunction(([s, x]) => (document.querySelector(s) || { innerText: '' }).innerText.includes(x), [sel, t], { timeout: 5000 }).then(() => true, () => false);

  // Lista
  const sim = simComercial();
  const { ctx, page, errores } = await abrir(sim, ancho, '#/comercial/contactos');
  let t = await texto(page);
  ok(t.includes('Aviso inventado antes de llamar') && t.includes('Empresa inventada 1') && !t.includes('otra empresa'), `comercial lista ${ancho}: aviso arriba, contactos de BENSOL y ninguno de la otra`);
  ok(t.indexOf('Empresa inventada 2') < t.indexOf('Empresa inventada 1'), `comercial lista ${ancho}: primero la prioridad alta`);
  ok(!(await texto(page, '.lateral')).match(/Embudo|Administradores|Agenda/), `comercial ${ancho}: el menú no lleva pantallas de la otra empresa`);
  await bien(page, 'lista'); await foto(page, 'lista');
  await page.click('button:has-text("Para hoy (1)")'); await page.waitForTimeout(150);
  t = await texto(page);
  ok(t.includes('Empresa inventada 3') && !t.includes('Empresa inventada 2'), `comercial lista ${ancho}: «Para hoy», solo lo vencido`);
  await page.click('button:has-text("Para hoy (1)")');

  // Ficha: los avisos, antes de «Llamar»
  await page.click(ancho < 900 ? 'a.tarjeta:has-text("Empresa inventada 2")' : '.tabla tr:has-text("Empresa inventada 2")');
  await page.waitForSelector('.com-ficha .historial');
  t = await texto(page, '.com-ficha');
  const orden = ['Aviso inventado antes de llamar', 'Teléfono sin verificar', 'Oposición a publicidad sin verificar', 'Llamar\n'].map((x) => t.indexOf(x));
  ok(orden.every((x, i) => x >= 0 && (!i || x > orden[i - 1])), `comercial ficha ${ancho}: avisos antes de «Llamar» (${orden})`);
  ok(await page.locator('.com-ficha a[href^="tel:"], .com-ficha a[href^="mailto:"]').count() === 0, `comercial ficha ${ancho}: sin comprobar, «Llamar» no marca directamente`);
  await bien(page, 'ficha'); await foto(page, 'ficha');
  await page.click('.com-llamar button:has-text("Llamar")'); await foto(page, 'antes-de-llamar');
  ok((await texto(page, '.dialogo')).includes('¿Has comprobado'), `comercial ficha ${ancho}: pregunta antes de llamar`);
  await page.click('.dialogo button:has-text("marcar como comprobado")');
  ok(await espera(page, 'Verificado: sin oposición · Prueba, '), `comercial ficha ${ancho}: comprobado, con quién y cuándo`);
  ok(await page.locator('.com-llamar a[href="tel:60000000' + '2"]').count() === 1, `comercial ficha ${ancho}: ya se puede llamar`);
  await page.click('button:has-text("Marcar verificado")');
  ok(await espera(page, 'Teléfono verificado · Prueba, '), `comercial ficha ${ancho}: teléfono verificado, con quién y cuándo`);
  await page.click('.com-marca button:has-text("Quitar")');
  ok(await espera(page, 'Teléfono sin verificar'), `comercial ficha ${ancho}: el aviso se vuelve a poner a mano`);

  // Registrar llamada: propone el seguimiento que ya había y no se duplica al reintentar
  await page.click('button:has-text("Registrar llamada")');
  ok(await page.inputValue('.dialogo input[type=date]') === dias(9), `comercial llamada ${ancho}: propone el seguimiento que ya había`);
  await page.selectOption('.dialogo select >> nth=0', 'hablado'); await page.fill('.dialogo textarea', 'Texto inventado'); await foto(page, 'llamada');
  ok(await page.evaluate(() => document.querySelector('.dialogo').scrollWidth <= document.querySelector('.dialogo').clientWidth), `comercial llamada ${ancho}: sin desborde`);
  sim.fallos.unshift(function corte(r) { if (!r.ruta.endsWith('/rpc/crm_registrar_llamada')) return null; sim.fallos.splice(sim.fallos.indexOf(corte), 1); sim.fallos.at(-1)(r); return { abortar: true }; });
  await page.click('.dialogo button:has-text("Guardar llamada")');
  ok(await espera(page, 'Lo escrito sigue aquí', '.dialogo'), `comercial llamada ${ancho}: si se corta la red, se dice y no se pierde lo escrito`);
  await page.click('.dialogo button:has-text("Guardar llamada")');
  ok(await espera(page, 'Texto inventado') && sim.llamadas.length === 1 && sim.db.crm_empresas[1].proximo_seguimiento === dias(9), `comercial llamada ${ancho}: una sola llamada y el seguimiento sigue`);
  errores.splice(0, errores.length, ...errores.filter((x) => !/ERR_FAILED|Failed to fetch/.test(x)));

  // Filtro: 1, 3 y 5 síes, y resultado a mano
  await page.click('button:has-text("Añadir obra")'); await page.fill('input[aria-label="Obra y municipio"]', 'Obra inventada'); await page.click('.com-alta button:has-text("Añadir"):enabled');
  await page.waitForSelector('.com-filtro');
  ok((await texto(page, '.com-resultado')).includes('Faltan 5 preguntas'), `comercial filtro ${ancho}: sin contestar no hay resultado`);
  const contestar = async (p, v) => { await page.click(`.com-filtro [role=group][aria-label="${p}"] button:has-text("${v}")`); await page.waitForFunction(([q, x]) => [...document.querySelectorAll(`.com-filtro [aria-label="${q}"] button`)].some((b) => b.innerText === x && b.getAttribute('aria-pressed') === 'true' && !b.matches(':disabled')), [p, v]); };
  for (const [i, p] of PREGUNTAS.entries()) await contestar(p, i < 1 ? 'Sí' : 'No');
  t = await texto(page, '.com-resultado'); ok(t.includes('Volver a llamar en 2-3 meses'), `comercial filtro ${ancho}: 1 sí, volver a llamar`);
  await page.click('button:has-text("Poner seguimiento")'); await espera(page, 'Volver a llamar el');
  ok(sim.db.crm_empresas[1].proximo_seguimiento === dias(75), `comercial filtro ${ancho}: pone el seguimiento a 75 días`);
  await contestar(PREGUNTAS[1], 'Sí'); await contestar(PREGUNTAS[2], 'Sí');
  ok((await texto(page, '.com-resultado')).includes('Estimación de una página'), `comercial filtro ${ancho}: 3 síes, estimación`); await foto(page, 'filtro');
  await contestar(PREGUNTAS[3], 'Sí'); await contestar(PREGUNTAS[4], 'Sí');
  ok((await texto(page, '.com-resultado')).includes('Visita y oferta completa'), `comercial filtro ${ancho}: 5 síes, oferta completa`);
  await page.selectOption('.com-filtro select >> nth=0', 'estudio');
  ok(await espera(page, 'Estudio de pago', '.com-resultado b') && sim.db.crm_oportunidades[0].filtro_resultado === 'estudio' && sim.db.crm_oportunidades[0].marca === 'BENSOL', `comercial filtro ${ancho}: el resultado se cambia a mano`);
  await page.selectOption('.com-filtro select >> nth=1', 'perdido'); await page.selectOption('.dialogo select', 'precio'); await page.click('.dialogo button:has-text("Guardar")');
  ok(await espera(page, 'Motivo: Precio') && sim.db.crm_oportunidades[0].etapa === 'perdido', `comercial filtro ${ancho}: perdida, con su motivo`);
  await bien(page, 'ficha con filtro');

  // Baja inmediata
  await page.click('button:has-text("Registrar llamada")'); await page.selectOption('.dialogo select >> nth=0', 'hablado'); await page.check('.com-no input'); await foto(page, 'baja');
  await page.click('.dialogo button:has-text("Guardar y dar de baja")');
  ok(await espera(page, 'Baja: no llamar ni escribir') && await page.locator('.com-llamar button:disabled:has-text("Llamar")').count() === 1 && sim.llamadas.at(-1).p_no_llamar === true, `comercial baja ${ancho}: queda de baja y no se puede llamar`);
  await foto(page, 'ficha-baja');
  ok(!errores.length, `comercial ficha ${ancho}: sin errores de consola ${errores.join(' | ')}`);
  await ctx.close();

  // «No consta»: neutro; sin teléfono; opuesto
  for (const [n, pide, comprobar] of [[1, 'No consta comprobación', '.com-marca:not(.aviso-ambar):not(.aviso-error):has-text("No consta")'], [3, 'Sin teléfono', '.com-llamar button:has-text("Añadir teléfono")'], [4, 'no llamar', '.com-marca.aviso-error']]) {
    const x = await abrir(simComercial(), ancho, `#/comercial/contacto/con-${n}`);
    ok((await texto(x.page, '.com-ficha')).includes(pide) && await x.page.locator(comprobar).count() === 1, `comercial ficha ${ancho}: «${pide}» como corresponde`);
    await x.ctx.close();
  }

  // Alta: con su empresa siempre puesta
  { const s = simComercial(), x = await abrir(s, ancho, '#/comercial/contactos');
    await x.page.click('button:has-text("Nuevo contacto")'); await x.page.fill('.dialogo input >> nth=0', 'Empresa nueva inventada'); await x.page.selectOption('.dialogo select >> nth=0', 'hotel'); await foto(x.page, 'alta');
    await x.page.click('.dialogo button:has-text("Guardar")'); await espera(x.page, 'Empresa nueva inventada');
    const n = s.db.crm_empresas.at(-1);
    ok(n.marca === 'BENSOL' && n.oposicion === 'sin_verificar' && n.estado === 'sin_contactar' && x.page.url().endsWith(n.id), `comercial alta ${ancho}: de BENSOL, sin verificar, y abre su ficha`);
    await x.ctx.close(); }

  // Etiquetas: añadir, renombrar, ordenar y desactivar
  { const s = simComercial(), x = await abrir(s, ancho, '#/comercial/etiquetas'), E = (k) => s.db.crm_listas.find((y) => y.etiqueta === k);
    await bien(x.page, 'etiquetas'); await foto(x.page, 'etiquetas');
    await x.page.fill('input[aria-label="Nueva en Segmentos"]', 'Promoción pública'); await x.page.click('section[aria-label=Segmentos] form button'); await x.page.waitForSelector('input[aria-label="Etiqueta Promoción pública"]');
    ok(E('Promoción pública').codigo === 'promocion_publica' && E('Promoción pública').marca === 'BENSOL', `etiquetas ${ancho}: se añade`);
    await x.page.fill('input[aria-label="Etiqueta Hotel"]', 'Hotel y apartamentos'); await x.page.press('input[aria-label="Etiqueta Hotel"]', 'Enter'); await x.page.waitForSelector('input[aria-label="Etiqueta Hotel y apartamentos"]:enabled');
    ok(E('Hotel y apartamentos').codigo === 'hotel', `etiquetas ${ancho}: se renombra sin cambiar el código`);
    await x.page.click('button[aria-label="Bajar Hotel y apartamentos"]'); await espera(x.page, 'Orden guardado', '.principal'); await x.page.waitForTimeout(200);
    ok(E('Constructora').orden === 1 && E('Hotel y apartamentos').orden === 2, `etiquetas ${ancho}: se ordena`);
    await x.page.click('input[aria-label="Activa Aviso inventado antes de llamar"]'); await x.page.waitForFunction(() => !document.querySelector('.aviso-modulo'));
    ok(E('Aviso inventado antes de llamar').activo === false, `etiquetas ${ancho}: al desactivar un aviso, deja de salir`);
    ok(await x.page.locator('input[aria-label="Activa Sin contactar"]:disabled').count() === 1 && await x.page.locator('section[aria-label="Oposición a publicidad"] form').count() === 0, `etiquetas ${ancho}: las fijas no se desactivan y a oposición no se le añaden`);
    await x.ctx.close(); }

  { const x = await abrir(simComercial(), ancho, '#/comercial/bajas'); await bien(x.page, 'bajas'); await x.ctx.close(); }

  // La otra empresa: igual que antes aunque no existan las tablas nuevas, y sin pantallas de BENSOL
  { const s = simComercial(); delete s.db.crm_listas;
    for (const [v, pide] of [['bandeja', 'Bandeja de entradas'], ['administradores', 'Despacho de la otra empresa'], ['bajas', 'llamada IA']]) {
      const x = await abrir(s, ancho, '#/comercial/' + v, 'MARES'), y = await texto(x.page, 'body');
      ok(y.includes(pide) && !/Etiquetas|Señal de obra|Empresa inventada|Contactos/.test(y) && !x.errores.length, `comercial de la otra empresa ${ancho} · ${v}: sin cambios ${x.errores.join(' | ')}`);
      await x.ctx.close();
    }
    ok(!s.log.some((l) => l.includes('crm_listas')), `comercial de la otra empresa ${ancho}: no pide las tablas nuevas`); }

  // Técnico sin comprobar: bloqueado hasta marcarlo. Opuesto: baja. Baja solo con el nombre
  { const s = simComercial(), base = s.db.crm_empresas.find((e) => e.marca === 'MARES');
    Object.assign(base, { segmento: 'tecnico', oposicion: 'sin_verificar', telefono: '600000005', email: 'cinco@ejemplo.test' });
    s.db.crm_empresas.push({ ...base, id: base.id.slice(0, -1) + 'e', nombre: 'Estudio opuesto', oposicion: 'opuesto', estado: 'descartado' });
    const x = await abrir(s, ancho, '#/comercial/administradores', 'MARES'), D = '[aria-label="Administrador seleccionado"]';
    const elige = async (n) => { await x.page.getByText(n, { exact: false }).first().click(); await x.page.waitForFunction(([d, m]) => (document.querySelector(d + ' .concepto') || {}).textContent === m, [D, n]); };
    await elige('Estudio opuesto');
    ok((await texto(x.page, D)).includes('Baja: no llamar') && await x.page.locator(D + ' a[href^="tel:"],' + D + ' a[href^="mailto:"]').count() === 0, `bajas ${ancho}: opuesto, sin enlaces de llamar ni escribir`);
    await elige('Despacho de la otra empresa');
    ok((await texto(x.page, D)).includes('Bloqueado: falta comprobar') && await x.page.locator(D + ' a[href^="tel:"],' + D + ' a[href^="mailto:"]').count() === 0, `bajas ${ancho}: sin comprobar, bloqueado`);
    await x.page.waitForFunction((d) => document.querySelector(d + ' select:has(option[value="verificada"])').value === 'sin_verificar', D);
    await x.page.selectOption(D + ' select:has(option[value="verificada"])', 'verificada'); await x.page.click(D + ' .btn-pri');
    await x.page.waitForSelector(D + ' a[href^="tel:"]');
    ok(base.oposicion === 'verificada', `bajas ${ancho}: al marcarlo comprobado se puede llamar`);
    await x.ctx.close();
    const y = await abrir(s, ancho, '#/comercial/bajas', 'MARES'), b = y.page.locator('form[aria-label="Nueva baja"] button');
    ok(await b.isDisabled(), `bajas ${ancho}: vacía no se puede guardar`);
    await y.page.locator('form[aria-label="Nueva baja"] input').nth(2).fill('Solo Nombre'); await b.click(); await y.page.waitForSelector('.aviso-ok');
    ok(s.db.crm_exclusiones.some((e) => e.empresa === 'Solo Nombre' && !e.email_norm && !e.telefono_norm), `bajas ${ancho}: se admite solo con el nombre`);
    await y.ctx.close(); }
}

// Bandeja: botones a la vista en el móvil, contador al día y lo que espera a otros, aparte
for (const ancho of [1440, 390]) {
  const s = simPanel(), F = (k) => ({ id: 'f' + k, nombre: 'Trabajador de prueba ' + k, entrada: '2026-01-0' + k + 'T06:00:00Z', salida: '2026-01-0' + k + 'T14:00:00Z', estado: 'pendiente_validar', obra: 'Obra de prueba', geo_motivo: 'por_otro', ...M });
  s.db.v_fichajes_revision = [F(1), F(2), F(3)];
  const b = (tipo, n, de_quien) => ({ tipo, titulo: 'Aviso ' + tipo, n, desde: '2026-01-10', ruta: '#/facturas', de_quien });
  s.db.v_inicio_bandeja = [b('fichajes', 3, 'tu'), b('acuses', 6, 'otros'), b('contrafirma', 1, 'tu'), { ...b('facturas', 2), de_quien: undefined }];
  s.rpc.validar_fichaje = [];
  const x = await abrir(s, ancho, '#/bandeja'), camp = () => x.page.locator('.campana').getAttribute('aria-label'), arriba = x.page.locator('.cab-acc .btn-pri');
  ok(await camp() === 'Bandeja: 6 pendientes' && (await texto(x.page)).includes('Te tocan 6.'), `bandeja ${ancho}: la campana cuenta lo propio (${await camp()})`);
  ok((await x.page.locator('.tabla-bandeja tbody tr').last().innerText()).includes('Aviso acuses'), `bandeja ${ancho}: lo que espera a otros, al final`);
  const cajas = await x.page.evaluate(() => [...document.querySelectorAll('.tabla-bandeja .c-accion .btn')].map((e) => { const r = e.getBoundingClientRect(); return [r.left, r.right, r.height]; }));
  ok(cajas.length === 6 && cajas.every(([l, d, h]) => l >= 0 && d <= ancho && (ancho > 900 || h >= 44)), `bandeja ${ancho}: todos los botones a la vista${ancho > 900 ? '' : ' y de 44 px'}`);
  ok(await arriba.isDisabled() === (ancho < 900), `bandeja ${ancho}: el botón de arriba ${ancho < 900 ? 'espera a que se marque algo' : 'acepta la fila elegida'}`);
  s.db.v_inicio_bandeja[0].n = 2;
  await x.page.locator('.tabla-bandeja .c-accion button').first().click();
  await x.page.waitForFunction(() => document.querySelector('.campana').getAttribute('aria-label') === 'Bandeja: 5 pendientes', null, { timeout: 5000 }).catch(() => {});
  ok(await camp() === 'Bandeja: 5 pendientes', `bandeja ${ancho}: el contador baja al aceptar (${await camp()})`);
  const r = await revisar(x.page); ok(r.sale <= 0 && !r.mal.length && !x.errores.length, `bandeja ${ancho}: sin desborde, contraste ni errores ${r.mal.join(' | ')}${x.errores.join(' | ')}`);
  await x.ctx.close();
}

// Un 500 del servidor se ve en pantalla
for (const [tabla, hash, dice] of [
  ['v_inicio_caja', '#/inicio', 'No se pudo cargar el panel'], ['v_inicio_bandeja', '#/bandeja', 'No se pudo leer'],
  ['obra_condiciones_factura', `#/obra/${O}`, 'No se pudo leer el aviso de la obra'], ['obra_partidas', `#/obra/${O}/presupuesto`, 'error 500'],
  ['v_proyecto_margen', '#/facturacion/proyectos', 'No se pudieron cargar los proyectos'], ['v_proyecto_reparto', '#/facturacion/proyectos', 'No se pudieron cargar los proyectos'],
  ['crm_listas', '#/comercial/contactos', 'No se pudo cargar Comercial'],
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
