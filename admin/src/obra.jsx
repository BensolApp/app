// Ficha de obra por pestañas (X4, BEN-SIS-MEM-008) con el presupuesto de obra y las
// certificaciones (X5, MEM-009). Ruta: #/obra/<id>/<pestaña>. Solo Administración (RLS).
// Lo emitido no se edita nunca (regla 7): se regulariza en la certificación siguiente.
import { useEffect, useMemo, useState } from 'preact/hooks';
import { createPortal } from 'preact/compat';
import { supabase, leer, leerTodo, MARCA, esAdmin, puede, veCostes, espacioMedicion } from './datos.js';
import { eur, fecha, pct, num, nombreObra, codigoObra, porId, hoyIso, mesTxt, trimestre } from './util.js';
import { Dato, Campo, Esqueleto, Dividido, Visor, urlVisor, EnlaceDrive, useTeclas, Kpi, Estado, Vacio, TextoConEnlaces } from './comun.jsx';
import { TablaPro } from './tablapro.jsx';
import { Lineas } from './grafico.jsx';
import { Gantt } from './planificacion.jsx';
import { Hoja, numEs } from './hoja.jsx';
import { CosteObraPersonas } from './coste-hora.jsx';
import { importe, pendiente, descartada, precioTxt, certificadoTxt, aprobacionTxt, sinDescartadas } from './partida-estado.js';

export const PESTANAS = [['resumen', 'Resumen'], ['presupuesto', 'Presupuesto'], ['coste', 'Coste'], ['mano-obra', 'Mano de obra'], ['compras', 'Compras y gastos'], ['certificaciones', 'Certificaciones'], ['planificacion', 'Planificación'], ['documentos', 'Documentos'], ['historial', 'Historial']];
const CLASE = { adicional: 'AD', contradictorio: 'PC' };
const n = (x) => (x == null || x === '' ? null : Number(x));
const vigente = (p) => p.clase === 'contrato' || (p.aprobado && (p.clase === 'adicional' || (p.clase === 'contradictorio' && !p.sustituye_id)));
const msg = (e) => (e && e.message) || String(e);
const r2 = (x) => Math.round(x * 100) / 100;

// ---------- Hojas (R4, MEM-015): filas por capítulo con subtotal y fila de total ----------
const f3 = (p) => (p.value == null ? '' : num(p.value, 3));
const fe = (p) => (p.value == null ? '' : eur(p.value));
const fp = (p) => (p.value == null ? '' : pct(Math.round(p.value * 10) / 10));
// a la derecha sin el tipo «rightAligned» (traería el editor numérico, que no admite la coma)
const NUM = { width: 96, der: true };
const porCapitulo = (partidas, fila, sumas) => {
  const filas = [];
  const total = { id: 'total', _total: true, resumen: 'Total' };
  sumas.forEach((k) => (total[k] = 0));
  let sub = null;
  for (const p of partidas) {
    if (!sub || sub.cap !== p.capitulo) {
      sub = { id: 's:' + p.capitulo, _tipo: 'sub', cap: p.capitulo, resumen: 'Total ' + p.capitulo };
      sumas.forEach((k) => (sub[k] = 0));
      filas.push({ id: 'c:' + p.capitulo, _tipo: 'cap', resumen: p.capitulo }, sub);
    }
    const r = fila(p);
    sumas.forEach((k) => { sub[k] = r2(sub[k] + (r[k] || 0)); total[k] = r2(total[k] + (r[k] || 0)); });
    filas.splice(filas.length - 1, 0, r);
  }
  return { filas, total };
};

// Partidas descartadas (de una obra o de todas), con su precio: no cuentan como pendientes ni como «sin importe»
export async function leerDescartadas(obra) {
  const de = (q) => (obra ? q.eq('obra_id', obra) : q);
  const ps = await leerTodo(() => de(supabase.from('obra_partidas').select('id,obra_id,clase,aprobado,medicion,certificado_estado').eq('certificado_estado', 'descartada')).order('id'));
  if (!ps.length) return ps;
  const pr = new Map((await leerTodo(() => supabase.from('obra_partidas_precios').select('id,precio').in('id', ps.map((p) => p.id)).order('id'))).map((x) => [x.id, x.precio]));
  return ps.map((p) => ({ ...p, precio: pr.get(p.id) }));
}
export const conDescartadas = (obras, ds) => obras.map((o) => sinDescartadas(o, ds.filter((p) => p.obra_id === o.obra_id)));

// Presupuesto (solo lectura): importe solo de lo vigente. Certificado y Aprobación solo salen si la obra los usa.
const COLS_PRES = [
  { field: 'codigo', headerName: 'Código', width: 80 },
  { field: 'resumen', headerName: 'Resumen', flex: 1, minWidth: 170, tooltipField: 'resumen', colSpan: (p) => (p.data._tipo ? 5 : 1) },
  { field: 'clase_txt', headerName: 'Clase', width: 84 },
  { field: 'unidad', headerName: 'Ud', width: 52 },
  { field: 'medicion', headerName: 'Medición', ...NUM, valueFormatter: f3 },
  { field: 'precio_txt', headerName: 'Precio', ...NUM, cellClass: (p) => (p.data.precio === null && !p.data.descartada ? 'hoja-aviso' : '') },
  { field: 'importe', headerName: 'Importe', ...NUM, width: 120, valueFormatter: fe, cellClass: (p) => (p.data.vigente === false ? 'hoja-gris' : '') },
  { field: 'certificado', headerName: 'Certificado', width: 162 },
  { field: 'aprobacion', headerName: 'Aprobación', width: 172, cellClass: (p) => (p.data.pendiente ? 'hoja-aviso' : '') },
  { field: 'objetivo', headerName: 'Coste objetivo', ...NUM, width: 120, valueFormatter: fe },
  { field: 'margen', headerName: 'Margen', ...NUM, width: 86, valueFormatter: fp },
];
const filasPres = (partidas) => porCapitulo(partidas, (x) => ({
  id: x.id, codigo: x.codigo, resumen: x.resumen, unidad: x.unidad, medicion: n(x.medicion), precio: x.precio, precio_txt: precioTxt(x),
  clase_txt: CLASE[x.clase] || 'Contrato', certificado: (certificadoTxt(x) || [])[1] || '', aprobacion: (aprobacionTxt(x) || [])[1] || '',
  pendiente: pendiente(x), descartada: descartada(x), vigente: vigente(x),
  importe: vigente(x) ? importe(x) : null, objetivo: vigente(x) && x.coste_objetivo != null ? r2((n(x.medicion) || 0) * n(x.coste_objetivo)) : null,
  margen: n(x.precio) && x.coste_objetivo != null ? (100 * (n(x.precio) - n(x.coste_objetivo))) / n(x.precio) : null,
}), ['importe', 'objetivo']);

// Certificación: cantidad (o %) a origen por partida, frente a la certificación anterior
const colsCert = (editable) => [
  { field: 'codigo', headerName: 'Código', width: 72, pinned: 'left' },
  { field: 'resumen', headerName: 'Partida', flex: 1, minWidth: 160, tooltipField: 'resumen', colSpan: (p) => (p.data._tipo ? 5 : 1) },
  { field: 'unidad', headerName: 'Ud', width: 48 },
  { field: 'medicion', headerName: 'Medición', ...NUM, valueFormatter: f3 },
  { field: 'precio', headerName: 'Precio', ...NUM, valueFormatter: fe },
  { field: 'ant', headerName: 'Anterior', ...NUM, valueFormatter: f3 },
  { field: 'cant', headerName: 'A origen', ...NUM, valueFormatter: f3, editable, cellClass: (p) => (p.data.exceso ? 'hoja-exceso' : '') },
  { field: 'pct', headerName: '% a origen', ...NUM, valueFormatter: fp, editable: editable && ((p) => !!p.data.medicion), cellClass: (p) => (p.data.exceso ? 'hoja-exceso' : '') },
  { field: 'mes', headerName: 'Este mes', ...NUM, valueFormatter: f3, cellClass: (p) => (p.value < 0 ? 'hoja-neg' : '') },
  { field: 'imp_mes', headerName: 'Importe mes', ...NUM, width: 112, valueFormatter: fe, cellClass: (p) => (p.value < 0 ? 'hoja-neg' : '') },
  { field: 'imp_origen', headerName: 'Importe a origen', ...NUM, width: 120, valueFormatter: fe },
];
// cant / antes: Map partida → cantidad a origen (esta y la anterior); precio: el de la línea si ya existe
const filasCert = (partidas, cant, antes, precioDe = (p) => n(p.precio)) => porCapitulo(partidas, (p) => {
  const q = cant.has(p.id) ? cant.get(p.id) : null;
  const a = antes.has(p.id) ? antes.get(p.id) : null;
  const pr = precioDe(p) || 0;
  const med = n(p.medicion);
  const io = q == null ? 0 : r2(q * pr), ia = a == null ? 0 : r2(a * pr);
  return {
    id: p.id, codigo: p.codigo, resumen: p.resumen, unidad: p.unidad, medicion: med, precio: precioDe(p), ant: a, cant: q,
    pct: med && q != null ? (100 * q) / med : null, mes: q == null && a == null ? null : (q || 0) - (a || 0),
    imp_mes: r2(io - ia), imp_origen: io, exceso: med != null && q != null && q > med + 1e-9,
  };
}, ['imp_mes', 'imp_origen']);
const COLS_CERT_ED = colsCert(true), COLS_CERT_LEC = colsCert(false);
const mapaCant = (lineas) => new Map(lineas.map((l) => [l.partida_id, n(l.cantidad_origen)]));

// Presupuesto de la obra: capítulos, partidas (sin precio) y precios (vista solo para quien ve costes)
async function cargarPresupuesto(obra) {
  const [caps, partidas, precios] = await Promise.all([
    leer(supabase.from('obra_capitulos').select('id,nombre,orden').eq('obra_id', obra).order('orden')),
    leer(supabase.from('obra_partidas').select('id,capitulo_id,codigo,resumen,unidad,medicion,orden,clase,aprobado,aprobado_ref,sustituye_id,certificado_estado').eq('obra_id', obra).order('orden')),
    leer(supabase.from('obra_partidas_precios').select('id,precio,coste_objetivo').eq('obra_id', obra)),
  ]);
  const pr = new Map(precios.map((p) => [p.id, p]));
  const cap = new Map(caps.map((c) => [c.id, c]));
  return {
    caps,
    partidas: partidas.map((p) => ({ ...p, ...(pr.get(p.id) || {}), capitulo: (cap.get(p.capitulo_id) || {}).nombre || 'Sin capítulo', cap_orden: (cap.get(p.capitulo_id) || {}).orden ?? 1e6 }))
      .sort((a, b) => a.cap_orden - b.cap_orden || (a.orden ?? 0) - (b.orden ?? 0)),
  };
}

// #/obra sin id: lista de obras con su economía (R3: KPIs de cartera, encargado, avance y avisos)
const EN_MARCHA = ['planificada', 'en_curso'];
export function Obras({ base }) {
  const [filas, setFilas] = useState(null);
  const [sel, setSel] = useState(null);
  const [aviso, setAviso] = useState('');
  const [estado, setEstado] = useState('marcha');
  const admin = esAdmin();
  useEffect(() => {
    Promise.all([
      // P1: v_obra_margen es solo de Administración (filtra con es_admin): sin ella, la lista sale de las obras visibles
      admin ? leer(supabase.from('v_obra_margen').select('*').eq('marca', MARCA).order('numero', { ascending: false }))
        : Promise.resolve(base.obras.filter((o) => !o.marca || o.marca === MARCA).map((o) => ({ obra_id: o.id, numero: o.numero, codigo: codigoObra(o), nombre: o.nombre, cliente: o.cliente, estado: o.estado }))),
      leer(supabase.from('obra_empleados').select('obra_id,empleado_id,principal')).catch(() => []),
      admin ? leerDescartadas().catch((e) => { setAviso('Partidas descartadas: ' + msg(e)); return []; }) : [],
    ]).then(([r, eq, ds]) => setFilas(conDescartadas(r, ds).map((o) => ({ ...o, id: o.obra_id, poblacion: (porId(base.obras, o.obra_id) || {}).poblacion || '', jefe: jefeDeObra(eq.filter((x) => x.obra_id === o.obra_id), base.empleados) }))))
      .catch((e) => { setFilas([]); setAviso(msg(e)); });
  }, []);
  const ver = useMemo(() => (filas ? filas.filter((o) => !estado || (estado === 'marcha' ? EN_MARCHA.includes(o.estado) : o.estado === estado)) : null), [filas, estado]);
  useTeclas({ enter: () => sel && (location.hash = `#/obra/${sel}`) }, [sel]);
  // KPIs de cartera: siempre sobre las obras en marcha (planificadas y en curso), como en el Panel
  const viva = (filas || []).filter((o) => EN_MARCHA.includes(o.estado));
  const s = (k) => viva.reduce((a, o) => a + (n(o[k]) || 0), 0);
  const ingreso = s('ingreso_devengado');
  const margen = ingreso ? (100 * s('margen_devengado')) / ingreso : null;
  const bajos = viva.filter((o) => n(o.ingreso_devengado) > 0 && n(o.margen_devengado_pct) < 10);
  return (
    <>
      <header class="cab">
        <div><h1>Obras</h1><span class="sub">{admin ? 'Venta, coste y margen de cada obra.' : 'Obras de BENSOL.'} Elige una para ver su ficha.</span></div>
        <div class="cab-acc">
          {puede('planificacion') && <a class="btn btn-sec btn-peq" href="#/planificacion/gantt">Gantt de obras</a>}
          <a class="btn btn-sec btn-peq escribe" href="/" title="Las obras se dan de alta en la app (Obras › Nueva obra)">Nueva obra en la app</a>
          {puede('certificaciones') && <a class="btn btn-pri btn-peq" href="#/certificaciones">Certificaciones</a>}
        </div>
      </header>
      {aviso && <div class="aviso aviso-error">{aviso}</div>}
      {espacioMedicion.nombre && <p>Obra aparte, fuera de estos totales: <a href="#/medicion/avance"><b>{espacioMedicion.nombre}</b></a></p>}
      {!admin ? null : !filas ? <Esqueleto n={2} /> : (
        <div class="tarjetas">
          <Kpi e="Cartera viva" v={eur(s('venta_presupuestada'))} nota={`${viva.length} ${viva.length === 1 ? 'obra' : 'obras'} en marcha`} />
          <Kpi e="Certificado a origen" v={eur(s('certificado'))} nota={s('venta_presupuestada') ? `${pct((100 * s('certificado')) / s('venta_presupuestada'))} de la cartera` : ''} />
          <Kpi href="#/certificaciones" e="Pendiente de certificar" v={eur(s('pendiente_certificar'))} nota="venta vigente menos lo certificado" />
          <Kpi e="Gastado" v={eur(s('gastado'))} nota={s('gastado') ? `mano de obra ${pct((100 * s('coste_mano_obra_real')) / s('gastado'))}` : ''} />
          <Kpi e="Margen medio devengado" v={margen == null ? <span class="sub">—</span> : pct(margen)} falta={margen != null && margen < 0} aviso={bajos.length > 0}
            nota={bajos.length ? `${bajos.length} ${bajos.length === 1 ? 'obra' : 'obras'} por debajo del 10 %: ${bajos.slice(0, 3).map((o) => o.codigo).join(' · ')}${bajos.length > 3 ? '…' : ''}` : 'ninguna obra por debajo del 10 %'} />
        </div>
      )}
      <div class="filtros"><div class="segmentos">{[['marcha', 'En marcha'], ['cerrada', 'Cerradas'], ['', 'Todas']].map(([k, t]) => <button class={estado === k ? 'on' : ''} onClick={() => setEstado(k)}>{t}</button>)}</div></div>
      <TablaPro id="obras" filas={ver} sel={sel} onSel={setSel} vacio="No hay obras con este filtro." filtros={{ estado }} ponFiltros={(x) => setEstado(x.estado ?? 'marcha')}
        marcar chips={estado ? [{ t: `Estado: ${estado === 'marcha' ? 'en marcha' : estadoObra(estado)[0].toLowerCase()}`, quitar: () => setEstado('') }] : []}
        pie={<>{(ver || []).length} obras · <kbd>Intro</kbd> abrir la ficha</>}
        cols={[
          { id: 'obra', t: 'Obra', f: (o) => <a class="trunc enlace-obra" href={`#/obra/${o.obra_id}`} title={`${o.codigo} · ${o.nombre}`}>{o.codigo} · {o.nombre}</a>, v: (o) => o.codigo },
          { id: 'cliente', t: 'Cliente', f: (o) => <div class="trunc">{o.cliente}</div>, v: (o) => o.cliente, oculta: true, cls: 'c-ancha' },
          { id: 'poblacion', t: 'Población', f: (o) => <div class="trunc">{o.poblacion}</div>, v: (o) => o.poblacion, agrupar: true, oculta: true },
          { id: 'jefe', t: 'Encargado', f: (o) => <div class="trunc">{o.jefe || <span class="sub">—</span>}</div>, v: (o) => o.jefe, agrupar: true, cls: 'c-media' },
          { id: 'estado', t: 'Estado', f: (o) => <EstadoObra e={o.estado} />, v: (o) => estadoObra(o.estado)[0], cls: 'c-estado', agrupar: true },
          ...(admin ? [] : [{ id: 'direccion', t: 'Dirección', f: (o) => <div class="trunc">{(porId(base.obras, o.obra_id) || {}).direccion}</div>, v: (o) => (porId(base.obras, o.obra_id) || {}).direccion, cls: 'c-ancha' }]),
        ].concat(!admin ? [] : [
          { id: 'venta', t: 'Venta vigente', f: (o) => eur(o.venta_presupuestada), v: (o) => n(o.venta_presupuestada), cls: 'num c-imp', suma: true },
          { id: 'cert', t: 'Certificado', f: (o) => eur(o.certificado), v: (o) => n(o.certificado), cls: 'num c-imp', suma: true },
          { id: 'avance', t: 'Avance', f: (o) => <Avance p={avanceCert(o)} />, v: avanceCert, cls: 'c-avance' },
          { id: 'gastado', t: 'Gastado', f: (o) => eur(o.gastado), v: (o) => n(o.gastado), cls: 'num c-imp', suma: true, oculta: true, coste: true },
          { id: 'mdev', t: 'Margen devengado', f: (o) => <span class={perdidas(o) ? 'falta' : ''}>{pct(o.margen_devengado_pct)}</span>, v: (o) => n(o.margen_devengado_pct), cls: 'num c-numero', coste: true },
          { id: 'avisos', t: 'Avisos', f: (o) => <span class="avisos"><Avisos m={o} corto /></span>, v: (o) => textoAvisos(o), cls: 'c-avisos', coste: true },
        ])} />
    </>
  );
}

// Encargado: el principal asignado; si no hay, los encargados asignados a la obra.
const jefeDeObra = (asig, empleados) => {
  const nom = (x) => { const e = porId(empleados, x.empleado_id); return e ? e.nombre_completo || e.nombre : null; };
  const pri = asig.filter((x) => x.principal).map(nom).filter(Boolean);
  if (pri.length) return pri.join(', ');
  return asig.filter((x) => (porId(empleados, x.empleado_id) || {}).rol === 'jefe').map(nom).filter(Boolean).join(', ');
};
// Avance económico: certificado frente a venta vigente
const avanceCert = (o) => (n(o.venta_presupuestada) > 0 ? Math.min(100, (100 * (n(o.certificado) || 0)) / n(o.venta_presupuestada)) : null);
const Avance = ({ p }) => (p == null ? <span class="sub">—</span> : <span class="avance" title={`Certificado ${pct(p)} de la venta`}><i><b style={{ width: p + '%' }} /></i>{pct(Math.round(p))}</span>);

// Estado de obra en texto (nunca el código interno) con su color
const ESTADO_OBRA = { planificada: ['Planificada', 'in'], en_curso: ['En curso', 'ok'], cerrada: ['Cerrada', 'gr'] };
const estadoObra = (e) => ESTADO_OBRA[e] || [String(e || '—').replace(/_/g, ' '), 'gr'];
export const EstadoObra = ({ e }) => { const [t, tono] = estadoObra(e); return <Estado tono={tono}>{t}</Estado>; };
// Certificación: estado en texto (nunca el código interno). Emitida con factura: «Facturada».
const ESTADO_CERT = { borrador: ['Borrador', 'av'], emitida: ['Emitida', 'in'], anulada: ['Anulada', 'gr'] };
const estadoCert = (e, facturada) => (facturada && e === 'emitida' ? ['Facturada', 'ok'] : ESTADO_CERT[e] || [String(e || '—').replace(/_/g, ' '), 'gr']);
const EstadoCert = ({ e, facturada }) => { const [t, tono] = estadoCert(e, facturada); return <Estado tono={tono}>{t}</Estado>; };

// Pérdidas solo si ya hay ingreso devengado (sin certificar, el gasto aún no es pérdida)
const perdidas = (m) => n(m.ingreso_devengado) > 0 && n(m.margen_devengado) < 0;
const Avisos = ({ m, corto }) => (
  <>
    {perdidas(m) && <span class="chip chip-ko">pérdidas{corto ? '' : ` · ${eur(m.margen_devengado)}`}</span>}
    {n(m.dias_sin_coste) > 0 && <span class="chip chip-aviso" title={`${m.dias_sin_coste} días con horas sin coste por hora`}>sin coste/h · {m.dias_sin_coste} d</span>}
    {m.mano_obra_completa === false && !(n(m.dias_sin_coste) > 0) && <span class="chip chip-aviso">mano de obra incompleta{corto ? '' : ` (${num(m.horas_sin_coste, 1)} h sin coste/hora)`}</span>}
    {Number(m.pendiente_aprobar) > 0 && <span class="chip chip-aviso" title={`Falta la aprobación escrita de ${eur(m.pendiente_aprobar)} en AD/PC`}>AD/PC sin aprobación{corto ? '' : ` escrita · ${eur(m.pendiente_aprobar)}`}</span>}
    {Number(m.partidas_sin_importe) > 0 && <span class="chip chip-aviso" title="Partidas sin precio o sin medición">{m.partidas_sin_importe} sin importe</span>}
  </>
);
const textoAvisos = (m) => [perdidas(m) && 'pérdidas', n(m.dias_sin_coste) > 0 && 'sin coste/h', m.mano_obra_completa === false && 'mano de obra incompleta', Number(m.pendiente_aprobar) > 0 && 'AD/PC sin aprobación', Number(m.partidas_sin_importe) > 0 && 'sin importe'].filter(Boolean).join(' ');

// Cabecera de ERP de la ficha (R3): datos, avance, 6 cifras, acciones y pestañas con contador.
const H = { count: 'exact', head: true };
const contar = async (q) => { const { count, error } = await q; if (error) throw error; return count ?? 0; };
// P1: pestañas según permisos. Coste, mano de obra y compras son costes; el historial (auditoría), solo Administración.
const PEST_PERMISO = { coste: () => veCostes(), 'mano-obra': () => veCostes(), compras: () => veCostes() && puede('facturas'), certificaciones: () => puede('certificaciones'), planificacion: () => puede('planificacion') || puede('obras'), historial: () => esAdmin() };
const pestanaVisible = (k) => !PEST_PERMISO[k] || PEST_PERMISO[k]();
export function Obra({ base, id, pestana }) {
  const tab = PESTANAS.some(([k]) => k === pestana) ? pestana : 'resumen';
  const admin = esAdmin();
  const [m, setM] = useState(null);
  const [cab, setCab] = useState(null);   // fases, equipo y contadores de pestañas
  const [aviso, setAviso] = useState('');
  const [vuelta, setVuelta] = useState(0);   // recargar tras una acción
  const [cond, setCond] = useState(null);    // { fila }: condiciones de facturación y aviso de la obra (solo Administración)
  const [verCond, setVerCond] = useState(false);
  const obra = porId(base.obras, id);
  const sumarAviso = (t) => setAviso((a) => [a, t].filter(Boolean).join(' · '));
  const cargarCond = () => { if (admin) leer(supabase.from('obra_condiciones_factura').select('*').eq('obra_id', id).eq('marca', MARCA).maybeSingle()).then((fila) => setCond({ fila })).catch((e) => sumarAviso('No se pudo leer el aviso de la obra: ' + msg(e))); };
  useEffect(cargarCond, [id]);
  useEffect(() => {
    setM(null);
    Promise.all([
      admin ? leer(supabase.from('v_obra_margen').select('*').eq('obra_id', id).maybeSingle()) : null,
      admin ? leer(supabase.rpc('obra_venta', { p_marca: MARCA }).eq('obra_id', id).maybeSingle()) : null,
      admin ? leerDescartadas(id).catch((e) => { sumarAviso('Partidas descartadas: ' + msg(e)); return []; }) : [],
    ]).then(([mg, v, ds]) => setM({ ...sinDescartadas(mg || {}, ds), venta: sinDescartadas(v || {}, ds) })).catch((e) => { sumarAviso(msg(e)); setM({ venta: {} }); });
    Promise.all([
      leer(supabase.from('obra_fases').select('id,pct,no_aplica,inicio,fin').eq('obra_id', id)).catch(() => []),
      leer(supabase.from('obra_empleados').select('empleado_id,principal').eq('obra_id', id)).catch(() => []),
      contar(supabase.from('obra_partidas').select('id', H).eq('obra_id', id)).catch(() => null),
      contar(supabase.from('teso_gasto_lineas').select('id, gasto:teso_gastos!inner(marca)', H).eq('obra_id', id).eq('gasto.marca', MARCA)).catch(() => null),
      contar(supabase.from('certificaciones').select('id', H).eq('obra_id', id).eq('marca', MARCA)).catch(() => null),
      contar(supabase.from('obra_documentos').select('id', H).eq('obra_id', id)).catch(() => null),
    ]).then(([fases, eq, np, nc, ncert, nd]) => {
      const fs = fases.filter((f) => !f.no_aplica);
      setCab({ fases: fs, jefe: jefeDeObra(eq, base.empleados), n: { presupuesto: np, compras: nc, certificaciones: ncert, planificacion: fs.length, documentos: nd } });
    }).catch(() => setCab({ fases: [], jefe: '', n: {} }));
  }, [id, vuelta]);
  const recargar = () => setVuelta((x) => x + 1);
  if (!obra) return <div class="vacio">No se encuentra la obra (o no es de BENSOL). <a href="#/obra">Ver obras</a></div>;
  const fs = (cab && cab.fases) || [];
  const ini = fs.map((f) => f.inicio).filter(Boolean).sort()[0];
  const fin = fs.map((f) => f.fin).filter(Boolean).sort().pop();
  const fisico = fs.length ? fs.reduce((a, f) => a + (n(f.pct) || 0), 0) / fs.length : null;
  return (
    <div class="obra">
      <div class="ficha-cab">
        <header class="cab cab-obra"><h1>{nombreObra(obra)}</h1><EstadoObra e={obra.estado} />
          <div class="cab-acc">
            {pestanaVisible('compras') && <a class="btn btn-sec btn-peq" href={`#/compras/gastos/obra=${id}`}>Gastos de la obra</a>}
            {cond && <button class="btn btn-sec btn-peq escribe" aria-expanded={verCond} onClick={() => setVerCond(!verCond)}>Condiciones y aviso</button>}
            <a class="btn btn-pri btn-peq escribe" href={`#/obra/${id}/certificaciones`}>Nueva certificación</a>
          </div>
        </header>
        {cond && cond.fila && cond.fila.aviso && <div class="aviso sin-red aviso-obra" role="note"><b>Aviso de la obra:</b> {cond.fila.aviso}</div>}
        {verCond && <Condiciones obra={id} k={{ ...(cond.fila || {}), regimen: (cond.fila || {}).regimen_iva }} nueva={!cond.fila} hecho={() => { setVerCond(false); cargarCond(); }} cerrar={() => setVerCond(false)} />}
        <div class="meta">
          {obra.cliente && <span>Cliente <b>{obra.cliente}</b></span>}
          {obra.poblacion && <span>Población <b>{obra.poblacion}</b></span>}
          {cab && cab.jefe && <span>Encargado <b>{cab.jefe}</b></span>}
          {(ini || fin) && <span>Plazo <b>{fecha(ini) || '…'} → {fecha(fin) || '…'}</b></span>}
          {fisico != null && <span>Avance físico <b>{pct(Math.round(fisico))}</b></span>}
        </div>
        {!admin ? null : m ? <Cifras m={m} /> : <Esqueleto n={2} />}
        <nav class="pestanas pestanas-obra">{PESTANAS.filter(([k]) => pestanaVisible(k)).map(([k, t]) => {
          const c = cab && cab.n[k];
          return <a href={`#/obra/${id}/${k}`} class={tab === k ? 'on' : ''} aria-current={tab === k ? 'page' : undefined}>{t}{c != null && <span class="cuenta" aria-label={`(${c})`}>{c}</span>}</a>;
        })}</nav>
      </div>
      {aviso && <div class="aviso aviso-error">{aviso}</div>}
      {!m ? <Esqueleto />
        : !pestanaVisible(tab) ? <div class="vacio sin-acceso" role="alert"><h1>Sin acceso a este módulo</h1><p class="sub">Esta pestaña necesita otro permiso.</p></div>
        : tab === 'resumen' && !admin ? <ResumenLectura obra={obra} cab={cab} />
        : tab === 'resumen' ? <Resumen id={id} m={m} base={base} />
        : tab === 'presupuesto' ? <Presupuesto id={id} m={m} recargar={recargar} />
        : tab === 'coste' ? <Coste id={id} />
        : tab === 'mano-obra' ? <ManoObra id={id} m={m} />
        : tab === 'compras' ? <Compras id={id} base={base} />
        : tab === 'planificacion' ? <Gantt base={base} obra={id} />
        : tab === 'documentos' ? <Documentos id={id} />
        : tab === 'historial' ? <Historial id={id} base={base} />
        : <Certificaciones id={id} m={m} recargar={recargar} cargarCond={cargarCond} />}
    </div>
  );
}

// Barra de avance (certificado frente a venta) y las 6 cifras de la obra
function Cifras({ m }) {
  const v = m.venta || {};
  const venta = n(v.venta_vigente) ?? n(m.venta_presupuestada) ?? 0;
  const cert = n(m.certificado) || 0;
  const avance = venta > 0 ? Math.min(100, (100 * cert) / venta) : 0;
  const desv = n(m.desviacion);
  return (
    <>
      <div class="barra-avance" role="img" aria-label={`Certificado ${Math.round(avance)} % de la venta`}><div style={{ width: avance + '%' }} /><span>Certificado frente a venta: {pct(avance)}</span></div>
      <dl class="cifras">
        <div><dt>Venta vigente</dt><dd>{eur(venta)}</dd></div>
        <div><dt>Certificado</dt><dd>{eur(m.certificado)}</dd></div>
        <div><dt>Pendiente de certificar</dt><dd>{eur(m.pendiente_certificar)}</dd></div>
        <div><dt>Gastado</dt><dd>{eur(m.gastado)}</dd></div>
        <div><dt>Margen devengado</dt><dd class={perdidas(m) ? 'falta' : ''}>{pct(m.margen_devengado_pct)} <small>{eur(m.margen_devengado)}</small></dd></div>
        <div title="Gastado menos coste previsto de toda la obra"><dt>Gastado − coste previsto</dt><dd class={desv > 0 ? 'falta' : ''}>{desv == null ? '—' : (desv > 0 ? '+' : '') + eur(desv)}</dd></div>
      </dl>
    </>
  );
}

// P1: resumen sin administración (la economía de la obra es solo de Administración): datos de la obra y fases.
function ResumenLectura({ obra, cab }) {
  const fs = (cab && cab.fases) || [];
  return (
    <div class="obra-cuerpo">
      <h2>Datos de la obra</h2>
      <table class="mini economia"><tbody>
        <tr><td>Cliente</td><td>{obra.cliente || '—'}</td></tr>
        <tr><td>Dirección</td><td>{[obra.direccion, obra.poblacion].filter(Boolean).join(', ') || '—'}</td></tr>
        <tr><td>Estado</td><td><EstadoObra e={obra.estado} /></td></tr>
        <tr><td>Fases</td><td>{fs.length ? `${fs.length} · avance físico ${pct(Math.round(fs.reduce((a, f) => a + (n(f.pct) || 0), 0) / fs.length))}` : 'Sin fases'}</td></tr>
      </tbody></table>
    </div>
  );
}

// ---------- Resumen ----------
// Curva de «gastado»: termina SIEMPRE en v_obra_margen.gastado (el dato de la tarjeta). Se reparte
// por mes lo que tiene fecha (mano de obra real, líneas de gasto de tesorería y facturas recibidas
// sin gasto) y lo que no tiene fecha en el cliente (materiales de partes, horas extra…) se suma al
// último mes, con su aviso.
function Resumen({ id, m, base }) {
  const v = m.venta || {};
  const venta = n(v.venta_vigente) ?? n(m.venta_presupuestada) ?? 0;
  const [serie, setSerie] = useState(null);
  const [caps, setCaps] = useState(null);
  useEffect(() => { cargarCoste(id).then(setCaps).catch(() => setCaps([])); }, [id]);
  // Garantía retenida (v_obra_garantia, etapa191): solo informa, no suma a lo exigible. Sin la vista, no sale.
  const [gar, setGar] = useState(0);
  useEffect(() => {
    leer(supabase.from('v_obra_garantia').select('pendiente_facturar').eq('obra_id', id).eq('marca', MARCA))
      .then((r) => setGar(r.reduce((a, x) => a + (Number(x.pendiente_facturar) || 0), 0))).catch(() => setGar(0));
  }, [id]);
  useEffect(() => {
    Promise.all([
      leer(supabase.from('certificaciones').select('fecha,importe_actual,estado').eq('obra_id', id).eq('estado', 'emitida')),
      leer(supabase.from('teso_gasto_lineas').select('importe, gasto:teso_gastos!inner(fecha,marca)').eq('obra_id', id).eq('gasto.marca', MARCA)),
      leer(supabase.from('v_obra_mo_prevista_real').select('mes,coste_real').eq('obra_id', id)),
    ]).then(([c, g, mo]) => {
      const mes = (f) => String(f || '').slice(0, 7);
      const conGasto = new Set(base.gastos.filter((x) => x.factura_id).map((x) => x.factura_id));
      const fac = base.facturas.filter((f) => f.obra_id === id && ['revisada', 'pagada'].includes(f.estado) && !conGasto.has(f.id));
      // gasto con fecha: [mes, importe]
      const gf = [
        ...g.map((x) => [mes(x.gasto && x.gasto.fecha), n(x.importe) || 0]),
        ...mo.map((x) => [mes(x.mes), n(x.coste_real) || 0]),
        ...fac.map((f) => [mes(f.fecha), n(f.base) || 0]),
      ].filter(([k, v]) => k && v);
      const total = n(m.gastado) || 0;
      const resto = Math.round((total - gf.reduce((a, [, v]) => a + v, 0)) * 100) / 100;
      const meses = [...new Set([...c.map((x) => mes(x.fecha)), ...gf.map(([k]) => k), ...(Math.abs(resto) >= 0.01 || !gf.length ? [mes(hoyIso())] : [])].filter(Boolean))].sort();
      let ac = 0, ag = 0;
      // Si lo fechado pasa del total (las fuentes por mes no cuadran al céntimo), se escala para que
      // la curva no baje; si no llega, lo que falta se suma al último mes.
      const suma = gf.reduce((a, [, v]) => a + v, 0);
      const k0 = resto < 0 && suma > 0 ? total / suma : 1;
      const gas = meses.map((k) => (ag += k0 * gf.filter(([km]) => km === k).reduce((a, [, v]) => a + v, 0)));
      if (gas.length) gas[gas.length - 1] = total;   // el último punto = el dato de la tarjeta
      setSerie({
        x: meses.map((k) => mesTxt(k + '-01')),
        cert: meses.map((k) => (ac += c.filter((x) => mes(x.fecha) === k).reduce((a, x) => a + (n(x.importe_actual) || 0), 0))),
        gas, resto,
      });
    }).catch(() => setSerie({ x: [], cert: [], gas: [], resto: 0 }));
  }, [id]);
  const real = (c) => c.mo + c.gastos;
  const capsVer = (caps || []).filter((c) => c.objetivo || real(c));
  return (
    <div class="obra-cuerpo resumen-rej">
      <section class="resumen-izq">
        <h2>Coste frente a objetivo, por capítulo <a class="mas" href={`#/obra/${id}/coste`}>Detalle ›</a></h2>
        {!caps ? <Esqueleto n={3} /> : !capsVer.length ? <div class="sub">Sin coste objetivo ni gastos por capítulo.</div> : (
          <div class="tabla-caja"><table class="tabla">
            <thead><tr><th>Capítulo</th><th class="num c-imp">Coste objetivo</th><th class="num c-imp">Real</th><th class="c-avance">Consumido</th></tr></thead>
            <tbody>{capsVer.map((c) => { const p = c.objetivo > 0 ? (100 * real(c)) / c.objetivo : null; return (
              <tr><td><div class="trunc">{c.capitulo}</div></td><td class="num">{eur(c.objetivo)}</td><td class="num">{eur(real(c))}</td>
                <td>{p == null ? <span class="sub">sin objetivo</span> : <span class={'avance' + (p > 100 ? ' pasado' : '')} title={`${pct(p)} del coste objetivo`}><i><b style={{ width: Math.min(100, p) + '%' }} /></i>{pct(Math.round(p))}</span>}</td></tr>
            ); })}</tbody>
          </table></div>
        )}
        <h2>Venta, certificado y gastado acumulados</h2>
        {!serie ? <Esqueleto n={3} /> : <Lineas titulo="Venta, certificado y gastado acumulados por mes" x={serie.x} series={[
          { t: 'Venta vigente', cls: 'g-venta', v: serie.x.map(() => venta) },
          { t: 'Certificado', cls: 'g-cert', v: serie.cert },
          { t: 'Gastado', cls: 'g-gasto', v: serie.gas },
        ]} />}
        {serie && serie.resto >= 0.01 && <p class="sub">El gastado incluye {eur(serie.resto)} sin fecha de mes (materiales de partes, horas extra u otros apuntes): se suman al último mes de la curva.</p>}
        {serie && serie.resto <= -0.01 && <p class="sub">Lo repartido por meses suma {eur(-serie.resto)} más que el gastado de la obra: la curva se ajusta en proporción para terminar en {eur(m.gastado)}.</p>}
      </section>
      <aside class="resumen-der">
        <h2>Alertas de la obra</h2>
        <Alertas id={id} m={m} caps={caps} />
        <h2>Economía</h2>
        <table class="mini economia"><tbody>
          <tr><td>Contrato</td><td class="num">{eur(v.venta_contrato ?? m.venta_contrato)}</td></tr>
          <tr><td>Adicionales (AD) · contradictorios (PC)</td><td class="num">{eur(v.adicionales ?? m.adicionales)} · {eur(v.contradictorios ?? m.contradictorios)}</td></tr>
          <tr><td>Certificaciones</td><td class="num">{m.cert_n || 0}</td></tr>
          <tr><td>Facturado</td><td class="num">{eur(m.facturado)}{Number(m.anticipos) ? ` · anticipos ${eur(m.anticipos)}` : ''}</td></tr>
          {Number(m.facturado_sin_cert) > 0 && <tr><td>Facturado sin certificación</td><td class="num">{eur(m.facturado_sin_cert)}</td></tr>}
          {gar > 0.005 && <tr><td><a href="#/facturacion/retenciones">Garantía retenida · pendiente de facturar al final</a></td><td class="num">{eur(gar)}</td></tr>}
          <tr><td>Mano de obra · material</td><td class="num">{eur(m.coste_mano_obra_real)} · {eur(m.coste_material_real)}</td></tr>
          <tr><td>Coste objetivo</td><td class="num">{eur(v.coste_objetivo ?? m.coste_previsto)}</td></tr>
          <tr><td>Margen previsto</td><td class="num">{eur(m.margen_previsto)}</td></tr>
          <tr><td>Margen real (a hoy)</td><td class={'num' + (Number(m.margen_real) < 0 ? ' falta' : '')}>{eur(m.margen_real)} · {pct(m.margen_real_pct)}</td></tr>
        </tbody></table>
      </aside>
    </div>
  );
}

// Alertas de la obra: texto + color, cada una con su enlace a dónde se arregla
function Alertas({ id, m, caps }) {
  const v = m.venta || {};
  const pend = n(v.pendiente_aprobar ?? m.pendiente_aprobar);
  const sinImp = n(v.partidas_sin_importe ?? m.partidas_sin_importe);
  const al = [];
  if (perdidas(m)) al.push(['ko', `Margen devengado negativo: ${eur(m.margen_devengado)}`, `${pct(m.margen_devengado_pct)} sobre lo devengado`, `#/obra/${id}/coste`]);
  (caps || []).filter((c) => c.objetivo > 0 && c.mo + c.gastos > c.objetivo).forEach((c) => al.push(['ko', `${c.capitulo}: coste ${pct(Math.round((100 * (c.mo + c.gastos)) / c.objetivo))} del objetivo`, `desviación ${eur(c.mo + c.gastos - c.objetivo)}`, `#/obra/${id}/coste`]));
  if (n(m.dias_sin_coste) > 0 || m.mano_obra_completa === false) al.push(['av', `Horas sin coste por hora${n(m.dias_sin_coste) > 0 ? ` en ${m.dias_sin_coste} ${Number(m.dias_sin_coste) === 1 ? 'día' : 'días'}` : ''}`, `${num(m.horas_sin_coste, 1)} h: la mano de obra real sale por debajo`, '#/personal']);
  if (sinImp > 0) al.push(['av', `${sinImp} ${sinImp === 1 ? 'partida' : 'partidas'} sin importe`, 'sin precio o sin medición: no suman a la venta', `#/obra/${id}/presupuesto`]);
  if (pend > 0) al.push(['av', 'AD/PC: falta aprobación escrita', eur(pend), `#/obra/${id}/presupuesto`]);
  if (!al.length) return <div class="sub alertas-ok">Sin alertas.</div>;
  return <ul class="alertas">{al.map(([tono, t, s, h]) => <li class={'al-' + tono}><a href={h}>{t}</a><span class="sub">{s}</span></li>)}</ul>;
}

// ---------- Presupuesto (X5) ----------
function Presupuesto({ id, m, recargar }) {
  const [d, setD] = useState(null);
  const [versiones, setVersiones] = useState([]);
  const [sel, setSel] = useState(null);
  const [aviso, setAviso] = useState('');
  const [hecho, setHecho] = useState('');
  const [congelar, setCongelar] = useState(null);   // motivo que se escribe
  const [busy, setBusy] = useState(false);
  const cargar = () => Promise.all([
    cargarPresupuesto(id),
    leer(supabase.from('obra_presupuesto_versiones').select('id,version,motivo,total_venta,total_coste,partidas,creado_en').eq('obra_id', id).order('version')),
  ]).then(([p, v]) => { setD(p); setVersiones(v); }).catch((e) => { setAviso(msg(e)); setD({ caps: [], partidas: [] }); });
  useEffect(() => { cargar(); }, [id]);
  const filas = d ? d.partidas : null;
  useEffect(() => { if (filas && !filas.some((p) => p.id === sel)) setSel((filas[0] || {}).id || null); }, [filas]);
  const p = porId(filas, sel);
  const total = (filas || []).filter(vigente).reduce((a, x) => a + (importe(x) || 0), 0);
  const hojaP = useMemo(() => filasPres(filas || []), [filas]);
  const conEstados = (filas || []).some((x) => x.clase !== 'contrato' || x.certificado_estado);
  const colsP = COLS_PRES.filter((c) => (veCostes() || !['objetivo', 'margen'].includes(c.field)) && (conEstados || !['certificado', 'aprobacion'].includes(c.field)));
  const hacer = async (fn, ok) => {
    if (!esAdmin()) return;   // P1: sin administración, solo lectura
    setBusy(true); setAviso(''); setHecho('');
    try { const r = await fn(); setHecho(ok(r)); await cargar(); recargar(); } catch (e) { setAviso(msg(e)); }
    setBusy(false);
  };
  const doCongelar = (e) => { e.preventDefault(); if (!congelar.trim()) return; hacer(() => leer(supabase.rpc('obra_presupuesto_congelar', { p_obra: id, p_motivo: congelar.trim() })), (v) => { setCongelar(null); return `Versión R${String(v).padStart(2, '0')} congelada.`; }); };

  return (
    <div class="obra-cuerpo con-hoja">
      <div class="filtros">
        <span><b>Venta vigente {eur(total)}</b> <span class="sub">· {(filas || []).length} partidas{Number(m.venta && m.venta.pendiente_aprobar) ? ` · AD/PC sin aprobación escrita ${eur(m.venta.pendiente_aprobar)}` : ''}</span></span>
        <div class="acciones escribe">
          {congelar == null ? <button class="btn btn-sec btn-peq" disabled={busy || !(filas || []).length} onClick={() => setCongelar('')} title="Guarda una foto del presupuesto (R00, R01…) para comparar">Congelar versión</button> : (
            <form class="tabla-nueva" onSubmit={doCongelar}>
              <input value={congelar} maxLength={200} placeholder="Motivo (p. ej. «línea base», «adicional 3 aprobado»)" aria-label="Motivo de la versión" ref={(el) => el && !el.value && el.focus()} onInput={(e) => setCongelar(e.target.value)} onKeyDown={(e) => e.key === 'Escape' && setCongelar(null)} />
              <button class="btn btn-pri btn-peq" disabled={busy || !congelar.trim()}>Congelar R{String(versiones.length ? versiones[versiones.length - 1].version + 1 : 0).padStart(2, '0')}</button>
              <button type="button" class="btn btn-sec btn-peq" onClick={() => setCongelar(null)}>Cancelar</button>
            </form>
          )}
        </div>
      </div>
      {aviso && <div class="aviso aviso-error">{aviso}</div>}
      {hecho && <div class="aviso aviso-ok" role="status">{hecho}</div>}
      <Dividido>
        <div class="hoja-caja">
          <Hoja key={'p' + conEstados} etiqueta="Presupuesto de la obra (solo lectura)" cols={colsP} filas={hojaP.filas} total={hojaP.total} alSel={setSel} alto csv="presupuesto.csv" />
          {filas && !filas.length && <div class="vacio">La obra no tiene presupuesto cargado (se carga desde la app: Obra › Presupuesto).</div>}
          <div class="pie">{(filas || []).length} partidas · venta vigente <b>{eur(total)}</b><span class="coste"> · coste objetivo {eur((filas || []).filter(vigente).reduce((a, x) => a + (n(x.medicion) || 0) * (n(x.coste_objetivo) || 0), 0))}</span></div>
        </div>
        <aside class="detalle">{p ? <FichaPartida key={p.id} p={p} busy={busy} hacer={hacer} /> : <div class="vacio">Elige una partida.</div>}</aside>
      </Dividido>
      {veCostes() && <Versiones versiones={versiones} actual={filas || []} />}
    </div>
  );
}

function FichaPartida({ p, busy, hacer }) {
  const [obj, setObj] = useState(p.coste_objetivo ?? '');
  const [ref, setRef] = useState('');
  const cert = certificadoTxt(p), apr = aprobacionTxt(p);
  const falta = [n(p.medicion) == null && 'medición', n(p.precio) == null && 'precio'].filter(Boolean).join(' y ');
  const guardarObj = (e) => {
    if (!esAdmin()) return;   // P1: sin administración, solo lectura
    e.preventDefault();
    const v = String(obj).trim() === '' ? null : Number(String(obj).replace(',', '.'));
    if (v != null && !(v >= 0)) return;
    hacer(() => leer(supabase.rpc('partida_coste_objetivo', { p_partida: p.id, p_coste: v })), () => 'Coste objetivo guardado.');
  };
  const aprobar = (e) => { e.preventDefault(); if (!ref.trim()) return; hacer(() => leer(supabase.rpc('partida_aprobar', { p_partida: p.id, p_ref: ref.trim() })), () => `${CLASE[p.clase]} aprobado.`); };
  return (
    <div class="ficha">
      <div class="etq">{p.capitulo} · {p.codigo}</div>
      <div class="concepto">{p.resumen}</div>
      <div class="datos">
        <Dato k="Medición">{num(p.medicion, 3)} {p.unidad}</Dato>
        <Dato k="Precio">{precioTxt(p)}</Dato>
        <Dato k="Importe">{eur(importe(p))}</Dato>
        <Dato k="Clase">{p.clase === 'contrato' ? 'Contrato' : `${CLASE[p.clase]} · ${p.clase}`}</Dato>
        {cert && <Dato k="Certificado"><Estado tono={cert[0]}>{cert[1]}</Estado></Dato>}
        {apr && <Dato k="Aprobación escrita"><Estado tono={apr[0]}>{apr[1]}</Estado></Dato>}
        {p.aprobado_ref && <Dato k="Referencia"><TextoConEnlaces texto={p.aprobado_ref} /></Dato>}
        {!vigente(p) && <Dato k="Venta">No suma a la venta vigente</Dato>}
      </div>
      <form class="escribe coste" onSubmit={guardarObj}>
        <Campo k="Coste objetivo por unidad (€)"><input inputMode="decimal" value={obj} onInput={(e) => setObj(e.target.value)} placeholder="Sin objetivo" /></Campo>
        <div class="acciones"><button class="btn btn-pri" disabled={busy}>Guardar coste objetivo</button><span class="sub">Intro guarda</span></div>
      </form>
      {pendiente(p) && (
        <form class="acciones-bloque escribe" onSubmit={aprobar}>
          <div class="aviso sin-red">Falta la aprobación escrita del {CLASE[p.clase]}: no suma a la venta hasta aprobarlo.</div>
          {falta && <div class="falta">Para aprobarse le falta: {falta}.</div>}
          <Campo k="Referencia de la aprobación (acta, correo, firma…)"><input value={ref} maxLength={200} onInput={(e) => setRef(e.target.value)} /></Campo>
          <div class="acciones"><button class="btn btn-pri" disabled={busy || !ref.trim() || !!falta}>Aprobar {CLASE[p.clase]}</button></div>
        </form>
      )}
    </div>
  );
}

// Comparador de versiones (en el cliente, desde el jsonb de cada versión)
const enVersion = (p) => `${num(p.medicion, 3)} × ${precioTxt(p)}${descartada(p) ? ' · descartada' : pendiente(p) ? ' · falta aprobación escrita' : ''}`;
function Versiones({ versiones, actual }) {
  const [a, setA] = useState('');
  const [b, setB] = useState('actual');
  useEffect(() => { if (versiones.length && a === '') setA(String(versiones[versiones.length - 1].version)); }, [versiones]);
  const lista = (k) => (k === 'actual' ? actual.map((p) => ({ ...p, capitulo: p.capitulo })) : ((versiones.find((v) => String(v.version) === k) || {}).partidas || []));
  const tot = (ps) => ps.filter((p) => vigente({ ...p, sustituye_id: p.sustituye_id || p.sustituye })).reduce((s, p) => s + (importe(p) || 0), 0);
  const cmp = useMemo(() => {
    if (a === '' || !versiones.length) return null;
    const A = new Map(lista(a).map((p) => [p.codigo, p])), B = new Map(lista(b).map((p) => [p.codigo, p]));
    const altas = [...B.values()].filter((p) => !A.has(p.codigo));
    const bajas = [...A.values()].filter((p) => !B.has(p.codigo));
    const cambios = [...B.values()].filter((p) => A.has(p.codigo) && (n(A.get(p.codigo).medicion) !== n(p.medicion) || n(A.get(p.codigo).precio) !== n(p.precio) || !!A.get(p.codigo).aprobado !== !!p.aprobado))
      .map((p) => ({ antes: A.get(p.codigo), ahora: p }));
    return { altas, bajas, cambios, delta: tot(lista(b)) - tot(lista(a)) };
  }, [a, b, versiones, actual]);
  const nom = (k) => (k === 'actual' ? 'Actual' : 'R' + String(k).padStart(2, '0'));
  return (
    <section class="versiones">
      <h2>Versiones</h2>
      {!versiones.length ? <div class="sub">Aún no hay versiones congeladas. «Congelar versión» guarda la primera (R00).</div> : <>
        <div class="filtros">
          <select value={a} onChange={(e) => setA(e.target.value)} aria-label="Versión de partida">{versiones.map((v) => <option value={v.version}>{nom(v.version)} · {fecha(v.creado_en)} · {v.motivo}</option>)}</select>
          <span>frente a</span>
          <select value={b} onChange={(e) => setB(e.target.value)} aria-label="Versión con la que comparar"><option value="actual">Actual (sin congelar)</option>{versiones.map((v) => <option value={v.version}>{nom(v.version)} · {v.motivo}</option>)}</select>
          {cmp && <b>Δ total {cmp.delta >= 0 ? '+' : ''}{eur(cmp.delta)}</b>}
        </div>
        {cmp && (
          <div class="comparador-caja"><table class="mini comparador">
            <thead><tr><th>Cambio</th><th>Código</th><th>Resumen</th><th class="num">{nom(a)}</th><th class="num">{nom(b)}</th></tr></thead>
            <tbody>
              {cmp.altas.map((p) => <tr><td><span class="chip">Alta</span></td><td>{p.codigo}</td><td class="trunc">{p.resumen}</td><td class="num">—</td><td class="num">{enVersion(p)}</td></tr>)}
              {cmp.bajas.map((p) => <tr><td><span class="chip falta">Baja</span></td><td>{p.codigo}</td><td class="trunc">{p.resumen}</td><td class="num">{enVersion(p)}</td><td class="num">—</td></tr>)}
              {cmp.cambios.map(({ antes, ahora }) => <tr><td><span class="chip chip-aviso">Cambio</span></td><td>{ahora.codigo}</td><td class="trunc">{ahora.resumen}</td><td class="num">{enVersion(antes)}</td><td class="num">{enVersion(ahora)}</td></tr>)}
              {!cmp.altas.length && !cmp.bajas.length && !cmp.cambios.length && <tr><td colSpan={5} class="sub">Sin diferencias.</td></tr>}
            </tbody>
          </table></div>
        )}
      </>}
    </section>
  );
}

// ---------- Coste: objetivo frente a real por capítulo ----------
async function cargarCoste(id) {
  const [p, mo, g] = await Promise.all([
    cargarPresupuesto(id),
    leer(supabase.rpc('margen_obra_partidas', { p_obra: id })),
    leer(supabase.from('teso_gasto_lineas').select('capitulo,importe, gasto:teso_gastos!inner(marca)').eq('obra_id', id).eq('gasto.marca', MARCA)),
  ]);
  const caps = new Map();
  const de = (nombre) => { const k = nombre || 'Sin capítulo'; if (!caps.has(k)) caps.set(k, { id: k, capitulo: k, venta: 0, objetivo: 0, sinObj: 0, mo: 0, gastos: 0 }); return caps.get(k); };
  p.partidas.filter(vigente).forEach((x) => { const c = de(x.capitulo); c.venta += importe(x) || 0; if (x.coste_objetivo == null) c.sinObj++; else c.objetivo += (n(x.medicion) || 0) * n(x.coste_objetivo); });
  mo.forEach((x) => { de(x.capitulo).mo += n(x.coste_mano_obra) || 0; });
  g.forEach((x) => { de(x.capitulo).gastos += n(x.importe) || 0; });
  return [...caps.values()];
}
function Coste({ id }) {
  const [filas, setFilas] = useState(null);
  const [aviso, setAviso] = useState('');
  useEffect(() => { cargarCoste(id).then(setFilas).catch((e) => { setAviso(msg(e)); setFilas([]); }); }, [id]);
  const real = (c) => c.mo + c.gastos;
  return (
    <div class="obra-cuerpo">
      <p class="sub">Coste objetivo (medición × coste objetivo de cada partida vigente) frente al real: mano de obra imputada en los partes y gastos de tesorería por capítulo.</p>
      {aviso && <div class="aviso aviso-error">{aviso}</div>}
      <TablaPro id="obra-coste" filas={filas} sel={null} onSel={() => {}} vacio="Sin presupuesto ni gastos en esta obra."
        cols={[
          { id: 'capitulo', t: 'Capítulo', f: (c) => <div class="trunc">{c.capitulo}{c.sinObj ? <span class="chip chip-aviso">{c.sinObj} sin objetivo</span> : ''}</div>, v: (c) => c.capitulo },
          { id: 'venta', t: 'Venta', f: (c) => eur(c.venta), v: (c) => c.venta, cls: 'num c-imp', suma: true },
          { id: 'objetivo', t: 'Coste objetivo', f: (c) => eur(c.objetivo), v: (c) => c.objetivo, cls: 'num c-imp', suma: true },
          { id: 'mo', t: 'Mano de obra', f: (c) => eur(c.mo), v: (c) => c.mo, cls: 'num c-imp', suma: true },
          { id: 'gastos', t: 'Gastos', f: (c) => eur(c.gastos), v: (c) => c.gastos, cls: 'num c-imp', suma: true },
          { id: 'real', t: 'Real', f: (c) => eur(real(c)), v: real, cls: 'num c-imp', suma: true },
          { id: 'desv', t: 'Objetivo − real', f: (c) => <span class={c.objetivo - real(c) < 0 ? 'falta' : ''}>{eur(c.objetivo - real(c))}</span>, v: (c) => c.objetivo - real(c), cls: 'num c-imp', suma: true },
        ]}
        pie={filas && <>Total real {eur(filas.reduce((a, c) => a + real(c), 0))} · objetivo {eur(filas.reduce((a, c) => a + c.objetivo, 0))}</>} />
    </div>
  );
}

// ---------- Mano de obra: prevista frente a real por mes ----------
export function ManoObra({ id, m }) {
  const [filas, setFilas] = useState(null);
  useEffect(() => {
    leer(supabase.from('v_obra_mo_prevista_real').select('*').eq('obra_id', id).order('mes'))
      .then((r) => setFilas(r.map((x) => ({ ...x, id: x.mes })))).catch(() => setFilas([]));
  }, [id]);
  return (
    <div class={'obra-cuerpo' + (esAdmin() ? ' con-hoja' : '')}>
      {m.mano_obra_completa === false && <div class="aviso sin-red">Mano de obra incompleta ({num(m.horas_sin_coste, 1)} h sin coste/hora{Number(m.dias_sin_coste) ? `, ${m.dias_sin_coste} días` : ''}): el coste real sale por debajo. <a href={`#/personal/coste/obra.${id}`}>Poner el coste/hora en Personal ›</a></div>}
      {filas && filas.length > 0 && <Lineas titulo="Coste de mano de obra previsto y real por mes" x={filas.map((f) => mesTxt(f.mes))} series={[
        { t: 'Previsto', cls: 'g-venta', v: filas.map((f) => n(f.coste_previsto)) },
        { t: 'Real', cls: 'g-gasto', v: filas.map((f) => n(f.coste_real)) },
      ]} />}
      <TablaPro id="obra-mo" filas={filas} sel={null} onSel={() => {}} vacio="Sin horas planificadas ni fichadas en esta obra."
        cols={[
          { id: 'mes', t: 'Mes', f: (x) => mesTxt(x.mes), v: (x) => x.mes, cls: 'c-media' },
          { id: 'hp', t: 'Horas previstas', f: (x) => num(x.horas_previstas, 1), v: (x) => n(x.horas_previstas), cls: 'num c-numero' },
          { id: 'hr', t: 'Horas reales', f: (x) => num(x.horas_reales, 1), v: (x) => n(x.horas_reales), cls: 'num c-numero' },
          { id: 'cp', t: '€ previstos', f: (x) => eur(x.coste_previsto), v: (x) => n(x.coste_previsto), cls: 'num c-imp', suma: true },
          { id: 'cr', t: '€ reales', f: (x) => eur(x.coste_real), v: (x) => n(x.coste_real), cls: 'num c-imp', suma: true },
          { id: 'sc', t: 'Avisos', f: (x) => (Number(x.dias_sin_coste) ? <span class="chip chip-aviso">sin coste/h ({x.dias_sin_coste} d)</span> : ''), v: (x) => n(x.dias_sin_coste) },
        ]} />
      {esAdmin() && <CosteObraPersonas id={id} />}
    </div>
  );
}

// ---------- Compras y gastos ----------
function Compras({ id, base }) {
  const [filas, setFilas] = useState(null);
  const [sel, setSel] = useState(null);
  const [visor, setVisor] = useState(false);
  const [aviso, setAviso] = useState('');
  useEffect(() => {
    leer(supabase.from('teso_gasto_lineas').select('id,categoria,capitulo,importe, gasto:teso_gastos!inner(id,fecha,numero,concepto,tercero_id,drive_url,estado,marca,factura_id)').eq('obra_id', id).eq('gasto.marca', MARCA))
      .then((r) => setFilas(r.sort((a, b) => String(b.gasto.fecha).localeCompare(String(a.gasto.fecha))))).catch((e) => { setAviso(msg(e)); setFilas([]); });
  }, [id]);
  useEffect(() => { if (filas && !filas.some((f) => f.id === sel)) setSel((filas[0] || {}).id || null); }, [filas]);
  useTeclas({ escape: () => setVisor(false) }, []);
  const prov = (x) => (porId(base.terceros, x.gasto.tercero_id) || {}).nombre || x.gasto.concepto || '';
  const f = porId(filas, sel);
  const fact = f && f.gasto.factura_id ? porId(base.facturas, f.gasto.factura_id) : null;
  const url = f && (f.gasto.drive_url || (fact && fact.drive_url));
  const pdf = visor && urlVisor(url);
  const sinGasto = base.facturas.filter((x) => x.obra_id === id && !base.gastos.some((g) => g.factura_id === x.id));
  return (
    <div class="obra-cuerpo">
      {aviso && <div class="aviso aviso-error">{aviso}</div>}
      {sinGasto.length > 0 && <div class="aviso sin-red">{sinGasto.length} facturas de esta obra sin gasto ({eur(sinGasto.reduce((a, x) => a + (n(x.total) || 0), 0))}). <a href="#/tesoreria/conciliacion">Pasarlas a gasto ›</a></div>}
      <Dividido visor={pdf && <Visor url={pdf} titulo={prov(f)} cerrar={() => setVisor(false)} />}>
        <TablaPro id="obra-compras" filas={filas} sel={sel} onSel={setSel} vacio="Sin gastos imputados a esta obra."
          pie={filas && <>{filas.length} líneas · <b>{eur(filas.reduce((a, x) => a + (n(x.importe) || 0), 0))}</b></>}
          cols={[
            { id: 'fecha', t: 'Fecha', f: (x) => fecha(x.gasto.fecha), v: (x) => x.gasto.fecha, cls: 'c-fecha' },
            { id: 'trim', t: 'Trimestre', f: (x) => trimestre(x.gasto.fecha), v: (x) => trimestre(x.gasto.fecha), agrupar: true, oculta: true },
            { id: 'prov', t: 'Proveedor', f: (x) => <div class="trunc">{prov(x)}</div>, v: prov, agrupar: true },
            { id: 'numero', t: 'Número', f: (x) => x.gasto.numero, v: (x) => x.gasto.numero, cls: 'trunc c-numero', oculta: true },
            { id: 'categoria', t: 'Categoría', f: (x) => x.categoria, v: (x) => x.categoria, cls: 'trunc c-media', agrupar: true },
            { id: 'capitulo', t: 'Capítulo', f: (x) => <div class="trunc">{x.capitulo || <span class="sub">—</span>}</div>, v: (x) => x.capitulo, agrupar: true },
            { id: 'importe', t: 'Importe', f: (x) => eur(x.importe), v: (x) => n(x.importe), cls: 'num c-imp', suma: true },
          ]} />
        <aside class="detalle">{f ? (
          <div class="ficha">
            <div class="etq">{fecha(f.gasto.fecha)}</div>
            <div class="importe-grande">{eur(f.importe)}</div>
            <div class="concepto">{prov(f)}</div>
            <div class="datos"><Dato k="Número">{f.gasto.numero}</Dato><Dato k="Categoría">{f.categoria}</Dato><Dato k="Capítulo">{f.capitulo}</Dato><Dato k="Estado">{f.gasto.estado}</Dato></div>
            <div class="acciones">
              {urlVisor(url) && <button class="btn btn-pri solo-escritorio" onClick={() => setVisor(true)}>Ver PDF al lado</button>}
              <EnlaceDrive url={url}>PDF en Drive</EnlaceDrive>
              <a class="btn btn-sec" href={`#/compras/gastos/${f.gasto.id}`}>Ver gasto</a>
            </div>
          </div>
        ) : <div class="vacio">Elige una línea.</div>}</aside>
      </Dividido>
    </div>
  );
}

// ---------- Certificaciones (X5): borrador → Emitir → Facturar ----------
function Certificaciones({ id, m, recargar, cargarCond }) {
  const [d, setD] = useState(null);
  const [sel, setSel] = useState(null);
  const [aviso, setAviso] = useState('');
  const [hecho, setHecho] = useState('');
  const [busy, setBusy] = useState(false);
  const cargar = () => Promise.all([
    leer(supabase.from('certificaciones').select('*').eq('obra_id', id).eq('marca', MARCA).order('numero')),
    leer(supabase.from('facturas_emitidas').select('id,serie,numero,fecha,base,tipo_iva,cuota_iva,total,estado,certificacion_id,rectifica_id,clave_operacion,vencimiento,retencion_garantia,amortizacion_anticipo,cliente_nombre,cliente_nif').eq('obra_id', id).eq('marca', MARCA)),
    cargarPresupuesto(id),
  ]).then(async ([c, f, p]) => {
    const lin = c.length ? await leer(supabase.from('certificacion_lineas').select('id,certificacion_id,partida_id,cantidad_origen,precio,importe_origen').in('certificacion_id', c.map((x) => x.id))) : [];
    setD({ certs: c, facturas: f, partidas: p.partidas, lineas: lin });
  }).catch((e) => { setAviso(msg(e)); setD({ certs: [], facturas: [], partidas: [], lineas: [] }); });
  useEffect(() => { cargar(); }, [id]);
  useEffect(() => { if (d && !d.certs.some((c) => c.id === sel)) setSel((d.certs[d.certs.length - 1] || {}).id || null); }, [d]);
  const hacer = async (fn, ok) => {
    if (!esAdmin()) return;   // P1: sin administración, solo lectura
    setBusy(true); setAviso(''); setHecho('');
    try { const r = await fn(); setHecho(ok(r)); await cargar(); recargar(); } catch (e) { setAviso(msg(e)); }
    setBusy(false);
  };
  const certs = d ? d.certs : null;
  const borrador = (certs || []).find((c) => c.estado === 'borrador');
  const ultima = (certs || []).filter((c) => c.estado === 'emitida').slice(-1)[0];
  const nueva = () => hacer(async () => {
    const r = await leer(supabase.from('certificaciones').insert({
      obra_id: id, marca: MARCA, numero: Math.max(0, ...certs.map((c) => c.numero)) + 1, fecha: hoyIso(),
      importe_origen: ultima ? ultima.importe_origen : 0, coef_adjudicacion: ultima ? ultima.coef_adjudicacion : 1, retencion_pct: ultima ? ultima.retencion_pct : 0,
    }).select('id').single());
    setSel(r.id); return r;
  }, () => 'Certificación en borrador creada.');
  const facDe = (c) => (d ? d.facturas.find((f) => f.certificacion_id === c.id && f.estado === 'emitida') : null);
  const c = porId(certs, sel);
  // Hoja del borrador (R4): cantidades a origen en memoria; solo se escriben con «Guardar borrador»
  const [cant, setCant] = useState({});
  const [porLineas, setPorLineas] = useState(true);
  const [avisoHoja, setAvisoHoja] = useState('');
  const [destino, setDestino] = useState(null);   // la hoja del borrador se pinta aquí, a todo el ancho
  const esBorrador = !!(c && c.estado === 'borrador' && d);
  const guardadas = esBorrador ? d.lineas.filter((l) => l.certificacion_id === c.id) : [];
  const antes = useMemo(() => (ultima && d ? mapaCant(d.lineas.filter((l) => l.certificacion_id === ultima.id)) : new Map()), [d, ultima]);
  // Borrador nuevo (sin líneas y con el importe que le pone «Nueva certificación»): por partidas y con
  // «a origen» = anterior en todas (este mes 0), en memoria hasta Guardar. Sin líneas y con otro importe:
  // se hizo por importe global y así se abre.
  useEffect(() => {
    if (!esBorrador) return;
    const ini = Number(c.importe_origen) || 0;
    const nuevoB = !guardadas.length && antes.size > 0 && Math.abs(ini - (Number(ultima && ultima.importe_origen) || 0)) < 0.005;
    setCant(Object.fromEntries(nuevoB ? d.partidas.filter((p) => vigente(p) && antes.has(p.id)).map((p) => [p.id, String(antes.get(p.id))])
      : guardadas.map((l) => [l.partida_id, String(l.cantidad_origen)])));
    setPorLineas(guardadas.length > 0 || nuevoB || !ini); setAvisoHoja('');
    if (nuevoB) setHecho(`Borrador nuevo: «a origen» rellenado con lo certificado en la nº ${ultima.numero} (este mes 0). Ajusta lo de este mes y pulsa «Guardar borrador».`);
  }, [c && c.id, d]);
  const cantMap = new Map(Object.entries(cant).filter(([, v]) => String(v).trim() !== '').map(([k, v]) => [k, Number(String(v).replace(',', '.'))]));
  const hojaB = useMemo(() => (esBorrador ? filasCert(d.partidas.filter(vigente), cantMap, antes) : null), [esBorrador, d, cant, antes]);
  const exceso = hojaB ? hojaB.filas.filter((r) => r.exceso).length : 0;
  // Partidas que bajan lo certificado (a origen < anterior, vacías incluidas): emitir las restaría
  const bajas = hojaB ? hojaB.filas.filter((r) => !r._tipo && r.ant != null && (r.cant ?? 0) < r.ant - 1e-9).map((r) => ({ codigo: r.codigo, importe: -r.imp_mes })) : [];
  const sucio = esBorrador && porLineas && (cantMap.size !== guardadas.length || guardadas.some((l) => cantMap.get(l.partida_id) !== n(l.cantidad_origen)));
  const editar = (cambios, saltados = 0) => {
    const nuevo = { ...cant };
    const avisos = [];
    for (const { id: pid, campo, texto } of cambios) {
      const p = d.partidas.find((x) => x.id === pid);
      if (!p) continue;
      const v = numEs(texto);
      if (v === '') { delete nuevo[pid]; continue; }
      if (Number.isNaN(v)) { avisos.push(`${p.codigo}: «${texto}» no es un número`); continue; }
      const q = campo === 'pct' ? Math.round(((n(p.medicion) || 0) * v) / 100 * 1000) / 1000 : v;
      if (q < 0) { avisos.push(`${p.codigo}: la cantidad a origen no puede ser negativa`); continue; }
      nuevo[pid] = String(q);
    }
    if (saltados) avisos.push(saltados === 1 ? '1 valor pegado iba a una partida no editable y se ha saltado' : `${saltados} valores pegados iban a partidas no editables y se han saltado`);
    setCant(nuevo); setAvisoHoja(avisos.join(' · '));
  };
  const copiar = () => {
    const nuevo = { ...cant };
    let k = 0;
    d.partidas.filter(vigente).forEach((p) => { if (antes.has(p.id) && String(nuevo[p.id] ?? '').trim() === '') { nuevo[p.id] = String(antes.get(p.id)); k++; } });
    setCant(nuevo); setPorLineas(true); setAvisoHoja('');
    setHecho(k ? `${k} partidas copiadas de la certificación nº ${ultima.numero}: ajusta lo de este mes y pulsa «Guardar borrador».` : 'Nada que copiar: no hay partidas vacías con cantidad anterior.');
  };
  // Emitida o facturada: la misma hoja, solo lectura (regla 7), con sus precios y la anterior emitida
  const hojaE = useMemo(() => {
    if (!d || !c || c.estado === 'borrador') return null;
    const lin = d.lineas.filter((l) => l.certificacion_id === c.id);
    const prev = d.certs.filter((x) => x.estado === 'emitida' && x.numero < c.numero).slice(-1)[0];
    const linP = prev ? d.lineas.filter((l) => l.certificacion_id === prev.id) : [];
    const pr = new Map([...linP, ...lin].map((l) => [l.partida_id, n(l.precio)]));
    return filasCert(d.partidas.filter((p) => pr.has(p.id)), mapaCant(lin), mapaCant(linP), (p) => pr.get(p.id));
  }, [d, c]);
  return (
    <div class={'obra-cuerpo' + (c ? ' con-hoja con-hoja-cert' : '')}>
      <div class="filtros">
        <span class="sub">Certificado {eur(m.certificado)} de {eur(m.venta && m.venta.venta_vigente)} · lo emitido no se cambia: se regulariza en la siguiente.</span>
        <div class="acciones escribe"><button class="btn btn-pri btn-peq" disabled={busy || !d || !!borrador} title={borrador ? 'Ya hay una en borrador' : ''} onClick={nueva}>Nueva certificación</button></div>
      </div>
      {aviso && <div class="aviso aviso-error">{aviso}</div>}
      {hecho && <div class="aviso aviso-ok" role="status">{hecho}</div>}
      <Dividido>
        <TablaPro id="obra-certificaciones" filas={certs} sel={sel} onSel={setSel} vacio="Esta obra no tiene certificaciones."
          cols={[
            { id: 'numero', t: 'Nº', f: (x) => x.numero, v: (x) => x.numero, cls: 'c-corta' },
            { id: 'fecha', t: 'Fecha', f: (x) => fecha(x.fecha), v: (x) => x.fecha, cls: 'c-fecha' },
            { id: 'origen', t: 'A origen', f: (x) => eur(x.importe_origen), v: (x) => n(x.importe_origen), cls: 'num c-imp' },
            { id: 'actual', t: 'Actual', f: (x) => (x.estado === 'emitida' ? eur(x.importe_actual) : <span class="sub">al emitir</span>), v: (x) => n(x.importe_actual), cls: 'num c-imp', suma: true },
            { id: 'estado', t: 'Estado', f: (x) => <EstadoCert e={x.estado} facturada={!!facDe(x)} />, v: (x) => estadoCert(x.estado, !!facDe(x))[0], cls: 'c-numero', agrupar: true },
            { id: 'factura', t: 'Factura', f: (x) => { const f = facDe(x); return f ? `${f.serie || ''}${f.numero}` : x.estado === 'emitida' ? <span class="falta">Sin facturar</span> : ''; }, v: (x) => (facDe(x) || {}).numero, cls: 'c-numero' },
          ]} />
        <aside class="detalle">{!c ? <div class="vacio">Elige una certificación.</div>
          : c.estado === 'borrador' && !esAdmin() ? <div class="vacio">Certificación en borrador: la prepara Administración.</div>
          : c.estado === 'borrador' ? <Borrador key={c.id + (d ? d.lineas.length : 0)} c={c} d={d} m={m} ultima={ultima} busy={busy} hacer={hacer}
            cant={cant} porLineas={porLineas} setPorLineas={setPorLineas} hoja={hojaB} exceso={exceso} bajas={bajas} sucio={sucio} copiar={antes.size ? copiar : null}
            destino={destino} editar={editar} avisoHoja={avisoHoja} />
          : <Emitida key={c.id} c={c} d={d} m={m} hoja={hojaE} factura={facDe(c)} busy={busy} hacer={hacer} cargarCond={cargarCond} />}</aside>
      </Dividido>
      <div ref={setDestino} />
      {hojaE && hojaE.filas.length > 0 && (
        <section class="hoja-sec">
          <h2>Partidas · solo lectura</h2>
          <Hoja key={'e' + c.id} etiqueta={`Certificación nº ${c.numero} emitida (solo lectura)`} editable={false} cols={COLS_CERT_LEC} filas={hojaE.filas} total={hojaE.total} csv={`certificacion-${c.numero}.csv`} />
        </section>
      )}
    </div>
  );
}

function Borrador({ c, d, m, ultima, busy, hacer, cant, porLineas, setPorLineas, hoja, exceso, bajas, sucio: sucioLineas, copiar, destino, editar, avisoHoja }) {
  const [f, setF] = useState({ fecha: c.fecha, periodo_desde: c.periodo_desde || '', periodo_hasta: c.periodo_hasta || '', importe_origen: c.importe_origen, coef_adjudicacion: c.coef_adjudicacion, retencion_pct: c.retencion_pct, nota: c.nota || '' });
  const mias = d.lineas.filter((l) => l.certificacion_id === c.id);
  const [confirmar, setConfirmar] = useState(false);
  const [okGuardar, setOkGuardar] = useState(false);   // false · null (preguntando) · true: exceso o bajadas confirmados
  const [okBaja, setOkBaja] = useState(false);         // casilla de la emisión cuando baja lo certificado
  const [previa, setPrevia] = useState(false);
  useEffect(() => { setOkGuardar(false); setConfirmar(false); setOkBaja(false); }, [cant]);
  const enHoja = porLineas && hoja && destino;
  const partidas = d.partidas.filter(vigente);
  const sumaLin = partidas.reduce((a, p) => a + (cant[p.id] ? Math.round(Number(String(cant[p.id]).replace(',', '.')) * (n(p.precio) || 0) * 100) / 100 : 0), 0);
  const origen = porLineas ? sumaLin : Number(String(f.importe_origen).replace(',', '.')) || 0;
  const anterior = ultima ? n(ultima.importe_origen) : 0;
  const actual = origen - anterior;
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const numF = (v) => Number(String(v ?? '').replace(',', '.')) || 0;
  // Cambios sin guardar: celdas, cabecera, o importe a origen distinto del guardado (lo que emitiría la base)
  const sucio = sucioLineas || ['fecha', 'periodo_desde', 'periodo_hasta', 'coef_adjudicacion', 'retencion_pct', 'nota'].some((k) => String(f[k] ?? '') !== String(c[k] ?? ''))
    || (porLineas ? Math.abs(sumaLin - numF(c.importe_origen)) > 0.005 : mias.length > 0 || Math.abs(numF(f.importe_origen) - numF(c.importe_origen)) > 0.005);
  const bajan = porLineas ? bajas : [];
  const sumaBaja = bajan.reduce((a, x) => a + x.importe, 0);
  const pideBaja = bajan.length > 0 || actual < -0.005;
  const listaBajas = bajan.length > 0 && <ul class="lista-bajas">{bajan.map((x) => <li>{x.codigo} <span class="num">−{eur(x.importe)}</span></li>)}<li><b>Baja total</b> <b class="num">−{eur(sumaBaja)}</b></li></ul>;
  const guardar = () => hacer(async () => {
    await leer(supabase.from('certificaciones').update({
      fecha: f.fecha, periodo_desde: f.periodo_desde || null, periodo_hasta: f.periodo_hasta || null, nota: f.nota || null,
      coef_adjudicacion: Number(String(f.coef_adjudicacion).replace(',', '.')) || 1, retencion_pct: Number(String(f.retencion_pct).replace(',', '.')) || 0,
      importe_origen: porLineas ? Math.round(sumaLin * 100) / 100 : origen,
    }).eq('id', c.id).eq('estado', 'borrador'));
    if (porLineas) {
      const filas = Object.entries(cant).filter(([, v]) => String(v).trim() !== '').map(([pid, v]) => ({ certificacion_id: c.id, partida_id: pid, cantidad_origen: Number(String(v).replace(',', '.')), precio: 0 }));
      if (filas.some((x) => !(x.cantidad_origen >= 0))) throw new Error('Hay cantidades no válidas');
      if (filas.length) await leer(supabase.from('certificacion_lineas').upsert(filas, { onConflict: 'certificacion_id,partida_id' }));
      const quitar = mias.filter((l) => !filas.some((x) => x.partida_id === l.partida_id)).map((l) => l.id);
      if (quitar.length) await leer(supabase.from('certificacion_lineas').delete().in('id', quitar));
    } else if (mias.length) await leer(supabase.from('certificacion_lineas').delete().in('id', mias.map((l) => l.id)));
  }, () => 'Borrador guardado.');
  const emitir = () => hacer(() => leer(supabase.rpc('certificacion_emitir', { p_cert: c.id })), (r) => `Certificación nº ${r.numero} emitida: ${eur(r.importe_actual)}.`);
  const borrar = () => hacer(() => leer(supabase.from('certificaciones').delete().eq('id', c.id).eq('estado', 'borrador')), () => 'Borrador borrado.');
  const acciones = (
    <>
      <div class="acciones">
        <button class="btn btn-sec" disabled={busy} onClick={() => (porLineas && (exceso || bajan.length) && !okGuardar ? setOkGuardar(null) : guardar())}>Guardar borrador</button>
        {porLineas && copiar && <button class="btn btn-sec" disabled={busy} onClick={copiar} title={`Rellena las partidas vacías con lo certificado a origen en la nº ${ultima.numero}`}>Copiar del mes anterior</button>}
        <button class="btn btn-sec" disabled={busy} onClick={() => setPrevia(true)}>Vista previa</button>
        {!confirmar ? <button class="btn btn-pri" disabled={busy || sucio} title={sucio ? 'Guarda antes de emitir' : ''} onClick={() => setConfirmar(true)}>Emitir…</button> : null}
        <button class="btn btn-sec" disabled={busy} onClick={borrar}>Borrar borrador</button>
      </div>
      {okGuardar === null && (
        <div class="confirmar" role="alertdialog" aria-label="Confirmar antes de guardar">
          {exceso > 0 && <><b>{exceso === 1 ? '1 partida supera' : `${exceso} partidas superan`} la medición (más del 100 %).</b>
            <p class="sub">Solo si se ha ejecutado más de lo medido (exceso de medición justificado). Las celdas en rojo son las que superan.</p></>}
          {bajan.length > 0 && <><b>{bajan.length === 1 ? '1 partida baja' : `${bajan.length} partidas bajan`} de lo ya certificado (a origen menor que el anterior): la certificación restará {eur(sumaBaja)}.</b>{listaBajas}</>}
          <p><b>¿Guardar igualmente?</b></p>
          <div class="acciones"><button class="btn btn-pri" disabled={busy} onClick={() => { setOkGuardar(true); guardar(); }}>Sí, guardar</button><button class="btn btn-sec" onClick={() => setOkGuardar(false)}>Revisar</button></div>
        </div>
      )}
      {previa && <VistaPrevia c={c} f={f} m={m} hoja={porLineas ? hoja : null} origen={origen} anterior={anterior} actual={actual} cerrar={() => setPrevia(false)} />}
      {confirmar && (
        <div class="confirmar" role="alertdialog" aria-label="Confirmar emisión">
          <b>¿Emitir la certificación nº {c.numero} por {eur(actual)}?</b>
          <p class="sub">Guarda antes los cambios. Una vez emitida no se puede modificar: cualquier corrección va en la siguiente.</p>
          {pideBaja && (
            <div class="aviso sin-red">
              {bajan.length > 0 ? <b>{bajan.length === 1 ? '1 partida baja' : `${bajan.length} partidas bajan`} de lo ya certificado: restan {eur(sumaBaja)}.</b> : null}
              {actual < -0.005 ? <b> Esta certificación sale negativa ({eur(actual)}).</b> : null}
              {listaBajas}
              <label class="casilla"><input type="checkbox" checked={okBaja} onChange={(e) => setOkBaja(e.target.checked)} /> Confirmo que esta certificación baja lo certificado</label>
            </div>
          )}
          <div class="acciones"><button class="btn btn-pri" disabled={busy || sucio || (pideBaja && !okBaja)} title={sucio ? 'Guarda antes de emitir' : ''} onClick={emitir}>Sí, emitir</button><button class="btn btn-sec" onClick={() => setConfirmar(false)}>Cancelar</button></div>
        </div>
      )}
    </>
  );
  return (
    <div class="ficha">
      <div class="etq">Certificación nº {c.numero} · borrador</div>
      <div class="importe-grande">{eur(actual)}</div>
      <div class="sub">a origen {eur(origen)} − anterior {eur(anterior)}{Number(f.retencion_pct) ? ` · retención en garantía ${eur((actual * Number(f.retencion_pct)) / 100)}` : ''}</div>
      <div class="datos">
        <Campo k="Fecha"><input type="date" value={f.fecha} onInput={set('fecha')} /></Campo>
        <Campo k="Coef. adjudicación"><input inputMode="decimal" value={f.coef_adjudicacion} onInput={set('coef_adjudicacion')} /></Campo>
        <Campo k="Periodo desde"><input type="date" value={f.periodo_desde} onInput={set('periodo_desde')} /></Campo>
        <Campo k="Periodo hasta"><input type="date" value={f.periodo_hasta} onInput={set('periodo_hasta')} /></Campo>
        <Campo k="Retención en garantía (%)"><input inputMode="decimal" value={f.retencion_pct} onInput={set('retencion_pct')} /></Campo>
      </div>
      <div class="segmentos seg-cert" role="group" aria-label="Cómo se certifica">
        <button class={porLineas ? 'on' : ''} onClick={() => setPorLineas(true)}>Por partidas</button>
        <button class={!porLineas ? 'on' : ''} onClick={() => setPorLineas(false)}>Importe global</button>
      </div>
      {!porLineas ? <Campo k="Importe a origen (€)"><input inputMode="decimal" value={f.importe_origen} onInput={set('importe_origen')} /></Campo> : (
        <p class="sub">{partidas.length ? 'Las cantidades se editan en la hoja de partidas, debajo.' : 'Sin partidas vigentes: usa el importe global.'}</p>
      )}
      <Campo k="Nota"><input value={f.nota} maxLength={500} onInput={set('nota')} /></Campo>
      {!enHoja && acciones}
      {enHoja && <p class="sub">Guardar, vista previa y emitir: en la barra de la hoja.</p>}
      {enHoja && createPortal(
        <section class="hoja-sec">
          <div class="hoja-barra">
            <h2>Partidas · cantidad o % a origen{sucio ? <span class="sub"> · cambios sin guardar</span> : null}</h2>
            {acciones}
          </div>
          {exceso > 0 && <div class="aviso sin-red" role="status">{exceso === 1 ? '1 partida supera' : `${exceso} partidas superan`} la medición (más del 100 %): al guardar se pide confirmación.</div>}
          {avisoHoja && <div class="aviso aviso-error" role="alert">{avisoHoja}</div>}
          <Hoja key={'b' + c.id} etiqueta={`Certificación nº ${c.numero} en borrador`} editable cols={COLS_CERT_ED} filas={hoja.filas} total={hoja.total} alEditar={editar} />
          <div class="tpie"><span>Escribe o <kbd>F2</kbd> para editar · <kbd>Intro</kbd> baja · <kbd>Tab</kbd> siguiente · <kbd>Esc</kbd> deshacer celda · <kbd>Ctrl</kbd>+<kbd>V</kbd> pega una columna de Excel en «A origen» o «% a origen»</span><span>Nada se guarda hasta pulsar «Guardar borrador»</span></div>
        </section>, destino)}
    </div>
  );
}

// Vista previa de impresión (R4) antes de emitir: lo que hay en pantalla, guardado o no.
// «Imprimir o PDF» usa el diálogo del navegador (Guardar como PDF); no escribe nada.
function VistaPrevia({ c, f, m, hoja, origen, anterior, actual, cerrar }) {
  useEffect(() => { const k = (e) => e.key === 'Escape' && cerrar(); addEventListener('keydown', k); return () => removeEventListener('keydown', k); }, []);
  const ret = (actual * (Number(String(f.retencion_pct).replace(',', '.')) || 0)) / 100;
  return (
    <div class="vista-previa" role="dialog" aria-modal="true" aria-label={`Vista previa de la certificación nº ${c.numero}`}>
      <div class="vp-barra no-imprimir">
        <b>Vista previa · borrador sin emitir</b>
        <div class="acciones"><button class="btn btn-pri" onClick={() => print()}>Imprimir o PDF</button><button class="btn btn-sec" onClick={cerrar}>Cerrar</button></div>
      </div>
      <article class="vp-doc">
        <header><img src="/logo.png?v=5" alt="BENSOL" /><div><h1>Certificación nº {c.numero}</h1><div class="sub">Borrador · no válida hasta su emisión</div></div></header>
        <div class="datos">
          <Dato k="Obra">{m.codigo} · {m.nombre}</Dato>
          <Dato k="Cliente">{m.cliente || '—'}</Dato>
          <Dato k="Fecha">{fecha(f.fecha)}</Dato>
          <Dato k="Periodo">{f.periodo_desde || f.periodo_hasta ? `${fecha(f.periodo_desde)} – ${fecha(f.periodo_hasta)}` : '—'}</Dato>
        </div>
        {hoja && (
          <table class="vp-tabla">
            <thead><tr><th>Código</th><th>Partida</th><th>Ud</th><th class="num">Medición</th><th class="num">Precio</th><th class="num">Anterior</th><th class="num">A origen</th><th class="num">Este mes</th><th class="num">Importe mes</th></tr></thead>
            <tbody>{hoja.filas.map((r) => (r._tipo === 'cap' ? <tr class="vp-cap"><td colSpan={9}>{r.resumen}</td></tr>
              : r._tipo === 'sub' ? <tr class="vp-sub"><td colSpan={8}>{r.resumen}</td><td class="num">{eur(r.imp_mes)}</td></tr>
              : <tr><td>{r.codigo}</td><td>{r.resumen}</td><td>{r.unidad}</td><td class="num">{num(r.medicion, 3)}</td><td class="num">{eur(r.precio)}</td><td class="num">{r.ant == null ? '—' : num(r.ant, 3)}</td><td class="num">{r.cant == null ? '—' : num(r.cant, 3)}</td><td class="num">{r.mes == null ? '—' : num(r.mes, 3)}</td><td class="num">{eur(r.imp_mes)}</td></tr>))}</tbody>
          </table>
        )}
        <table class="vp-resumen">
          <tbody>
            <tr><td>Importe a origen</td><td class="num">{eur(origen)}</td></tr>
            <tr><td>Certificado anterior</td><td class="num">{eur(anterior)}</td></tr>
            <tr class="vp-total"><td>Esta certificación</td><td class="num">{eur(actual)}</td></tr>
            {ret ? <tr><td>Retención en garantía ({pct(f.retencion_pct)})</td><td class="num">{eur(ret)}</td></tr> : null}
          </tbody>
        </table>
        {f.nota && <p class="nota">{f.nota}</p>}
      </article>
    </div>
  );
}

// Factura de una certificación (S7, MEM-020): el desglose (anticipo, garantía a origen, IVA y régimen) lo calcula
// la base con las condiciones de la obra; se ve antes de confirmar y se puede ajustar con aviso.
const aEs = (x) => String(Number(x) || 0).replace('.', ',');   // número para un input (coma decimal)
const REGIMEN = { ordinario: 'Ordinario', isp: 'Inversión del sujeto pasivo' };
// PDF de la certificación emitida (MEM-023): solo lee (certificación, factura, cálculo STABLE) y descarga
async function descargarPdfCert(c, d, m, hoja, factura) {
  const [{ pdfCertificacion, nombrePdfCert }, { cargarJsPDF }] = await Promise.all([import('./cert-pdf.js'), import('./personal.jsx')]);
  const [JsPDF, obra, calculo, logo] = await Promise.all([
    cargarJsPDF(),
    leer(supabase.from('obras').select('numero,nombre,direccion,poblacion').eq('id', c.obra_id).single()),
    leer(supabase.rpc('certificacion_factura_calculo', { p_cert: c.id })).catch(() => null),
    fetch('/logo-trans.png').then((r) => r.blob()).then((b) => new Promise((res) => {
      const fr = new FileReader();
      fr.onload = () => { const i = new Image(); i.onload = () => res({ data: fr.result, w: i.naturalWidth, h: i.naturalHeight }); i.onerror = () => res(null); i.src = fr.result; };
      fr.onerror = () => res(null); fr.readAsDataURL(b);
    })).catch(() => null),
  ]);
  // Sin factura, los importes salen del cálculo: si falla o la obra está bloqueada, no se genera un PDF engañoso
  if (!factura && !calculo) throw new Error('no se pudo calcular el anticipo, la garantía y el IVA');
  if (!factura && calculo.bloqueo) throw new Error(calculo.bloqueo);
  // cliente: el de la factura de la certificación o, si no hay, el de la última factura de la obra (como al facturar)
  const conCliente = factura || d.facturas.filter((f) => f.cliente_nombre).sort((a, b) => String(b.fecha).localeCompare(String(a.fecha)))[0] || {};
  const codigo = codigoObra(obra);
  const doc = pdfCertificacion(JsPDF, {
    c, calculo, logo, factura, venta: m.venta,
    hoja: hoja && d.lineas.some((l) => l.certificacion_id === c.id) ? hoja : null,   // por importe global: sin relación de partidas
    obra: { codigo, nombre: obra.nombre, direccion: [obra.direccion, obra.poblacion].filter(Boolean).join(', ') },
    cliente: { nombre: conCliente.cliente_nombre, nif: conCliente.cliente_nif },
    // solo las que corrigen esta factura (la regularización negativa de la siguiente certificación lleva su propio certificacion_id)
    rectificativas: factura ? d.facturas.filter((f) => f.rectifica_id === factura.id && (!f.certificacion_id || f.certificacion_id === c.id)) : [],
  });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(doc.output('blob')); a.download = nombrePdfCert(c, codigo);
  document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}

function Emitida({ c, d, m, hoja, factura, busy, hacer, cargarCond }) {
  const ultimaSerie = (d.facturas.filter((f) => f.serie).sort((a, b) => String(b.fecha).localeCompare(String(a.fecha)))[0] || {}).serie || '';
  const [f, setF] = useState({ serie: ultimaSerie, numero: '', fecha: hoyIso(), iva: '', regimen: '', amort: '', ret: '', vencimiento: '', motivo: '' });
  const [k, setK] = useState(null);          // desglose calculado por la base
  const [avisoK, setAvisoK] = useState('');
  const [verCond, setVerCond] = useState(false);
  const [pdf, setPdf] = useState('');   // '' · 'generando' · mensaje de error
  const set = (x) => (e) => setF({ ...f, [x]: e.target.value });
  const rect = Number(c.importe_actual) < 0;
  const bajarPdf = () => { setPdf('generando'); descargarPdfCert(c, d, m, hoja, factura).then(() => setPdf(''), (e) => setPdf('No se pudo generar el PDF: ' + msg(e))); };
  const lineas = d.lineas.filter((l) => l.certificacion_id === c.id);
  const base = Number(c.importe_actual) || 0;
  const calcular = () => leer(supabase.rpc('certificacion_factura_calculo', { p_cert: c.id }))
    .then((r) => { setK(r); setAvisoK(''); setF((v) => ({ ...v, iva: String(Number(r.tipo_iva)), regimen: r.regimen, amort: aEs(r.amortizacion), ret: aEs(r.retencion) })); })
    .catch((e) => setAvisoK(msg(e)));
  useEffect(() => { if (!factura && base !== 0 && esAdmin()) calcular(); }, [c.id, !!factura]);
  // Lo que se va a facturar (pantalla = base: mismos redondeos)
  const num2 = (t) => { const v = numEs(String(t)); return v === '' || Number.isNaN(v) ? NaN : r2(v); };
  const am = k ? num2(f.amort) : 0, rt = k ? num2(f.ret) : 0;
  const isp = f.regimen === 'isp';
  const tipo = isp ? 0 : Number(f.iva);
  const bas = r2(base - am - rt);
  const cuota = r2((bas * tipo) / 100);
  const valido = k && !k.sin_facturar_antes && !Number.isNaN(am) && !Number.isNaN(rt) && (rect || (am >= 0 && rt >= 0 && am <= Number(k.anticipo_pendiente) + 0.005 && bas > 0));
  const cambios = k ? [
    am !== Number(k.amortizacion) && 'amortización del anticipo',
    rt !== Number(k.retencion) && 'retención en garantía',
    f.regimen !== k.regimen && 'régimen de IVA',
    tipo !== Number(k.tipo_iva) && 'tipo de IVA',
  ].filter(Boolean) : [];
  const facturar = (e) => {
    if (!esAdmin()) return;   // P1: sin administración, solo lectura
    e.preventDefault();
    if (!valido) return;
    hacer(async () => {
      const fac = await leer(supabase.rpc('certificacion_facturar', { p_cert: c.id, p_serie: f.serie.trim(), p_numero: f.numero.trim(), p_fecha: f.fecha, p_tipo_iva: tipo, p_vencimiento: f.vencimiento || null, p_motivo: rect ? f.motivo.trim() || null : null, p_regimen: f.regimen, p_amortizacion: am, p_retencion: rt }));
      // Previsión manual de esta certificación: ya no hace falta (contaría dos veces). Si no se puede leer, la factura ya está hecha.
      const dup = await leer(supabase.from('v_previsiones_duplicadas').select('concepto').eq('marca', MARCA).eq('tipo', 'emitida').eq('factura', `${f.serie.trim()} ${f.numero.trim()}`)).catch(() => []);
      return { fac, dup };
    }, ({ dup }) => (rect ? 'Factura rectificativa creada.' : 'Factura creada.') + (dup.length ? ` La previsión «${dup[0].concepto}» se está contando dos veces: enlázala a la factura en Tesorería › Previsión.` : ''));
  };
  return (
    <div class="ficha">
      <div class="etq">Certificación nº {c.numero} · emitida el {fecha(c.fecha)} · solo lectura</div>
      <div class="importe-grande">{eur(c.importe_actual)}</div>
      <div class="datos">
        <Dato k="A origen">{eur(c.importe_origen)}</Dato>
        <Dato k="Anterior">{eur(c.importe_anterior)}</Dato>
        <Dato k="Coef. adjudicación">{num(c.coef_adjudicacion, 4)}</Dato>
        {Number(c.retencion_pct) ? <Dato k="Retención (% de la certificación)">{pct(c.retencion_pct)} · {eur((base * (Number(c.retencion_pct) || 0)) / 100)}</Dato> : null}
        {(c.periodo_desde || c.periodo_hasta) && <Dato k="Periodo">{fecha(c.periodo_desde)} – {fecha(c.periodo_hasta)}</Dato>}
        <Dato k="Líneas">{lineas.length ? `${lineas.length} partidas` : 'Importe global'}</Dato>
      </div>
      {c.nota && <p class="nota">{c.nota}</p>}
      <div class="acciones"><button class="btn btn-pri btn-peq" disabled={pdf === 'generando'} title="Descarga la certificación en PDF (BENSOL 01-111-F001). Solo lectura." onClick={bajarPdf}>{pdf === 'generando' ? 'Generando…' : 'PDF'}</button><EnlaceDrive url={c.drive_url}>PDF en Drive</EnlaceDrive>{!c.drive_url && <span class="sub">Sin PDF en Drive todavía.</span>}</div>
      {pdf && pdf !== 'generando' && <div class="aviso aviso-error" role="alert">{pdf}</div>}
      <h2>Factura</h2>
      {factura ? (
        <div class="datos">
          <Dato k="Número">{factura.serie}{factura.numero}{String(factura.clave_operacion || '').startsWith('R1') ? ' · rectificativa' : ''}</Dato>
          <Dato k="Fecha">{fecha(factura.fecha)}</Dato>
          {factura.amortizacion_anticipo != null && <Dato k="Amortización anticipo">{eur(factura.amortizacion_anticipo)}</Dato>}
          {factura.amortizacion_anticipo != null && <Dato k="Retención en garantía">{eur(factura.retencion_garantia)}</Dato>}
          <Dato k="Base">{eur(factura.base)}</Dato>
          <Dato k="IVA">{pct(factura.tipo_iva)} · {eur(factura.cuota_iva)}{String(factura.clave_operacion || '').startsWith('S2') ? ' · inversión del sujeto pasivo' : ''}</Dato>
          <Dato k="Total">{eur(factura.total)}</Dato>
          <Dato k="Vencimiento">{fecha(factura.vencimiento)}</Dato>
        </div>
      ) : base === 0 ? <div class="sub">Importe actual 0: no hay nada que facturar.</div> : (
        <form class="escribe" onSubmit={facturar}>
          {rect && <div class="aviso sin-red">Importe negativo: se hace una factura rectificativa (R1) de la factura de la certificación anterior.</div>}
          {avisoK && <div class="aviso aviso-error" role="alert">{avisoK}</div>}
          {k && k.bloqueo && <div class="aviso aviso-error" role="alert">{k.bloqueo}</div>}
          {k && k.sin_facturar_antes && <div class="aviso aviso-error" role="alert">Factura antes las certificaciones anteriores (nº {k.sin_facturar_antes}): el anticipo y la garantía se descuentan en orden.</div>}
          {k && (k.bloqueo || verCond) && <Condiciones obra={c.obra_id} k={k} hecho={() => { setVerCond(false); calcular(); cargarCond(); }} cerrar={k.bloqueo ? null : () => setVerCond(false)} />}
          {!k && !avisoK && <div class="sub">{esAdmin() ? 'Calculando el desglose…' : 'Sin facturar: la factura la hace Administración.'}</div>}
          {k && !k.bloqueo && (
            <>
              <table class="mini desglose" aria-label="Desglose de la factura"><tbody>
                <tr><td>Certificación nº {c.numero} (importe actual)</td><td class="num">{eur(base)}</td></tr>
                <tr><td>
                  − Amortización del anticipo{Number(k.anticipo_importe) ? ` (${pct(k.anticipo_pct)} · pendiente ${eur(k.anticipo_pendiente)} de ${eur(k.anticipo_importe)})` : ' (la obra no tiene anticipo)'}
                </td><td class="num"><input class="in-num" inputMode="decimal" aria-label="Amortización del anticipo" value={f.amort} onInput={set('amort')} /></td></tr>
                <tr><td>
                  − Retención en garantía{Number(k.retencion_pct) ? ` (${pct(k.retencion_pct)} a origen · retenido antes ${eur(k.retenido_antes)})` : ' (la obra no tiene garantía)'}
                </td><td class="num"><input class="in-num" inputMode="decimal" aria-label="Retención en garantía" value={f.ret} onInput={set('ret')} /></td></tr>
                <tr class="total"><td><b>Base imponible</b></td><td class="num"><b>{Number.isNaN(bas) ? '—' : eur(bas)}</b></td></tr>
                <tr><td>IVA {isp ? '(inversión del sujeto pasivo: lo declara el cliente)' : pct(tipo)}</td><td class="num">{eur(cuota)}</td></tr>
                <tr class="total"><td><b>Total factura</b></td><td class="num"><b>{Number.isNaN(bas) ? '—' : eur(bas + cuota)}</b></td></tr>
              </tbody></table>
              <div class="datos">
                <Campo k="Régimen de IVA"><select value={f.regimen} onChange={(e) => setF({ ...f, regimen: e.target.value, iva: ['21', '10', '4'].includes(f.iva) ? f.iva : '21' })}><option value="ordinario">{REGIMEN.ordinario}</option><option value="isp">{REGIMEN.isp}</option></select></Campo>
                {!isp && <Campo k="Tipo de IVA"><select value={f.iva} onChange={set('iva')}><option value="21">21 %</option><option value="10">10 %</option><option value="4">4 %</option></select></Campo>}
              </div>
              <div class="sub">Condiciones de la obra: {k.condiciones ? `${REGIMEN[k.regimen]}${k.regimen === 'isp' ? '' : ` al ${pct(k.tipo_iva)}`}` : 'sin definir (IVA 21 % ordinario por defecto)'} · <button type="button" class="btn btn-ter btn-peq" onClick={() => setVerCond(!verCond)}>{k.condiciones ? 'Cambiar condiciones' : 'Definir condiciones'}</button></div>
              {cambios.length > 0 && <div class="aviso sin-red" role="status">Cambiado respecto a las condiciones de la obra: {cambios.join(', ')}. La factura quedará marcada «desglose ajustado a mano».</div>}
              {!valido && !Number.isNaN(am) && am > Number(k.anticipo_pendiente) + 0.005 && <div class="aviso aviso-error">La amortización supera el anticipo pendiente ({eur(k.anticipo_pendiente)}).</div>}
              <div class="datos">
                <Campo k="Serie"><input value={f.serie} maxLength={20} onInput={set('serie')} /></Campo>
                <Campo k="Número"><input value={f.numero} maxLength={30} required onInput={set('numero')} /></Campo>
                <Campo k="Fecha"><input type="date" value={f.fecha} required onInput={set('fecha')} /></Campo>
                <Campo k="Vencimiento"><input type="date" value={f.vencimiento} onInput={set('vencimiento')} placeholder="fecha + 30" /></Campo>
                {rect && <Campo k="Motivo de la rectificación"><input value={f.motivo} maxLength={300} onInput={set('motivo')} /></Campo>}
              </div>
              <div class="sub">El cliente es el de la última factura de la obra.</div>
              <div class="acciones"><button class="btn btn-pri" disabled={busy || !f.numero.trim() || !valido}>{rect ? 'Hacer rectificativa' : 'Facturar'}</button></div>
            </>
          )}
        </form>
      )}
    </div>
  );
}

// Condiciones de facturación de la obra (anticipo, garantía, IVA y régimen): solo Administración
// nueva: la obra aún no tiene condiciones guardadas (se avisa: al guardar, sus facturas se calculan con ellas).
function Condiciones({ obra, k, nueva, hecho, cerrar }) {
  const [v, setV] = useState({ anticipo_importe: aEs(k.anticipo_importe), anticipo_pct: aEs(k.anticipo_pct), retencion_pct: aEs(k.retencion_pct), tipo_iva: String(Number(k.tipo_iva) || 21), regimen_iva: k.regimen || 'ordinario', nota: '' });
  const [avisoObra, setAvisoObra] = useState(null);   // null: sin leer (no se puede guardar: se borraría el que hubiera)
  useEffect(() => { leer(supabase.from('obra_condiciones_factura').select('aviso').eq('obra_id', obra).eq('marca', MARCA).maybeSingle()).then((r) => setAvisoObra((r && r.aviso) || '')).catch((e) => setAviso('No se pudo leer el aviso de la obra: ' + msg(e))); }, [obra]);
  const [aviso, setAviso] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (x) => (e) => setV({ ...v, [x]: e.target.value });
  const guardar = async () => {
    const nums = ['anticipo_importe', 'anticipo_pct', 'retencion_pct'].map((x) => numEs(v[x]));
    if (nums.some((x) => x === '' || Number.isNaN(x) || x < 0)) return setAviso('Revisa los importes y porcentajes.');
    if ((nums[0] === 0) !== (nums[1] === 0)) return setAviso('Anticipo y % de amortización van juntos (los dos a 0 si no hay anticipo).');
    setBusy(true); setAviso('');
    try {
      const fila = { obra_id: obra, marca: MARCA, anticipo_importe: nums[0], anticipo_pct: nums[1], retencion_pct: nums[2],
        regimen_iva: v.regimen_iva, tipo_iva: v.regimen_iva === 'isp' ? 0 : Number(v.tipo_iva), nota: v.nota.trim() || null, aviso: avisoObra.trim() || null, actualizado_en: new Date().toISOString() };
      if (!fila.nota) delete fila.nota;
      await leer(supabase.from('obra_condiciones_factura').upsert(fila, { onConflict: 'obra_id' }));
      hecho();
    } catch (e) { setAviso(msg(e)); }
    setBusy(false);
  };
  return (
    <div class="confirmar" role="group" aria-label="Condiciones de facturación de la obra">
      <b>Condiciones de facturación de la obra</b>
      <p class="sub">Del contrato: anticipo cobrado (base) y % que se descuenta en cada certificación; garantía a origen; IVA y régimen. Valen para las próximas facturas de la obra; las emitidas no cambian.</p>
      {nueva && <div class="aviso sin-red">Esta obra aún no tiene condiciones guardadas: rellena las del contrato (anticipo, garantía e IVA) antes de guardar.</div>}
      {aviso && <div class="aviso aviso-error" role="alert">{aviso}</div>}
      <div class="datos">
        <Campo k="Anticipo a descontar (base, €)"><input inputMode="decimal" value={v.anticipo_importe} onInput={set('anticipo_importe')} /></Campo>
        <Campo k="Amortización por certificación (%)"><input inputMode="decimal" value={v.anticipo_pct} onInput={set('anticipo_pct')} /></Campo>
        <Campo k="Retención en garantía a origen (%)"><input inputMode="decimal" value={v.retencion_pct} onInput={set('retencion_pct')} /></Campo>
        <Campo k="Régimen de IVA"><select value={v.regimen_iva} onChange={set('regimen_iva')}><option value="ordinario">{REGIMEN.ordinario}</option><option value="isp">{REGIMEN.isp}</option></select></Campo>
        {v.regimen_iva !== 'isp' && <Campo k="Tipo de IVA"><select value={v.tipo_iva} onChange={set('tipo_iva')}><option value="21">21 %</option><option value="10">10 %</option><option value="4">4 %</option></select></Campo>}
        <Campo k="Nota (origen del dato)"><input value={v.nota} maxLength={500} onInput={set('nota')} /></Campo>
      </div>
      <Campo k="Aviso de la obra (sale arriba en su ficha; vacío, sin aviso)"><textarea rows={3} maxLength={300} value={avisoObra ?? ''} disabled={avisoObra == null} onInput={(e) => setAvisoObra(e.target.value)} /></Campo>
      <div class="acciones"><button type="button" class="btn btn-pri" disabled={busy || avisoObra == null} onClick={guardar}>Guardar condiciones</button>{cerrar && <button type="button" class="btn btn-sec" onClick={cerrar}>Cancelar</button>}</div>
    </div>
  );
}

// #/certificaciones: todas (la bandeja de Inicio enlaza aquí los borradores)
export function TodasCertificaciones({ base }) {
  const [filas, setFilas] = useState(null);
  const [sel, setSel] = useState(null);
  useEffect(() => {
    leer(supabase.from('certificaciones').select('id,obra_id,numero,fecha,importe_origen,importe_actual,estado').eq('marca', MARCA).order('fecha', { ascending: false }))
      .then(setFilas).catch(() => setFilas([]));
  }, []);
  const obra = (x) => nombreObra(porId(base.obras, x.obra_id));
  const ir = (x) => x && (location.hash = `#/obra/${x.obra_id}/certificaciones`);
  useTeclas({ enter: () => ir(porId(filas, sel)) }, [sel, filas]);
  return (
    <>
      <header class="cab"><h1>Certificaciones</h1><span class="sub">De todas las obras. Se hacen y se emiten desde la ficha de la obra.</span></header>
      <TablaPro id="certificaciones" filas={filas} sel={sel} onSel={(i) => (i === sel ? ir(porId(filas, i)) : setSel(i))} vacio="No hay certificaciones."
        marcar pie={<>Clic de nuevo o <kbd>Intro</kbd>: abrir en su obra</>}
        cols={[
          { id: 'obra', t: 'Obra', f: (x) => <a class="trunc enlace-obra" href={`#/obra/${x.obra_id}/certificaciones`}>{obra(x)}</a>, v: obra, agrupar: true, cls: 'c-ancha' },
          { id: 'numero', t: 'Nº', f: (x) => x.numero, v: (x) => x.numero, cls: 'c-corta' },
          { id: 'fecha', t: 'Fecha', f: (x) => fecha(x.fecha), v: (x) => x.fecha, cls: 'c-fecha' },
          { id: 'actual', t: 'Actual', f: (x) => eur(x.importe_actual), v: (x) => n(x.importe_actual), cls: 'num c-imp', suma: true },
          { id: 'estado', t: 'Estado', f: (x) => <EstadoCert e={x.estado} />, v: (x) => estadoCert(x.estado)[0], agrupar: true, cls: 'c-numero' },
        ]} />
    </>
  );
}

// ---------- Documentos (R3): albaranes, recibos y otros de la obra (se suben desde la app) ----------
const DOC_TIPOS = { albaran: 'Albarán', recibo: 'Recibo', factura: 'Factura', otro: 'Otro' };
const tamano = (b) => (b == null ? '' : b < 1048576 ? `${Math.max(1, Math.round(b / 1024))} kB` : `${num(b / 1048576, 1)} MB`);
function Documentos({ id }) {
  const [filas, setFilas] = useState(null);
  const [sel, setSel] = useState(null);
  const [aviso, setAviso] = useState('');
  useEffect(() => {
    Promise.all([
      leer(supabase.from('obra_documentos').select('id,tipo,proveedor,fecha,nota,ruta,nombre,bytes,creado_en').eq('obra_id', id).order('fecha', { ascending: false })),
      veCostes() ? leer(supabase.from('obra_documentos_importes').select('id,importe').eq('obra_id', id)).catch(() => []) : [],
    ]).then(([d, imp]) => { const m = new Map(imp.map((x) => [x.id, x.importe])); setFilas(d.map((x) => ({ ...x, importe: m.get(x.id) ?? null }))); })
      .catch((e) => { setAviso(msg(e)); setFilas([]); });
  }, [id]);
  const abrir = async (x) => {
    setAviso('');
    // La ventana se abre dentro del clic (Safari bloquea window.open tras un await)
    const w = window.open('', '_blank');
    const { data, error } = await supabase.storage.from('obra-docs').createSignedUrl(x.ruta, 600);
    if (error || !data) { if (w) w.close(); setAviso(msg(error || 'No se pudo abrir el documento.')); }
    else if (w) { w.opener = null; w.location = data.signedUrl; } else window.open(data.signedUrl, '_blank', 'noopener');
  };
  useTeclas({ enter: () => { const x = porId(filas, sel); if (x) abrir(x); } }, [filas, sel]);
  return (
    <div class="obra-cuerpo">
      {aviso && <div class="aviso aviso-error">{aviso}</div>}
      {filas && !filas.length ? (
        <Vacio accion="Abrir la app" onAccion={() => { location.href = '/'; }}>Esta obra aún no tiene albaranes, recibos ni otros documentos. Se suben desde la app, en la ficha de la obra (Documentos).</Vacio>
      ) : (
        <TablaPro id="obra-documentos" filas={filas} sel={sel} onSel={setSel} vacio=""
          pie={filas && <>{filas.length} documentos · <kbd>Intro</kbd> abrir el seleccionado</>}
          cols={[
            { id: 'fecha', t: 'Fecha', f: (x) => fecha(x.fecha || x.creado_en), v: (x) => x.fecha || x.creado_en, cls: 'c-fecha' },
            { id: 'tipo', t: 'Tipo', f: (x) => DOC_TIPOS[x.tipo] || 'Documento', v: (x) => DOC_TIPOS[x.tipo] || 'Documento', agrupar: true, cls: 'c-numero' },
            { id: 'doc', t: 'Documento', f: (x) => <div class="trunc">{x.nombre || x.nota || 'Sin nombre'}</div>, v: (x) => x.nombre || x.nota },
            { id: 'prov', t: 'Proveedor', f: (x) => <div class="trunc">{x.proveedor}</div>, v: (x) => x.proveedor, agrupar: true },
            { id: 'importe', t: 'Importe', f: (x) => eur(x.importe), v: (x) => n(x.importe), cls: 'num c-imp', suma: true, coste: true },
            { id: 'tam', t: 'Tamaño', f: (x) => tamano(x.bytes), v: (x) => x.bytes, cls: 'num c-numero', oculta: true },
            { id: 'abrir', t: '', f: (x) => <button class="btn btn-sec btn-peq" onClick={(e) => { e.stopPropagation(); abrir(x); }}>Abrir</button>, v: () => '', cls: 'c-numero' },
          ]} />
      )}
    </div>
  );
}

// ---------- Historial (R3): auditoría X8 de la obra y de lo que cuelga de ella. Solo lectura. ----------
export const TABLAS = {
  obras: 'Obra', obra_fases: 'Fase', obra_capitulos: 'Capítulo', obra_partidas: 'Partida', obra_empleados: 'Equipo', obra_costes: 'Coste',
  obra_presupuesto_versiones: 'Versión de presupuesto', certificaciones: 'Certificación', certificacion_lineas: 'Línea de certificación',
  facturas_emitidas: 'Factura emitida', facturas_recibidas: 'Factura recibida', teso_gasto_lineas: 'Gasto', planificacion: 'Planificación',
  imputaciones: 'Horas imputadas', presupuestos: 'Presupuesto',
  // R8: el resto de tablas auditadas (Ajustes › Auditoría)
  empleados: 'Persona', fichajes: 'Fichaje', empleado_costes: 'Coste de persona', documentos_laborales: 'Documento laboral', jornada_laboral: 'Jornada laboral',
  teso_cuentas: 'Cuenta bancaria', teso_terceros: 'Proveedor o cliente', teso_movimientos: 'Movimiento bancario', teso_gastos: 'Gasto (cabecera)', teso_conciliacion: 'Conciliación',
  teso_saldos_terceros: 'Saldo con tercero', teso_saldos_aplicaciones: 'Aplicación de saldo', teso_cobros_emitidas: 'Cobro de factura', teso_previsiones: 'Previsión de tesorería',
  usuario_marcas: 'Acceso a empresa', usuario_permisos: 'Permiso', informes_programados: 'Informe programado', informe_destinatarios: 'Destinatario de informe',
};
export const ACCION = { I: ['Alta', 'ok'], U: ['Cambio', 'in'], D: ['Baja', 'ko'] };
const CAMPOS = { pct: 'avance', numero: 'número', codigo: 'código', medicion: 'medición', importe_actual: 'importe', importe_origen: 'a origen', coste_objetivo: 'coste objetivo', hecha_en: 'hecha', no_aplica: 'no aplica', fecha_prevista: 'fecha prevista', aprobado_ref: 'referencia', base_inicio: 'inicio base', base_fin: 'fin base', resumen: 'resumen', poblacion: 'población' };
const valorAud = (x) => (x == null ? '—' : typeof x === 'boolean' ? (x ? 'sí' : 'no') : typeof x === 'object' ? '…'
  : /^[0-9a-f]{8}-[0-9a-f]{4}-/.test(String(x)) ? '(referencia)' : /^\d{4}-\d{2}-\d{2}/.test(String(x)) ? fecha(x) : String(x).replace(/_/g, ' ').slice(0, 40));
export const detalleAud = (a) => Object.entries(a.cambios || {}).filter(([k]) => !/(^id$|_id$|^marca$|^orden$)/.test(k)).slice(0, 4)
  .map(([k, v]) => `${CAMPOS[k] || k.replace(/_/g, ' ')}: ${!Array.isArray(v) ? valorAud(v) : a.accion === 'U' ? `${valorAud(v[0])} → ${valorAud(v[1])}` : valorAud(a.accion === 'D' ? v[0] : v[1])}`).join(' · ');
const TOPE = 500;
function Historial({ id, base }) {
  const [filas, setFilas] = useState(null);
  const [sel, setSel] = useState(null);
  const [aviso, setAviso] = useState('');
  useEffect(() => {
    (async () => {
      // Lo que cuelga de la obra: sus filas se auditan por su propio id
      const [fases, caps, parts, certs, fe] = await Promise.all([
        leer(supabase.from('obra_fases').select('id,nombre').eq('obra_id', id)),
        leer(supabase.from('obra_capitulos').select('id,nombre').eq('obra_id', id)),
        leer(supabase.from('obra_partidas').select('id,codigo,resumen').eq('obra_id', id)),
        leer(supabase.from('certificaciones').select('id,numero').eq('obra_id', id).eq('marca', MARCA)),
        leer(supabase.from('facturas_emitidas').select('id,numero').eq('obra_id', id).eq('marca', MARCA)),
      ]);
      const nombres = new Map([[id, ''], ...fases.map((x) => [x.id, x.nombre]), ...caps.map((x) => [x.id, x.nombre]), ...parts.map((x) => [x.id, `${x.codigo || ''} ${x.resumen || ''}`.trim()]),
        ...certs.map((x) => [x.id, `nº ${x.numero}`]), ...fe.map((x) => [x.id, x.numero])]);
      const ids = [...nombres.keys()];
      const q = () => supabase.from('auditoria').select('id,tabla,registro_id,accion,cambios,usuario,en').eq('marca', MARCA).order('en', { ascending: false }).limit(TOPE);
      const trozos = [];
      for (let i = 0; i < ids.length; i += 120) trozos.push(ids.slice(i, i + 120));
      // + altas y bajas de cualquier tabla con esta obra (gastos, equipo, planificación…)
      const res = await Promise.all([...trozos.map((t) => leer(q().in('registro_id', t))), leer(q().contains('cambios', { obra_id: [id] }))]);
      const vistos = new Set();
      const todas = res.flat().filter((a) => !vistos.has(a.id) && vistos.add(a.id)).sort((a, b) => String(b.en).localeCompare(String(a.en))).slice(0, TOPE);
      const us = [...new Set(todas.map((a) => a.usuario).filter(Boolean))];
      const quien = new Map((us.length ? await leer(supabase.from('empleados').select('nombre,nombre_completo,user_id').in('user_id', us)).catch(() => []) : []).map((e) => [e.user_id, e.nombre_completo || e.nombre]));
      setFilas(todas.map((a) => ({ ...a, quien: a.usuario ? quien.get(a.usuario) || 'Otro usuario' : 'Sistema', que: [TABLAS[a.tabla] || a.tabla.replace(/_/g, ' '), nombres.get(a.registro_id)].filter(Boolean).join(' · '), detalle: detalleAud(a) })));
    })().catch((e) => { setAviso(msg(e)); setFilas([]); });
  }, [id]);
  return (
    <div class="obra-cuerpo">
      <p class="sub">Quién cambió qué y cuándo en la obra, su presupuesto, fases, certificaciones y equipo. Solo lectura: el registro no se puede modificar.</p>
      {aviso && <div class="aviso aviso-error">{aviso}</div>}
      <TablaPro id="obra-historial" filas={filas} sel={sel} onSel={setSel} vacio="Sin cambios registrados en esta obra todavía."
        pie={filas && <>{filas.length === TOPE ? `Últimos ${TOPE} cambios` : `${filas.length} cambios`}</>}
        cols={[
          { id: 'en', t: 'Cuándo', f: (a) => new Date(a.en).toLocaleString('es-ES', { dateStyle: 'short', timeStyle: 'short' }), v: (a) => a.en, cls: 'c-media' },
          { id: 'quien', t: 'Quién', f: (a) => <div class="trunc">{a.quien}</div>, v: (a) => a.quien, agrupar: true, cls: 'c-media' },
          { id: 'accion', t: 'Acción', f: (a) => { const [t, tono] = ACCION[a.accion] || ['Cambio', 'gr']; return <Estado tono={tono}>{t}</Estado>; }, v: (a) => (ACCION[a.accion] || ['Cambio'])[0], agrupar: true, cls: 'c-numero' },
          { id: 'que', t: 'Qué', f: (a) => <div class="trunc">{a.que}</div>, v: (a) => a.que, cls: 'c-ancha' },
          { id: 'detalle', t: 'Detalle', f: (a) => <div class="trunc" title={a.detalle}>{a.detalle}</div>, v: (a) => a.detalle },
        ]} />
    </div>
  );
}
