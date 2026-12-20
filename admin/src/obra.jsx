// Ficha de obra por pestañas (X4, BEN-SIS-MEM-008) con el presupuesto de obra y las
// certificaciones (X5, MEM-009). Ruta: #/obra/<id>/<pestaña>. Solo Administración (RLS).
// Lo emitido no se edita nunca (regla 7): se regulariza en la certificación siguiente.
import { useEffect, useMemo, useState } from 'preact/hooks';
import { supabase, leer, MARCA } from './datos.js';
import { eur, fecha, pct, num, nombreObra, porId, hoyIso, mesTxt, trimestre } from './util.js';
import { Dato, Campo, Esqueleto, Dividido, Visor, urlVisor, EnlaceDrive, useTeclas, Kpi, Estado } from './comun.jsx';
import { TablaPro } from './tablapro.jsx';
import { Lineas } from './grafico.jsx';

export const PESTANAS = [['resumen', 'Resumen'], ['presupuesto', 'Presupuesto'], ['coste', 'Coste'], ['mano-obra', 'Mano de obra'], ['compras', 'Compras y gastos'], ['certificaciones', 'Certificaciones']];
const CLASE = { adicional: 'AD', contradictorio: 'PC' };
const n = (x) => (x == null || x === '' ? null : Number(x));
const vigente = (p) => p.clase === 'contrato' || (p.aprobado && (p.clase === 'adicional' || (p.clase === 'contradictorio' && !p.sustituye_id)));
const pendiente = (p) => p.clase !== 'contrato' && !p.aprobado;
const importe = (p) => (n(p.medicion) != null && n(p.precio) != null ? Math.round(n(p.medicion) * n(p.precio) * 100) / 100 : null);
const msg = (e) => (e && e.message) || String(e);

// Presupuesto de la obra: capítulos, partidas (sin precio) y precios (vista solo para quien ve costes)
async function cargarPresupuesto(obra) {
  const [caps, partidas, precios] = await Promise.all([
    leer(supabase.from('obra_capitulos').select('id,nombre,orden').eq('obra_id', obra).order('orden')),
    leer(supabase.from('obra_partidas').select('id,capitulo_id,codigo,resumen,unidad,medicion,orden,clase,aprobado,aprobado_ref,sustituye_id').eq('obra_id', obra).order('orden')),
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

// #/obra sin id: lista de obras con su economía
export function Obras({ base }) {
  const [filas, setFilas] = useState(null);
  const [sel, setSel] = useState(null);
  const [aviso, setAviso] = useState('');
  const [estado, setEstado] = useState('marcha');
  useEffect(() => {
    leer(supabase.from('v_obra_margen').select('*').eq('marca', MARCA).order('numero', { ascending: false }))
      .then((r) => setFilas(r.map((o) => ({ ...o, id: o.obra_id })))).catch((e) => { setFilas([]); setAviso(msg(e)); });
  }, []);
  const ver = useMemo(() => (filas ? filas.filter((o) => !estado || (estado === 'marcha' ? ['planificada', 'en_curso'].includes(o.estado) : o.estado === estado)) : null), [filas, estado]);
  useTeclas({ enter: () => sel && (location.hash = `#/obra/${sel}`) }, [sel]);
  return (
    <>
      <header class="cab"><h1>Obras</h1><span class="sub">Venta, coste y margen de cada obra. Elige una para ver su ficha.</span></header>
      {aviso && <div class="aviso aviso-error">{aviso}</div>}
      <div class="filtros"><div class="segmentos">{[['marcha', 'En marcha'], ['cerrada', 'Cerradas'], ['', 'Todas']].map(([k, t]) => <button class={estado === k ? 'on' : ''} onClick={() => setEstado(k)}>{t}</button>)}</div></div>
      <TablaPro id="obras" filas={ver} sel={sel} onSel={setSel} vacio="No hay obras con este filtro." filtros={{ estado }} ponFiltros={(x) => setEstado(x.estado ?? 'marcha')}
        marcar chips={estado ? [{ t: `Estado: ${estado === 'marcha' ? 'en marcha' : estadoObra(estado)[0].toLowerCase()}`, quitar: () => setEstado('') }] : []}
        pie={<>{(ver || []).length} obras · <kbd>Intro</kbd> abrir la ficha</>}
        cols={[
          { id: 'obra', t: 'Obra', f: (o) => <a class="trunc enlace-obra" href={`#/obra/${o.obra_id}`}>{o.codigo} · {o.nombre}</a>, v: (o) => o.codigo, cls: 'c-ancha' },
          { id: 'cliente', t: 'Cliente', f: (o) => <div class="trunc">{o.cliente}</div>, v: (o) => o.cliente, oculta: true },
          { id: 'estado', t: 'Estado', f: (o) => <EstadoObra e={o.estado} />, v: (o) => estadoObra(o.estado)[0], cls: 'c-numero', agrupar: true },
          { id: 'venta', t: 'Venta vigente', f: (o) => eur(o.venta_presupuestada), v: (o) => n(o.venta_presupuestada), cls: 'num c-imp', suma: true },
          { id: 'cert', t: 'Certificado', f: (o) => eur(o.certificado), v: (o) => n(o.certificado), cls: 'num c-imp', suma: true },
          { id: 'gastado', t: 'Gastado', f: (o) => eur(o.gastado), v: (o) => n(o.gastado), cls: 'num c-imp', suma: true },
          { id: 'mdev', t: 'Margen devengado', f: (o) => pct(o.margen_devengado_pct), v: (o) => n(o.margen_devengado_pct), cls: 'num c-numero' },
          { id: 'avisos', t: 'Avisos', f: (o) => <Avisos m={o} corto />, v: (o) => (o.mano_obra_completa === false ? 'mano de obra incompleta' : ''), cls: 'c-ancha' },
        ]} />
    </>
  );
}

// Estado de obra en texto (nunca el código interno) con su color
const ESTADO_OBRA = { planificada: ['Planificada', 'in'], en_curso: ['En curso', 'ok'], cerrada: ['Cerrada', 'gr'] };
const estadoObra = (e) => ESTADO_OBRA[e] || [String(e || '—').replace(/_/g, ' '), 'gr'];
export const EstadoObra = ({ e }) => { const [t, tono] = estadoObra(e); return <Estado tono={tono}>{t}</Estado>; };
// Certificación: estado en texto (nunca el código interno). Emitida con factura: «Facturada».
const ESTADO_CERT = { borrador: ['Borrador', 'av'], emitida: ['Emitida', 'in'], anulada: ['Anulada', 'gr'] };
const estadoCert = (e, facturada) => (facturada && e === 'emitida' ? ['Facturada', 'ok'] : ESTADO_CERT[e] || [String(e || '—').replace(/_/g, ' '), 'gr']);
const EstadoCert = ({ e, facturada }) => { const [t, tono] = estadoCert(e, facturada); return <Estado tono={tono}>{t}</Estado>; };

const Avisos = ({ m, corto }) => (
  <>
    {m.mano_obra_completa === false && <span class="chip chip-aviso">mano de obra incompleta{corto ? '' : ` (${num(m.horas_sin_coste, 1)} h sin coste/hora)`}</span>}
    {Number(m.pendiente_aprobar) > 0 && <span class="chip chip-aviso">AD/PC pendiente de confirmar{corto ? '' : ` · ${eur(m.pendiente_aprobar)}`}</span>}
    {Number(m.partidas_sin_importe) > 0 && <span class="chip chip-aviso">{m.partidas_sin_importe} partidas sin importe</span>}
  </>
);

export function Obra({ base, id, pestana }) {
  const tab = PESTANAS.some(([k]) => k === pestana) ? pestana : 'resumen';
  const [m, setM] = useState(null);
  const [aviso, setAviso] = useState('');
  const [vuelta, setVuelta] = useState(0);   // recargar tras una acción
  const obra = porId(base.obras, id);
  useEffect(() => {
    setM(null);
    Promise.all([
      leer(supabase.from('v_obra_margen').select('*').eq('obra_id', id).maybeSingle()),
      leer(supabase.rpc('obra_venta', { p_marca: MARCA }).eq('obra_id', id).maybeSingle()),
    ]).then(([mg, v]) => setM({ ...(mg || {}), venta: v || {} })).catch((e) => { setAviso(msg(e)); setM({ venta: {} }); });
  }, [id, vuelta]);
  const recargar = () => setVuelta((x) => x + 1);
  if (!obra) return <div class="vacio">No se encuentra la obra (o no es de BENSOL). <a href="#/obra">Ver obras</a></div>;
  return (
    <div class="obra">
      <div class="ficha-cab">
        <header class="cab cab-obra"><h1>{nombreObra(obra)}</h1><EstadoObra e={obra.estado} /></header>
        <div class="meta">{obra.cliente && <span>Cliente <b>{obra.cliente}</b></span>}{obra.poblacion && <span>Población <b>{obra.poblacion}</b></span>}</div>
        <nav class="pestanas pestanas-obra">{PESTANAS.map(([k, t]) => <a href={`#/obra/${id}/${k}`} class={tab === k ? 'on' : ''}>{t}</a>)}</nav>
      </div>
      {aviso && <div class="aviso aviso-error">{aviso}</div>}
      {!m ? <Esqueleto />
        : tab === 'resumen' ? <Resumen id={id} m={m} base={base} />
        : tab === 'presupuesto' ? <Presupuesto id={id} m={m} recargar={recargar} />
        : tab === 'coste' ? <Coste id={id} />
        : tab === 'mano-obra' ? <ManoObra id={id} m={m} />
        : tab === 'compras' ? <Compras id={id} base={base} />
        : <Certificaciones id={id} m={m} recargar={recargar} />}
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
  const cert = n(m.certificado) || 0;
  const avance = venta > 0 ? Math.min(100, (100 * cert) / venta) : 0;
  return (
    <div class="obra-cuerpo">
      <div class="avisos-linea"><Avisos m={{ ...m, pendiente_aprobar: v.pendiente_aprobar ?? m.pendiente_aprobar, partidas_sin_importe: v.partidas_sin_importe ?? m.partidas_sin_importe }} /></div>
      <div class="tarjetas">
        <Kpi e="Venta vigente" v={eur(venta)} nota={`contrato ${eur(v.venta_contrato ?? m.venta_contrato)} · AD ${eur(v.adicionales ?? m.adicionales)} · PC ${eur(v.contradictorios ?? m.contradictorios)}`} />
        <Kpi e="Certificado" v={eur(m.certificado)} nota={`${m.cert_n || 0} certificaciones · pendiente ${eur(m.pendiente_certificar)}`} />
        <Kpi e="Facturado" v={eur(m.facturado)} nota={`anticipos ${eur(m.anticipos)}${Number(m.facturado_sin_cert) ? ` · sin certificación ${eur(m.facturado_sin_cert)}` : ''}`} />
        <Kpi e="Gastado" v={eur(m.gastado)} nota={`mano de obra ${eur(m.coste_mano_obra_real)} · material ${eur(m.coste_material_real)}`} />
      </div>
      <div class="tarjetas">
        <Kpi e="Margen previsto" v={eur(m.margen_previsto)} nota={`coste objetivo ${eur(v.coste_objetivo ?? m.coste_previsto)}${Number(v.partidas_sin_objetivo) ? ` · ${v.partidas_sin_objetivo} partidas sin objetivo` : ''}`} />
        <Kpi e="Margen devengado" v={eur(m.margen_devengado)} falta={Number(m.margen_devengado) < 0} aviso={Number(m.margen_devengado) < 0} nota={`${pct(m.margen_devengado_pct)} sobre lo devengado (${eur(m.ingreso_devengado)})`} />
        <Kpi e="Margen real (a hoy)" v={eur(m.margen_real)} falta={Number(m.margen_real) < 0} aviso={Number(m.margen_real) < 0} nota={`${pct(m.margen_real_pct)} · desviación ${eur(m.desviacion)}`} />
      </div>
      <div class="barra-avance" role="img" aria-label={`Certificado ${Math.round(avance)} % de la venta`}><div style={{ width: avance + '%' }} /><span>Certificado frente a venta: {pct(avance)}</span></div>
      <h2>Venta, certificado y gastado acumulados</h2>
      {!serie ? <Esqueleto n={3} /> : <Lineas titulo="Venta, certificado y gastado acumulados por mes" x={serie.x} series={[
        { t: 'Venta vigente', cls: 'g-venta', v: serie.x.map(() => venta) },
        { t: 'Certificado', cls: 'g-cert', v: serie.cert },
        { t: 'Gastado', cls: 'g-gasto', v: serie.gas },
      ]} />}
      {serie && serie.resto >= 0.01 && <p class="sub">El gastado incluye {eur(serie.resto)} sin fecha de mes (materiales de partes, horas extra u otros apuntes): se suman al último mes de la curva.</p>}
      {serie && serie.resto <= -0.01 && <p class="sub">Lo repartido por meses suma {eur(-serie.resto)} más que el gastado de la obra: la curva se ajusta en proporción para terminar en {eur(m.gastado)}.</p>}
    </div>
  );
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
  const hacer = async (fn, ok) => {
    setBusy(true); setAviso(''); setHecho('');
    try { const r = await fn(); setHecho(ok(r)); await cargar(); recargar(); } catch (e) { setAviso(msg(e)); }
    setBusy(false);
  };
  const doCongelar = (e) => { e.preventDefault(); if (!congelar.trim()) return; hacer(() => leer(supabase.rpc('obra_presupuesto_congelar', { p_obra: id, p_motivo: congelar.trim() })), (v) => { setCongelar(null); return `Versión R${String(v).padStart(2, '0')} congelada.`; }); };

  return (
    <div class="obra-cuerpo">
      <div class="filtros">
        <span><b>Venta vigente {eur(total)}</b> <span class="sub">· {(filas || []).length} partidas{Number(m.venta && m.venta.pendiente_aprobar) ? ` · AD/PC pendiente de confirmar ${eur(m.venta.pendiente_aprobar)}` : ''}</span></span>
        <div class="acciones">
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
        <TablaPro id="obra-presupuesto" filas={filas} sel={sel} onSel={setSel} vacio="La obra no tiene presupuesto cargado (se carga desde la app: Obra › Presupuesto)."
          pie={<>{(filas || []).length} partidas · venta vigente <b>{eur(total)}</b> · coste objetivo {eur((filas || []).filter(vigente).reduce((a, x) => a + (n(x.medicion) || 0) * (n(x.coste_objetivo) || 0), 0))}</>}
          cols={[
            { id: 'capitulo', t: 'Capítulo', f: (x) => <div class="trunc">{x.capitulo}</div>, v: (x) => x.capitulo, agrupar: true, oculta: true },
            { id: 'codigo', t: 'Código', f: (x) => <div class="trunc">{x.codigo}</div>, v: (x) => x.codigo, cls: 'c-numero' },
            { id: 'resumen', t: 'Resumen', f: (x) => <div class="trunc">{CLASE[x.clase] && <span class={'chip insignia' + (pendiente(x) ? ' chip-aviso' : '')} title={pendiente(x) ? 'Pendiente de confirmar' : `Aprobado · ${x.aprobado_ref || ''}`}>{CLASE[x.clase]}{pendiente(x) ? ' · pendiente de confirmar' : ''}</span>} {x.resumen}</div>, v: (x) => x.resumen },
            { id: 'ud', t: 'Ud', f: (x) => x.unidad, v: (x) => x.unidad, cls: 'c-corta' },
            { id: 'medicion', t: 'Medición', f: (x) => num(x.medicion, 3), v: (x) => n(x.medicion), cls: 'num c-numero' },
            { id: 'precio', t: 'Precio', f: (x) => eur(x.precio), v: (x) => n(x.precio), cls: 'num c-imp' },
            { id: 'importe', t: 'Importe', f: (x) => <span class={vigente(x) ? '' : 'sub'}>{eur(importe(x))}</span>, v: (x) => (vigente(x) ? importe(x) : 0), cls: 'num c-imp', suma: true },
            { id: 'objetivo', t: 'Coste objetivo', f: (x) => (x.coste_objetivo == null ? <span class="sub">—</span> : eur(x.coste_objetivo)), v: (x) => n(x.coste_objetivo), cls: 'num c-imp' },
            { id: 'margen', t: 'Margen', f: (x) => (n(x.precio) && x.coste_objetivo != null ? pct((100 * (n(x.precio) - n(x.coste_objetivo))) / n(x.precio)) : '—'), v: (x) => (n(x.precio) && x.coste_objetivo != null ? (n(x.precio) - n(x.coste_objetivo)) / n(x.precio) : null), cls: 'num c-numero' },
          ]} />
        <aside class="detalle">{p ? <FichaPartida key={p.id} p={p} busy={busy} hacer={hacer} /> : <div class="vacio">Elige una partida.</div>}</aside>
      </Dividido>
      <Versiones versiones={versiones} actual={filas || []} />
    </div>
  );
}

function FichaPartida({ p, busy, hacer }) {
  const [obj, setObj] = useState(p.coste_objetivo ?? '');
  const [ref, setRef] = useState('');
  const guardarObj = (e) => {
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
        <Dato k="Precio">{eur(p.precio)}</Dato>
        <Dato k="Importe">{eur(importe(p))}</Dato>
        <Dato k="Clase">{p.clase === 'contrato' ? 'Contrato' : `${CLASE[p.clase]} · ${p.aprobado ? 'aprobado' : 'pendiente de confirmar'}`}</Dato>
        {p.aprobado_ref && <Dato k="Referencia">{p.aprobado_ref}</Dato>}
        {!vigente(p) && <Dato k="Venta">No suma a la venta vigente</Dato>}
      </div>
      <form onSubmit={guardarObj}>
        <Campo k="Coste objetivo por unidad (€)"><input inputMode="decimal" value={obj} onInput={(e) => setObj(e.target.value)} placeholder="Sin objetivo" /></Campo>
        <div class="acciones"><button class="btn btn-pri" disabled={busy}>Guardar coste objetivo</button><span class="sub">Intro guarda</span></div>
      </form>
      {pendiente(p) && (
        <form class="acciones-bloque" onSubmit={aprobar}>
          <div class="aviso sin-red">{CLASE[p.clase]} pendiente de confirmar: no suma a la venta hasta aprobarlo.</div>
          {(p.medicion == null || p.precio == null) && <div class="falta">Necesita medición y precio para aprobarse.</div>}
          <Campo k="Referencia de la aprobación (acta, correo, firma…)"><input value={ref} maxLength={200} onInput={(e) => setRef(e.target.value)} /></Campo>
          <div class="acciones"><button class="btn btn-pri" disabled={busy || !ref.trim() || p.medicion == null || p.precio == null}>Aprobar {CLASE[p.clase]}</button></div>
        </form>
      )}
    </div>
  );
}

// Comparador de versiones (en el cliente, desde el jsonb de cada versión)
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
              {cmp.altas.map((p) => <tr><td><span class="chip">Alta</span></td><td>{p.codigo}</td><td class="trunc">{p.resumen}</td><td class="num">—</td><td class="num">{num(p.medicion, 3)} × {eur(p.precio)}</td></tr>)}
              {cmp.bajas.map((p) => <tr><td><span class="chip falta">Baja</span></td><td>{p.codigo}</td><td class="trunc">{p.resumen}</td><td class="num">{num(p.medicion, 3)} × {eur(p.precio)}</td><td class="num">—</td></tr>)}
              {cmp.cambios.map(({ antes, ahora }) => <tr><td><span class="chip chip-aviso">Cambio</span></td><td>{ahora.codigo}</td><td class="trunc">{ahora.resumen}</td><td class="num">{num(antes.medicion, 3)} × {eur(antes.precio)}{antes.aprobado ? '' : antes.clase !== 'contrato' ? ' (pte.)' : ''}</td><td class="num">{num(ahora.medicion, 3)} × {eur(ahora.precio)}{ahora.aprobado ? '' : ahora.clase !== 'contrato' ? ' (pte.)' : ''}</td></tr>)}
              {!cmp.altas.length && !cmp.bajas.length && !cmp.cambios.length && <tr><td colSpan={5} class="sub">Sin diferencias.</td></tr>}
            </tbody>
          </table></div>
        )}
      </>}
    </section>
  );
}

// ---------- Coste: objetivo frente a real por capítulo ----------
function Coste({ id }) {
  const [filas, setFilas] = useState(null);
  const [aviso, setAviso] = useState('');
  useEffect(() => {
    Promise.all([
      cargarPresupuesto(id),
      leer(supabase.rpc('margen_obra_partidas', { p_obra: id })),
      leer(supabase.from('teso_gasto_lineas').select('capitulo,importe, gasto:teso_gastos!inner(marca)').eq('obra_id', id).eq('gasto.marca', MARCA)),
    ]).then(([p, mo, g]) => {
      const caps = new Map();
      const de = (nombre) => { const k = nombre || 'Sin capítulo'; if (!caps.has(k)) caps.set(k, { id: k, capitulo: k, venta: 0, objetivo: 0, sinObj: 0, mo: 0, gastos: 0 }); return caps.get(k); };
      p.partidas.filter(vigente).forEach((x) => { const c = de(x.capitulo); c.venta += importe(x) || 0; if (x.coste_objetivo == null) c.sinObj++; else c.objetivo += (n(x.medicion) || 0) * n(x.coste_objetivo); });
      mo.forEach((x) => { de(x.capitulo).mo += n(x.coste_mano_obra) || 0; });
      g.forEach((x) => { de(x.capitulo).gastos += n(x.importe) || 0; });
      setFilas([...caps.values()]);
    }).catch((e) => { setAviso(msg(e)); setFilas([]); });
  }, [id]);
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
    <div class="obra-cuerpo">
      {m.mano_obra_completa === false && <div class="aviso sin-red">Mano de obra incompleta ({num(m.horas_sin_coste, 1)} h sin coste/hora{Number(m.dias_sin_coste) ? `, ${m.dias_sin_coste} días` : ''}): el coste real sale por debajo. <a href="#/personal">Poner el coste/hora en Personal ›</a></div>}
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
              <a class="btn btn-sec" href={`#/tesoreria/gastos/${f.gasto.id}`}>Ver gasto</a>
            </div>
          </div>
        ) : <div class="vacio">Elige una línea.</div>}</aside>
      </Dividido>
    </div>
  );
}

// ---------- Certificaciones (X5): borrador → Emitir → Facturar ----------
function Certificaciones({ id, m, recargar }) {
  const [d, setD] = useState(null);
  const [sel, setSel] = useState(null);
  const [aviso, setAviso] = useState('');
  const [hecho, setHecho] = useState('');
  const [busy, setBusy] = useState(false);
  const cargar = () => Promise.all([
    leer(supabase.from('certificaciones').select('*').eq('obra_id', id).eq('marca', MARCA).order('numero')),
    leer(supabase.from('facturas_emitidas').select('id,serie,numero,fecha,base,tipo_iva,cuota_iva,total,retencion_garantia,estado,certificacion_id,rectifica_id,clave_operacion,vencimiento').eq('obra_id', id).eq('marca', MARCA)),
    cargarPresupuesto(id),
  ]).then(async ([c, f, p]) => {
    const lin = c.length ? await leer(supabase.from('certificacion_lineas').select('id,certificacion_id,partida_id,cantidad_origen,precio,importe_origen').in('certificacion_id', c.map((x) => x.id))) : [];
    setD({ certs: c, facturas: f, partidas: p.partidas, lineas: lin });
  }).catch((e) => { setAviso(msg(e)); setD({ certs: [], facturas: [], partidas: [], lineas: [] }); });
  useEffect(() => { cargar(); }, [id]);
  useEffect(() => { if (d && !d.certs.some((c) => c.id === sel)) setSel((d.certs[d.certs.length - 1] || {}).id || null); }, [d]);
  const hacer = async (fn, ok) => {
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
  return (
    <div class="obra-cuerpo">
      <div class="filtros">
        <span class="sub">Certificado {eur(m.certificado)} de {eur(m.venta && m.venta.venta_vigente)} · lo emitido no se cambia: se regulariza en la siguiente.</span>
        <div class="acciones"><button class="btn btn-pri btn-peq" disabled={busy || !d || !!borrador} title={borrador ? 'Ya hay una en borrador' : ''} onClick={nueva}>Nueva certificación</button></div>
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
          : c.estado === 'borrador' ? <Borrador key={c.id + (d ? d.lineas.length : 0)} c={c} d={d} ultima={ultima} busy={busy} hacer={hacer} />
          : <Emitida key={c.id} c={c} d={d} factura={facDe(c)} busy={busy} hacer={hacer} />}</aside>
      </Dividido>
    </div>
  );
}

function Borrador({ c, d, ultima, busy, hacer }) {
  const [f, setF] = useState({ fecha: c.fecha, periodo_desde: c.periodo_desde || '', periodo_hasta: c.periodo_hasta || '', importe_origen: c.importe_origen, coef_adjudicacion: c.coef_adjudicacion, retencion_pct: c.retencion_pct, nota: c.nota || '' });
  const mias = d.lineas.filter((l) => l.certificacion_id === c.id);
  const antes = ultima ? new Map(d.lineas.filter((l) => l.certificacion_id === ultima.id).map((l) => [l.partida_id, n(l.cantidad_origen)])) : new Map();
  const [cant, setCant] = useState(() => Object.fromEntries(mias.map((l) => [l.partida_id, String(l.cantidad_origen)])));
  const [porLineas, setPorLineas] = useState(mias.length > 0 || !Number(c.importe_origen));
  const [confirmar, setConfirmar] = useState(false);
  const partidas = d.partidas.filter(vigente);
  const sumaLin = partidas.reduce((a, p) => a + (cant[p.id] ? Math.round(Number(String(cant[p.id]).replace(',', '.')) * (n(p.precio) || 0) * 100) / 100 : 0), 0);
  const origen = porLineas ? sumaLin : Number(String(f.importe_origen).replace(',', '.')) || 0;
  const anterior = ultima ? n(ultima.importe_origen) : 0;
  const actual = origen - anterior;
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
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
        <div class="cert-lineas">
          <table class="mini">
            <thead><tr><th>Partida</th><th class="num">Medición</th><th class="num">Anterior</th><th class="num">A origen</th><th class="num">%</th></tr></thead>
            <tbody>{partidas.map((p) => {
              const v = cant[p.id] ?? '';
              const q = Number(String(v).replace(',', '.'));
              return (
                <tr>
                  <td><div class="trunc" title={p.resumen}>{p.codigo} · {p.resumen}</div></td>
                  <td class="num">{num(p.medicion, 3)}</td>
                  <td class="num">{antes.has(p.id) ? num(antes.get(p.id), 3) : '—'}</td>
                  <td class="num"><input class="in-num" inputMode="decimal" aria-label={`Cantidad a origen de ${p.codigo}`} value={v} onInput={(e) => setCant({ ...cant, [p.id]: e.target.value })} /></td>
                  <td class="num"><input class="in-num in-pct" inputMode="decimal" aria-label={`Porcentaje de ${p.codigo}`} value={v !== '' && n(p.medicion) ? Math.round((1000 * q) / n(p.medicion)) / 10 : ''}
                    onChange={(e) => { const x = Number(String(e.target.value).replace(',', '.')); setCant({ ...cant, [p.id]: e.target.value === '' ? '' : String(Math.round(((n(p.medicion) || 0) * x) / 100 * 1000) / 1000) }); }} /></td>
                </tr>
              );
            })}</tbody>
          </table>
          {!partidas.length && <div class="sub">Sin partidas vigentes: usa el importe global.</div>}
        </div>
      )}
      <Campo k="Nota"><input value={f.nota} maxLength={500} onInput={set('nota')} /></Campo>
      <div class="acciones">
        <button class="btn btn-sec" disabled={busy} onClick={guardar}>Guardar borrador</button>
        {!confirmar ? <button class="btn btn-pri" disabled={busy} onClick={() => setConfirmar(true)}>Emitir…</button> : null}
        <button class="btn btn-sec" disabled={busy} onClick={borrar}>Borrar borrador</button>
      </div>
      {confirmar && (
        <div class="confirmar" role="alertdialog" aria-label="Confirmar emisión">
          <b>¿Emitir la certificación nº {c.numero} por {eur(actual)}?</b>
          <p class="sub">Guarda antes los cambios. Una vez emitida no se puede modificar: cualquier corrección va en la siguiente.</p>
          <div class="acciones"><button class="btn btn-pri" disabled={busy} onClick={emitir}>Sí, emitir</button><button class="btn btn-sec" onClick={() => setConfirmar(false)}>Cancelar</button></div>
        </div>
      )}
    </div>
  );
}

function Emitida({ c, d, factura, busy, hacer }) {
  const ultimaSerie = (d.facturas.filter((f) => f.serie).sort((a, b) => String(b.fecha).localeCompare(String(a.fecha)))[0] || {}).serie || '';
  const [f, setF] = useState({ serie: ultimaSerie, numero: '', fecha: hoyIso(), iva: '21', vencimiento: '', motivo: '' });
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const rect = Number(c.importe_actual) < 0;
  const lineas = d.lineas.filter((l) => l.certificacion_id === c.id);
  const facturar = (e) => {
    e.preventDefault();
    hacer(() => leer(supabase.rpc('certificacion_facturar', { p_cert: c.id, p_serie: f.serie.trim(), p_numero: f.numero.trim(), p_fecha: f.fecha, p_tipo_iva: Number(f.iva), p_vencimiento: f.vencimiento || null, p_motivo: rect ? f.motivo.trim() || null : null })),
      () => (rect ? 'Factura rectificativa creada.' : 'Factura creada.'));
  };
  const base = Number(c.importe_actual) || 0;
  return (
    <div class="ficha">
      <div class="etq">Certificación nº {c.numero} · emitida el {fecha(c.fecha)} · solo lectura</div>
      <div class="importe-grande">{eur(c.importe_actual)}</div>
      <div class="datos">
        <Dato k="A origen">{eur(c.importe_origen)}</Dato>
        <Dato k="Anterior">{eur(c.importe_anterior)}</Dato>
        <Dato k="Coef. adjudicación">{num(c.coef_adjudicacion, 4)}</Dato>
        <Dato k="Retención en garantía">{pct(c.retencion_pct)} · {eur((base * (Number(c.retencion_pct) || 0)) / 100)}</Dato>
        {(c.periodo_desde || c.periodo_hasta) && <Dato k="Periodo">{fecha(c.periodo_desde)} – {fecha(c.periodo_hasta)}</Dato>}
        <Dato k="Líneas">{lineas.length ? `${lineas.length} partidas` : 'Importe global'}</Dato>
      </div>
      {c.nota && <p class="nota">{c.nota}</p>}
      <div class="acciones"><EnlaceDrive url={c.drive_url}>PDF en Drive</EnlaceDrive>{!c.drive_url && <span class="sub">Sin PDF en Drive todavía.</span>}</div>
      <h2>Factura</h2>
      {factura ? (
        <div class="datos">
          <Dato k="Número">{factura.serie}{factura.numero}{factura.clave_operacion === 'R1' ? ' · rectificativa' : ''}</Dato>
          <Dato k="Fecha">{fecha(factura.fecha)}</Dato>
          <Dato k="Base">{eur(factura.base)}</Dato>
          <Dato k="IVA">{pct(factura.tipo_iva)} · {eur(factura.cuota_iva)}</Dato>
          <Dato k="Total">{eur(factura.total)}</Dato>
          <Dato k="Vencimiento">{fecha(factura.vencimiento)}</Dato>
        </div>
      ) : base === 0 ? <div class="sub">Importe actual 0: no hay nada que facturar.</div> : (
        <form onSubmit={facturar}>
          {rect && <div class="aviso sin-red">Importe negativo: se hace una factura rectificativa (R1) de la factura de la certificación anterior.</div>}
          <div class="datos">
            <Campo k="Serie"><input value={f.serie} maxLength={20} onInput={set('serie')} /></Campo>
            <Campo k="Número"><input value={f.numero} maxLength={30} required onInput={set('numero')} /></Campo>
            <Campo k="Fecha"><input type="date" value={f.fecha} required onInput={set('fecha')} /></Campo>
            <Campo k="IVA"><select value={f.iva} onChange={set('iva')}><option value="21">21 %</option><option value="10">10 %</option><option value="0">0 % (inversión del sujeto pasivo)</option></select></Campo>
            <Campo k="Vencimiento"><input type="date" value={f.vencimiento} onInput={set('vencimiento')} placeholder="fecha + 30" /></Campo>
            {rect && <Campo k="Motivo de la rectificación"><input value={f.motivo} maxLength={300} onInput={set('motivo')} /></Campo>}
          </div>
          <div class="sub">Base {eur(base)} · IVA {eur((base * Number(f.iva)) / 100)} · total {eur(base + (base * Number(f.iva)) / 100)}. El cliente es el de la última factura de la obra.</div>
          <div class="acciones"><button class="btn btn-pri" disabled={busy || !f.numero.trim()}>{rect ? 'Hacer rectificativa' : 'Facturar'}</button></div>
        </form>
      )}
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
