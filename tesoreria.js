// Tesorería (solo Administración): lee el extracto .xlsx en el navegador,
// propone la clasificación de cada movimiento y guarda en las tablas teso_*
// (etapa133). El archivo no sale del dispositivo: solo se guardan las filas.
import { leerTodo } from './paginar.js';

export const TIPOS = {
  material: 'Material', subcontrata: 'Subcontrata', nomina: 'Nómina', adelanto: 'Adelanto',
  tributos: 'Tributos', alquiler: 'Alquiler', prestamo_socio: 'Préstamo del socio a la empresa',
  prestamo_a_socio: 'Préstamo de la empresa al socio', devolucion_socio: 'Devolución al socio',
  cobro_cliente: 'Cobro de cliente', traspaso: 'Traspaso entre cuentas', banco: 'Comisiones e intereses', personal: 'Gasto personal (no es de la empresa)', otro: 'Otro',
};
export const TIPOS_TERCERO = {
  proveedor: 'Proveedor', subcontrata: 'Subcontrata', trabajador: 'Trabajador', socio: 'Socio',
  organismo: 'Organismo', cliente: 'Cliente', otro: 'Otro',
};
const TIPO_POR_TERCERO = { proveedor: 'material', subcontrata: 'subcontrata', trabajador: 'nomina', organismo: 'tributos', cliente: 'cobro_cliente' };

export const norm = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();

/* --- lector mínimo de .xlsx (zip + XML) ------------------------------------ */
async function inflar(bytes) {
  const s = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(s).arrayBuffer());
}
async function archivosZip(buf) {
  const b = new Uint8Array(buf), v = new DataView(buf);
  if (b.length < 22 || v.getUint32(0, true) !== 0x04034b50) throw new Error('El archivo no es un .xlsx. Descarga el extracto en formato Excel (.xlsx).');
  let fin = b.length - 22;
  while (fin >= 0 && v.getUint32(fin, true) !== 0x06054b50) fin--;
  if (fin < 0) throw new Error('El archivo .xlsx está dañado.');
  const n = v.getUint16(fin + 10, true);
  let p = v.getUint32(fin + 16, true);
  const txt = new TextDecoder();
  const lista = new Map();
  for (let i = 0; i < n; i++) {
    const metodo = v.getUint16(p + 10, true), tam = v.getUint32(p + 20, true);
    const ln = v.getUint16(p + 28, true), le = v.getUint16(p + 30, true), lc = v.getUint16(p + 32, true);
    const local = v.getUint32(p + 42, true);
    lista.set(txt.decode(b.subarray(p + 46, p + 46 + ln)), { metodo, tam, local });
    p += 46 + ln + le + lc;
  }
  return async (nombre) => {
    const e = lista.get(nombre); if (!e) return null;
    const ini = e.local + 30 + v.getUint16(e.local + 26, true) + v.getUint16(e.local + 28, true);
    const datos = b.subarray(ini, ini + e.tam);
    return txt.decode(e.metodo === 0 ? datos : await inflar(datos));
  };
}
const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const desescapar = (s) => s.replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (m, c) => (c[0] === '#'
  ? String.fromCodePoint(c[1].toLowerCase() === 'x' ? parseInt(c.slice(2), 16) : parseInt(c.slice(1), 10))
  : (ENT[c] ?? m)));
const textoDe = (xml) => { let s = ''; for (const m of xml.replace(/<rPh[\s\S]*?<\/rPh>/g, '').matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)) s += m[1]; return desescapar(s); };
const columna = (ref) => { let n = 0; for (const ch of ref) { if (ch < 'A' || ch > 'Z') break; n = n * 26 + ch.charCodeAt(0) - 64; } return n - 1; };

// Devuelve la primera hoja como filas de celdas (texto o número).
export async function leerXlsx(archivo) {
  const leer = await archivosZip(await archivo.arrayBuffer());
  const hoja = await leer('xl/worksheets/sheet1.xml');
  if (!hoja) throw new Error('No encuentro la hoja de datos en el .xlsx.');
  const compartidas = [];
  for (const m of ((await leer('xl/sharedStrings.xml')) || '').matchAll(/<si\/>|<si>([\s\S]*?)<\/si>/g)) compartidas.push(textoDe(m[1] || ''));
  const filas = [];
  for (const f of hoja.matchAll(/<row[^>]*>([\s\S]*?)<\/row>/g)) {
    const fila = [];
    for (const c of f[1].matchAll(/<c\s([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const ref = (c[1].match(/\br="([A-Z]+)\d+"/) || [])[1];
      const t = (c[1].match(/\bt="(\w+)"/) || [])[1];
      const cuerpo = c[2] || '';
      const v = (cuerpo.match(/<v>([\s\S]*?)<\/v>/) || [])[1];
      let val = null;
      if (t === 'inlineStr') val = textoDe(cuerpo);
      else if (v == null) val = null;
      else if (t === 's') val = compartidas[Number(v)] ?? '';
      else if (t === 'str' || t === 'e') val = desescapar(v);
      else val = Number(v);
      fila[ref ? columna(ref) : fila.length] = val;
    }
    filas.push(fila);
  }
  return filas;
}

/* --- extracto bancario ------------------------------------------------------ */
const iso = (d) => d.toISOString().slice(0, 10);
function fecha(v) {
  if (typeof v === 'number') return iso(new Date(Date.UTC(1899, 11, 30) + Math.round(v) * 86400000));
  const s = String(v ?? '').trim();
  let m = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})/);
  if (m) return `${m[3].length === 2 ? '20' + m[3] : m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? m[0] : null;
}
export function numero(v) {
  if (typeof v === 'number') return v;
  let s = String(v ?? '').replace(/[−–]/g, '-').replace(/[^\d,.-]/g, '');
  if (!s) return NaN;
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
  return Number(s);
}
const COLUMNAS = [
  ['f_operacion', /^(f\.?|fecha)( de)? ?operacion|^fecha$/], ['f_valor', /valor/], ['ordenante', /ordenante/],
  ['concepto', /^concepto$/], ['importe', /^importe/], ['saldo', /^saldo/],
];
// Los números largos (tarjeta, cuenta) no se guardan enteros: solo los 4 últimos.
const sinTarjeta = (v) => String(v ?? '').trim().replace(/\d{12}(\d{4})/g, '****$1');
// filas de leerXlsx → { ibanFin, movs: [{ f_operacion, f_valor, concepto, ordenante, importe, saldo, huella }] }
export function parsearExtracto(filas) {
  let cab = -1; const col = {};
  for (let i = 0; i < Math.min(filas.length, 40) && cab < 0; i++) {
    const n = (filas[i] || []).map(norm);
    if (!n.some((x) => /^importe/.test(x)) || !n.some((x) => COLUMNAS[0][1].test(x))) continue;
    cab = i;
    n.forEach((x, j) => { const c = COLUMNAS.find(([k, re]) => col[k] == null && re.test(x)); if (c) col[c[0]] = j; });
  }
  if (cab < 0 || col.concepto == null) throw new Error('No reconozco el formato del extracto (faltan las columnas F. operación, Concepto e Importe).');
  const cabecera = filas.slice(0, cab).flat().join(' ');
  const iban = (cabecera.match(/ES\d{2}(?:\s?\d{4}){5}/) || [''])[0].replace(/\s/g, '');
  const vistos = {};
  const movs = [];
  for (const f of filas.slice(cab + 1)) {
    if (!f) continue;
    const f_operacion = fecha(f[col.f_operacion]), importe = numero(f[col.importe]);
    if (!f_operacion || !Number.isFinite(importe)) continue;
    const saldo = col.saldo == null ? NaN : numero(f[col.saldo]);
    const m = {
      f_operacion, f_valor: col.f_valor == null ? null : fecha(f[col.f_valor]),
      concepto: sinTarjeta(f[col.concepto]), ordenante: col.ordenante == null ? '' : sinTarjeta(f[col.ordenante]),
      importe: Math.round(importe * 100) / 100, saldo: Number.isFinite(saldo) ? Math.round(saldo * 100) / 100 : null,
    };
    const clave = [m.f_operacion, m.importe.toFixed(2), m.saldo ?? '', norm(m.concepto), norm(m.ordenante)].join('|');
    vistos[clave] = (vistos[clave] || 0) + 1;
    m.huella = vistos[clave] > 1 ? clave + '#' + vistos[clave] : clave;
    movs.push(m);
  }
  return { ibanFin: iban.slice(-4), movs };
}

/* --- clasificación automática ----------------------------------------------- */
// reglas → alias de terceros → factura recibida del mismo importe → nombre de obra.
// obras: [{ id, claves: [textos] }]. Devuelve solo los campos que propone;
// `porRegla` indica que una regla guardada lo ha decidido (no hace falta revisar).
export function proponer(m, { reglas = [], terceros = [], obras = [], facturas = [] }) {
  const txt = norm(m.concepto + ' ' + m.ordenante);
  const p = {};
  const r = reglas.find((x) => txt.includes(norm(x.patron)));
  if (r) { p.porRegla = true; for (const k of ['tipo', 'tercero_id', 'obra_id']) if (r[k]) p[k] = r[k]; }
  if (!p.tercero_id) {
    const t = terceros.find((x) => [x.nombre, ...(x.alias || [])].some((a) => norm(a).length >= 3 && txt.includes(norm(a))));
    if (t) { p.tercero_id = t.id; if (!p.tipo && TIPO_POR_TERCERO[t.tipo]) p.tipo = TIPO_POR_TERCERO[t.tipo]; }
  }
  if (m.importe < 0) {
    const fs = facturasDelImporte(facturas, m.importe);
    if (fs.length === 1) { p.factura_id = fs[0].id; if (!p.obra_id && fs[0].obra_id) p.obra_id = fs[0].obra_id; if (fs[0].base != null) p.base = Number(fs[0].base); }
  }
  if (!p.obra_id) {
    const os = obras.filter((o) => (o.claves || []).some((c) => norm(c).length >= 4 && txt.includes(norm(c))));
    if (os.length === 1) p.obra_id = os[0].id;
  }
  return p;
}
export const facturasDelImporte = (facturas, importe) => facturas.filter((f) => f.total != null && Math.abs(Number(f.total) + importe) < 0.011);

/* --- datos -------------------------------------------------------------------- */
const ok = ({ data, error }) => { if (error) throw error; return data; };

export async function cargar(supabase, marca = 'BENSOL') {
  const [cuentas, terceros, reglas] = await Promise.all([
    supabase.from('teso_cuentas').select('*').eq('marca', marca).eq('activo', true).order('creado_en'),
    supabase.from('teso_terceros').select('*').eq('marca', marca).eq('activo', true).order('nombre'),
    supabase.from('teso_reglas').select('*').eq('marca', marca).order('creado_en'),
  ]);
  return { cuentas: ok(cuentas), terceros: ok(terceros), reglas: ok(reglas) };
}
// Cuentas PGC y mapeo por categoría (etapa137). Si aún no existen las tablas, vacío.
export async function cargarPgc(supabase) {
  const [c, m] = await Promise.all([supabase.from('teso_pgc_cuentas').select('*').order('codigo'), supabase.from('teso_pgc_mapeo').select('*')]);
  if (c.error || m.error) return { cuentas: [], mapeo: {} };
  return { cuentas: c.data || [], mapeo: Object.fromEntries((m.data || []).map((x) => [x.categoria, x.cuenta_pgc])) };
}
// Cuenta de una línea de gasto: la corregida a mano o, si no, la de su categoría (629 si no hay mapeo).
export const cuentaEfectiva = (linea, mapeo = {}) => (linea && linea.cuenta_pgc) || mapeo[linea && linea.categoria] || '629';
// tabla: 'cuentas' | 'terceros' | 'reglas' | 'movimientos'
export async function guardar(supabase, tabla, fila) {
  const { id, ...campos } = fila;
  const t = supabase.from('teso_' + tabla);
  return ok(await (id ? t.update(campos).eq('id', id) : t.insert(campos)).select().single());
}
// Clasificar un movimiento en UNA transacción (RPC de etapa141): movimiento, conciliación con el gasto de
// su factura y regla. «Pagada» no se escribe en ningún sitio: se lee de v_factura_pago.
// datos: { estado, tipo, tercero_id, obra_id, factura_id, base, nota }; regla: { marca, patron, tipo, tercero_id, obra_id } o null.
export async function clasificarMovimiento(supabase, id, datos, regla = null) {
  const t = (v) => (v == null ? '' : String(v));
  const p_datos = { estado: datos.estado, tipo: t(datos.tipo), tercero_id: t(datos.tercero_id), obra_id: t(datos.obra_id), factura_id: t(datos.factura_id), base: t(datos.base), nota: t(datos.nota) };
  ok(await supabase.rpc('teso_clasificar_movimiento', { p_mov: id, p_datos, p_regla: regla }));
}
// Estado de pago de cada factura recibida (v_factura_pago, etapa141): Map factura_id → { estado_pago, pagado, pendiente, ultimo_pago }.
export async function pagosFacturas(supabase, marca = 'BENSOL') {
  const filas = await leerTodo(() => supabase.from('v_factura_pago').select('factura_id,estado_pago,pagado,pendiente,ultimo_pago').eq('marca', marca).order('factura_id'));
  return new Map(filas.map((x) => [x.factura_id, x]));
}
// Facturas revisadas que aún no están pagadas: las que se proponen al clasificar un movimiento.
export async function facturasPorPagar(supabase, marca = 'BENSOL') {
  const [f, pagos] = await Promise.all([
    leerTodo(() => supabase.from('facturas_recibidas').select('*').eq('marca', marca).neq('estado', 'pendiente_revision').order('creado_en', { ascending: false }).order('id')),
    pagosFacturas(supabase, marca),
  ]);
  return f.filter((x) => (pagos.get(x.id) || {}).estado_pago !== 'pagada');
}
export async function borrar(supabase, tabla, id) {
  ok(await supabase.from('teso_' + tabla).delete().eq('id', id));
}
export async function movimientos(supabase, { cuentaId, estado, limite = 300 }) {
  return ok(await supabase.from('teso_movimientos').select('*').eq('cuenta_id', cuentaId).eq('estado', estado)
    .order('f_operacion', { ascending: false }).order('creado_en', { ascending: false }).limit(limite));
}
export async function huellasGuardadas(supabase, cuentaId, desde, hasta) {
  const filas = await leerTodo(() => supabase.from('teso_movimientos').select('huella').eq('cuenta_id', cuentaId)
    .gte('f_operacion', desde).lte('f_operacion', hasta).order('id'));
  return new Set(filas.map((f) => f.huella));
}
// movs: filas listas para teso_movimientos (sin cuenta ni importación). Devuelve cuántas se guardan.
export async function importar(supabase, { cuentaId, archivo, filas, movs }) {
  if (!movs.length) return 0;
  const fechas = movs.map((m) => m.f_operacion).sort();
  const imp = ok(await supabase.from('teso_importaciones')
    .insert({ cuenta_id: cuentaId, archivo, desde: fechas[0], hasta: fechas[fechas.length - 1], filas, nuevas: movs.length }).select().single());
  for (let i = 0; i < movs.length; i += 500) {
    ok(await supabase.from('teso_movimientos')
      .upsert(movs.slice(i, i + 500).map((m) => ({ ...m, cuenta_id: cuentaId, importacion_id: imp.id })), { onConflict: 'cuenta_id,huella', ignoreDuplicates: true }));
  }
  return movs.length;
}

/* --- resumen por periodo ----------------------------------------------------- */
const AL_SOCIO = ['prestamo_a_socio', 'devolucion_socio', 'prestamo_socio', 'traspaso'];
const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
// clave: mes | mes_ant | trim | anio | todo → { desde, hasta } (fechas 'AAAA-MM-DD'; '' = sin límite)
export function periodo(clave, hoy = new Date()) {
  const y = hoy.getFullYear(), m = hoy.getMonth();
  if (clave === 'mes') return { desde: ymd(new Date(y, m, 1)), hasta: ymd(new Date(y, m + 1, 0)) };
  if (clave === 'mes_ant') return { desde: ymd(new Date(y, m - 1, 1)), hasta: ymd(new Date(y, m, 0)) };
  if (clave === 'trim') { const t = m - (m % 3); return { desde: ymd(new Date(y, t, 1)), hasta: ymd(new Date(y, t + 3, 0)) }; }
  if (clave === 'anio') return { desde: `${y}-01-01`, hasta: `${y}-12-31` };
  return { desde: '', hasta: '' };
}
export async function movimientosPeriodo(supabase, { desde, hasta }) {
  return leerTodo(() => {
    let q = supabase.from('teso_movimientos').select('id,cuenta_id,f_operacion,importe,saldo,tipo,tercero_id,obra_id,factura_id,base,estado');
    if (desde) q = q.gte('f_operacion', desde);
    if (hasta) q = q.lte('f_operacion', hasta);
    return q.neq('estado', 'ignorado').order('f_operacion', { ascending: false }).order('creado_en', { ascending: false }).order('id');
  });
}
// Pagado (en positivo), cobrado, base e IVA agrupado por tipo, tercero y obra.
// IVA solo cuando hay base (factura enlazada); sin factura, todo el importe es base.
// cuentaId vacío = todas: de la cuenta de un socio solo cuenta lo clasificado como gasto de la empresa.
export function resumen(movs, { cuentas = [], terceros = [], obras = [], desde = '', hasta = '', cuentaId = '' } = {}) {
  const socio = new Set(cuentas.filter((c) => c.tipo === 'socio').map((c) => c.id));
  const nombre = (lista, id, f = (x) => x.nombre) => { const x = id && lista.find((o) => o.id === id); return x ? f(x) : ''; };
  const r = { pagado: 0, cobrado: 0, neto: 0, pendientes: 0, porTipo: [], porTercero: [], porObra: [], cobros: [], socio: [], saldos: [], pagadoBase: 0, pagadoIva: 0, cobradoBase: 0, cobradoIva: 0 };
  const grupos = { porTipo: new Map(), porTercero: new Map(), porObra: new Map(), cobros: new Map(), socio: new Map() };
  const sumar = (g, clave, txt, total, base, est) => {
    const f = grupos[g].get(clave) || { clave, nombre: txt, total: 0, base: 0, iva: 0, est: false, n: 0 };
    f.total += total; f.base += base; f.iva += total - base; f.est = f.est || est; f.n++; grupos[g].set(clave, f);
  };
  const saldo = new Map();
  for (const m of movs) {
    if (m.estado === 'ignorado') continue;
    if ((desde && m.f_operacion < desde) || (hasta && m.f_operacion > hasta)) continue;
    if (cuentaId && m.cuenta_id !== cuentaId) continue;
    if (m.saldo != null && !saldo.has(m.cuenta_id)) saldo.set(m.cuenta_id, { f: m.f_operacion, saldo: Number(m.saldo) });
    else if (m.saldo != null && m.f_operacion > saldo.get(m.cuenta_id).f) saldo.set(m.cuenta_id, { f: m.f_operacion, saldo: Number(m.saldo) });
    if (m.estado === 'pendiente') r.pendientes++;
    const imp = Number(m.importe) || 0;
    if (!cuentaId && socio.has(m.cuenta_id) && (!m.tipo || m.tipo === 'personal' || m.tipo === 'traspaso')) continue;
    if (AL_SOCIO.includes(m.tipo)) { sumar('socio', m.tipo, TIPOS[m.tipo], imp, imp, false); continue; }
    const total = m.tipo === 'cobro_cliente' ? imp : -imp;
    const base = m.base != null ? Math.sign(total) * Math.abs(Number(m.base)) : total;
    if (m.tipo === 'cobro_cliente') {
      r.cobrado += total; r.cobradoBase += base;
      sumar('cobros', m.tercero_id || '', nombre(terceros, m.tercero_id) || 'Sin cliente', total, base, false);
      continue;
    }
    r.pagado += total; r.pagadoBase += base;
    sumar('porTipo', m.tipo || '', TIPOS[m.tipo] || 'Sin clasificar', total, base, false);
    sumar('porTercero', m.tercero_id || '', nombre(terceros, m.tercero_id) || 'Sin tercero', total, base, false);
    sumar('porObra', m.obra_id || '', nombre(obras, m.obra_id, (o) => o.nombre) || 'Sin obra', total, base, false);
  }
  for (const g of Object.keys(grupos)) r[g] = [...grupos[g].values()].sort((a, b) => Math.abs(b.total) - Math.abs(a.total));
  r.pagadoIva = r.pagado - r.pagadoBase; r.cobradoIva = r.cobrado - r.cobradoBase; r.neto = r.cobrado - r.pagado;
  r.saldos = cuentas.filter((c) => saldo.has(c.id)).map((c) => ({ id: c.id, nombre: c.nombre, fecha: saldo.get(c.id).f, saldo: saldo.get(c.id).saldo }));
  return r;
}

/* --- registro de gastos (etapa135) ----------------------------------------- */
export const DOC_TIPOS = { factura: 'Factura', ticket: 'Ticket', efectivo: 'Efectivo', nomina: 'Nómina', sin_documento: 'Sin documento' };
export const PAGADORES = { bensol: 'BENSOL', socio: 'Socio', leandro: 'Leandro', pioneros: 'PIONEROS', efectivo: 'Efectivo', otro: 'Otro' };
export const CATEGORIAS = { material: 'Material', subcontrata: 'Subcontrata', mano_obra: 'Mano de obra', transporte: 'Transporte', maquinaria: 'Maquinaria', general: 'General', otro: 'Otro', servicios_profesionales: 'Servicios profesionales', seguros: 'Seguros', suministros: 'Suministros' };
const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
export const lineasCuadran = (base, lineas) => Math.abs(r2(lineas.reduce((a, l) => a + (Number(l.importe) || 0), 0)) - r2(base)) < 0.011;

export async function gastos(supabase, { desde, hasta, marca }) {
  return leerTodo(() => {
    let q = supabase.from('teso_gastos').select('*, lineas:teso_gasto_lineas(*), conc:teso_conciliacion(id, importe, movimiento_id, mov:teso_movimientos(f_operacion, concepto, importe))');
    if (marca) q = q.eq('marca', marca);   // el panel filtra en la consulta, no en el navegador
    if (desde) q = q.gte('fecha', desde);
    if (hasta) q = q.lte('fecha', hasta);
    return q.order('fecha', { ascending: false }).order('creado_en', { ascending: false }).order('id');
  });
}
// f: { obra: '' | 'sin' | id, estado: '' | 'pendiente_factura' | 'sin_banco', pagador, texto }. Totales sobre lo filtrado.
export function filtrarGastos(lista, f = {}, terceros = []) {
  const tx = norm(f.texto);
  const nom = (id) => { const t = id && terceros.find((x) => x.id === id); return t ? t.nombre : ''; };
  const filas = lista.filter((g) => {
    const ls = g.lineas || [];
    if (f.obra === 'sin' && !ls.some((l) => !l.obra_id)) return false;
    if (f.obra && f.obra !== 'sin' && !ls.some((l) => l.obra_id === f.obra)) return false;
    if (f.estado === 'pendiente_factura' && g.estado !== 'pendiente_factura') return false;
    if (f.estado === 'sin_banco' && (g.conc || []).length) return false;
    if (f.pagador && g.pagador !== f.pagador) return false;
    return !tx || norm([nom(g.tercero_id), g.concepto, g.nota, g.numero].join(' ')).includes(tx);
  });
  const sum = (k) => r2(filas.reduce((a, g) => a + (Number(g[k]) || 0), 0));
  return { filas, n: filas.length, base: sum('base'), iva: sum('iva'), total: sum('total') };
}
/* Imputación obligatoria (D5, etapa151): cada línea va a una obra o a «Estructura / general» con motivo,
 * y lleva categoría. En los formularios, obra_id = GENERAL marca lo general. La cuenta PGC la fija el
 * servidor desde la categoría si no se corrige a mano. */
export const GENERAL = 'general';
export const MOTIVO_MIN = 3;
// '' si la línea está bien imputada; si no, qué falta: 'obra' | 'motivo' | 'categoria'.
export function faltaImputacion(l) {
  if (!l.categoria) return 'categoria';
  if (l.obra_id === GENERAL || l.imputacion === GENERAL) return String(l.motivo_general || '').trim().length < MOTIVO_MIN ? 'motivo' : '';
  return l.obra_id ? '' : 'obra';
}
export const AVISO_IMPUTACION = { obra: 'Elige la obra de cada línea (o «Estructura / general» con el motivo).', motivo: 'Escribe el motivo de lo imputado a «Estructura / general».', categoria: 'Elige la categoría de cada línea.' };
const filaImputacion = (l) => (l.obra_id === GENERAL || l.imputacion === GENERAL
  ? { obra_id: null, imputacion: GENERAL, motivo_general: String(l.motivo_general).trim() }
  : { obra_id: l.obra_id, imputacion: 'obra', motivo_general: null });

// g: campos de teso_gastos (con id para editar); lineas: [{ obra_id | GENERAL, motivo_general, categoria, capitulo, importe, cuenta_pgc }].
export async function guardarGasto(supabase, g, lineas) {
  const mal = lineas.map(faltaImputacion).find(Boolean);
  if (mal) throw new Error(AVISO_IMPUTACION[mal]);
  const { id, lineas: _l, conc: _c, ...campos } = g;
  const t = supabase.from('teso_gastos');
  const fila = ok(await (id ? t.update({ ...campos, actualizado_en: new Date().toISOString() }).eq('id', id) : t.insert(campos)).select().single());
  ok(await supabase.from('teso_gasto_lineas').delete().eq('gasto_id', fila.id));
  if (lineas.length) ok(await supabase.from('teso_gasto_lineas').insert(lineas.map((l) => ({ gasto_id: fila.id, ...filaImputacion(l), categoria: l.categoria, capitulo: l.capitulo || null, importe: r2(l.importe), ...(l.cuenta_pgc ? { cuenta_pgc: l.cuenta_pgc } : {}) }))));
  return fila;
}
// Cola «gastos sin obra» (D5): asigna en bloque una obra, o GENERAL con motivo, a varias líneas en una sola escritura.
export async function imputarLineas(supabase, ids, obraId, motivo = '') {
  const l = { obra_id: obraId, motivo_general: motivo, categoria: 'x' };
  const mal = faltaImputacion(l);
  if (mal) throw new Error(AVISO_IMPUTACION[mal]);
  if (!ids.length) return 0;
  return ok(await supabase.from('teso_gasto_lineas').update(filaImputacion(l)).in('id', ids).select('id')).length;
}
export async function borrarGasto(supabase, id) { ok(await supabase.from('teso_gastos').delete().eq('id', id)); }
// Solo gastos con una línea; si tienen un único movimiento conciliado, también se le pone la obra.
export async function asignarObra(supabase, lista, obraId) {
  if (!obraId || obraId === GENERAL) throw new Error(AVISO_IMPUTACION.obra);
  let hechos = 0, saltados = 0;
  for (const g of lista) {
    if ((g.lineas || []).length !== 1) { saltados++; continue; }
    ok(await supabase.from('teso_gasto_lineas').update({ obra_id: obraId, imputacion: 'obra', motivo_general: null }).eq('id', g.lineas[0].id));
    if ((g.conc || []).length === 1) ok(await supabase.from('teso_movimientos').update({ obra_id: obraId || null, actualizado_en: new Date().toISOString() }).eq('id', g.conc[0].movimiento_id));
    hechos++;
  }
  return { hechos, saltados };
}
const masDias = (f, d) => { const x = new Date(f + 'T12:00:00'); x.setDate(x.getDate() + d); return ymd(x); };
// Movimientos con importe = −total (±0,01) y fecha ±7 días que aún tengan importe sin conciliar.
export async function candidatosBanco(supabase, g) {
  const imp = -r2(g.total);
  const filas = ok(await supabase.from('teso_movimientos').select('id, f_operacion, concepto, ordenante, importe, conc:teso_conciliacion(gasto_id, importe)')
    .gte('importe', imp - 0.01).lte('importe', imp + 0.01).gte('f_operacion', masDias(g.fecha, -7)).lte('f_operacion', masDias(g.fecha, 7)).limit(50));
  return filas.filter((m) => !(m.conc || []).some((c) => c.gasto_id === g.id)
    && (m.conc || []).reduce((a, c) => a + Math.abs(Number(c.importe) || 0), 0) < Math.abs(Number(m.importe)) - 0.01);
}
export async function conciliar(supabase, gastoId, movimientoId, importe) {
  return ok(await supabase.from('teso_conciliacion').insert({ gasto_id: gastoId, movimiento_id: movimientoId, importe: r2(importe) }).select().single());
}
export async function desconciliar(supabase, id) { ok(await supabase.from('teso_conciliacion').delete().eq('id', id)); }

/* --- cola de conciliación (D7, etapa152) ----------------------------------- */
// Propuestas gasto ↔ movimiento (mismo importe ±0,01, fecha ±45 días, sin tercero contradictorio).
export async function propuestasConciliacion(supabase, marca = 'BENSOL') {
  return leerTodo(() => supabase.from('v_conciliacion_propuestas').select('*').eq('marca', marca).order('gasto_fecha', { ascending: false }).order('rango').order('gasto_id').order('movimiento_id'));
}
// pares: [{ gasto_id, movimiento_id }]. Todo o nada, en el servidor. Devuelve { hechos, saltados }.
export async function conciliarLote(supabase, pares) {
  return ok(await supabase.rpc('teso_conciliar_lote', { p_pares: pares.map(({ gasto_id, movimiento_id }) => ({ gasto_id, movimiento_id })) }));
}
// Facturas revisadas sin gasto, con el gasto sin factura que mejor encaja (o ninguno).
export async function facturasSinGasto(supabase, marca = 'BENSOL') {
  return leerTodo(() => supabase.from('v_facturas_sin_gasto').select('*').eq('marca', marca).order('fecha', { ascending: false }).order('factura_id'));
}
// Enlaza la factura con un gasto existente (gastoId) o crea su gasto con una línea imputada.
export async function facturaAGasto(supabase, facturaId, { gastoId = null, categoria = null, obraId = null, motivo = null } = {}) {
  const general = obraId === GENERAL;
  return ok(await supabase.rpc('teso_factura_a_gasto', { p_factura: facturaId, p_gasto: gastoId, p_categoria: categoria, p_obra: general ? null : obraId || null, p_motivo: general ? motivo : null }));
}

/* --- avisos y ficha de obra (fase 3, bloque E): todo se calcula aquí, sin vistas nuevas --- */
const PAGO_DE_GASTO = ['material', 'subcontrata', 'alquiler', 'otro'];
export async function datosAvisos(supabase) {
  const [movs, gs] = await Promise.all([
    leerTodo(() => supabase.from('teso_movimientos').select('id,cuenta_id,f_operacion,concepto,importe,base,tipo,estado,obra_id,tercero_id,factura_id').neq('estado', 'ignorado').order('id')),
    gastos(supabase, {}),
  ]);
  return { movs, gastos: gs };
}
// Cuenta con el socio. saldo > 0: BENSOL debe al socio; < 0: el socio debe a BENSOL.
// Suma: gastos de la empresa pagados por el socio + préstamos del socio; resta: devoluciones y préstamos al socio
// (solo movimientos clasificados de las cuentas de empresa).
export function saldoSocio(movs = [], gs = [], cuentas = []) {
  const empresa = new Set(cuentas.filter((c) => c.tipo === 'empresa').map((c) => c.id));
  const d = { gastos: 0, prestamos: 0, devoluciones: 0, aSocio: 0 };
  for (const g of gs) if (g.pagador === 'socio') d.gastos += Number(g.total) || 0;
  for (const m of movs) {
    if (!empresa.has(m.cuenta_id) || m.estado !== 'clasificado') continue;
    const imp = Math.abs(Number(m.importe) || 0);
    if (m.tipo === 'prestamo_socio') d.prestamos += imp;
    else if (m.tipo === 'devolucion_socio') d.devoluciones += imp;
    else if (m.tipo === 'prestamo_a_socio') d.aSocio += imp;
  }
  for (const k of Object.keys(d)) d[k] = r2(d[k]);
  return { ...d, saldo: r2(d.gastos + d.prestamos - d.devoluciones - d.aSocio) };
}
export function avisos(movs = [], gs = [], cuentas = []) {
  const conc = new Set(gs.flatMap((g) => (g.conc || []).map((c) => c.movimiento_id)));
  const cuenta = (lista, imp) => ({ n: lista.length, importe: r2(lista.reduce((a, x) => a + imp(x), 0)), lista });
  const pend = movs.filter((m) => m.estado === 'pendiente');
  const sinGasto = movs.filter((m) => m.estado === 'clasificado' && PAGO_DE_GASTO.includes(m.tipo) && Number(m.importe) < 0 && !conc.has(m.id))
    .sort((a, b) => (a.f_operacion < b.f_operacion ? 1 : -1));
  const terceros = {};
  for (const g of gs) if (['leandro', 'pioneros', 'efectivo', 'otro'].includes(g.pagador)) {
    const t = terceros[g.pagador] || (terceros[g.pagador] = { n: 0, importe: 0 }); t.n++; t.importe = r2(t.importe + (Number(g.total) || 0));
  }
  return {
    pendientes: cuenta(pend, (m) => Number(m.importe) || 0),
    faltaFactura: cuenta(gs.filter((g) => g.estado === 'pendiente_factura'), (g) => Number(g.total) || 0),
    sinGasto: cuenta(sinGasto, (m) => -Number(m.importe) || 0),
    sinBanco: cuenta(gs.filter((g) => g.pagador === 'bensol' && !(g.conc || []).length), (g) => Number(g.total) || 0),
    terceros, socio: saldoSocio(movs, gs, cuentas),
  };
}
// Ficha de una obra con todo su histórico. margen: fila de v_obra_margen (o null).
// Coste por categoría sin IVA (base de las líneas; el IVA del gasto se reparte en proporción).
// Los pagos de banco clasificados con obra que aún no tienen gasto también cuentan.
export function fichaObra(obraId, { movs = [], gastos: gs = [], margen = null, terceros = [] } = {}) {
  const nom = (id) => { const t = id && terceros.find((x) => x.id === id); return t ? t.nombre : ''; };
  const conc = new Set(gs.flatMap((g) => (g.conc || []).map((c) => c.movimiento_id)));
  const cats = new Map(), docs = [];
  const sumar = (cat, base, iva) => { const f = cats.get(cat) || { categoria: cat, base: 0, iva: 0, total: 0, n: 0 }; f.base += base; f.iva += iva; f.total += base + iva; f.n++; cats.set(cat, f); };
  for (const g of gs) {
    const ls = (g.lineas || []).filter((l) => l.obra_id === obraId);
    if (!ls.length) continue;
    let base = 0, iva = 0;
    for (const l of ls) {
      const b = Number(l.importe) || 0, i = Number(g.base) ? (Number(g.iva) || 0) * b / Number(g.base) : 0;
      sumar(l.categoria || 'otro', b, i); base += b; iva += i;
    }
    docs.push({ id: g.id, fecha: g.fecha, proveedor: nom(g.tercero_id) || g.concepto || g.nota || DOC_TIPOS[g.doc_tipo] || '', base: r2(base), total: r2(base + iva),
      faltaFactura: g.estado === 'pendiente_factura', drive_url: g.drive_url || '', banco: (g.conc || []).length > 0 });
  }
  for (const m of movs) {
    if (m.obra_id !== obraId || m.estado !== 'clasificado' || !PAGO_DE_GASTO.includes(m.tipo) || conc.has(m.id)) continue;
    const total = -Number(m.importe) || 0, b = m.base != null ? Math.sign(total) * Math.abs(Number(m.base)) : total;
    const cat = m.tipo === 'material' || m.tipo === 'subcontrata' ? m.tipo : 'otro';
    sumar(cat, b, total - b);
    docs.push({ id: m.id, fecha: m.f_operacion, proveedor: nom(m.tercero_id) || m.concepto || '', base: r2(b), total: r2(total), faltaFactura: !m.factura_id, drive_url: '', banco: true });
  }
  const venta = Number(margen && margen.venta_presupuestada) || 0, previsto = Number(margen && margen.coste_previsto) || 0;
  const cobrado = r2(movs.filter((m) => m.obra_id === obraId && m.estado === 'clasificado' && m.tipo === 'cobro_cliente').reduce((a, m) => a + (Number(m.importe) || 0), 0));
  const categorias = [...cats.values()].map((f) => ({ ...f, base: r2(f.base), iva: r2(f.iva), total: r2(f.total), pct: previsto ? r2(100 * f.base / previsto) : null }))
    .sort((a, b) => b.base - a.base);
  const coste = r2(categorias.reduce((a, f) => a + f.base, 0));
  const ingreso = venta || cobrado;
  return { venta, previsto, cobrado, categorias, coste, costeIva: r2(categorias.reduce((a, f) => a + f.iva, 0)),
    margen: ingreso ? r2(ingreso - coste) : null, margenSobre: venta ? 'venta' : (cobrado ? 'cobrado' : ''),
    docs: docs.sort((a, b) => (a.fecha < b.fecha ? 1 : a.fecha > b.fecha ? -1 : 0)) };
}
