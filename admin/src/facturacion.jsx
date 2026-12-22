// Facturación (#/facturacion, R6 · BEN-SIS-MEM-015 §3): facturas emitidas, vencidos por tramos,
// retenciones en garantía, libro de emitidas e impuestos (303/111/115, antes en Contabilidad).
// Proyectos (proyectos.jsx) se carga aparte y llega de app.jsx.
// Solo consulta y cara a clientes: desde aquí no se emite, ni se envía, ni se cambia nada.
// Las facturas salen de la certificación de cada obra y los cobros, de la conciliación con el banco.
import { useEffect, useMemo, useState } from 'preact/hooks';
import { supabase, leerTodo, MARCA, esAdmin } from './datos.js';
import { eur, fecha, trimestre, hoyIso, nombreObra, porId, pct } from './util.js';
import { Dato, EnlaceDrive, Dividido, Visor, urlVisor, useTeclas, Estado, Kpi, Esqueleto } from './comun.jsx';
import { TablaPro, celdaCsv } from './tablapro.jsx';
import { Impuestos } from './contabilidad.jsx';

const PESTANAS = [['emitidas', 'Emitidas'], ['vencidos', 'Vencidos'], ['retenciones', 'Retenciones'], ['libro', 'Libro de emitidas'], ['proyectos', 'Proyectos'], ['impuestos', 'Impuestos']];
const n = (x) => Number(x) || 0;
const r2 = (x) => Math.round(x * 100) / 100;
const dias = (desde, hoy) => Math.round((new Date(hoy + 'T12:00') - new Date(String(desde).slice(0, 10) + 'T12:00')) / 864e5);
const msg = (e) => (e && e.message) || String(e);
const SOLO_ADMIN = ['impuestos', 'proyectos'];

// Cobro de cada factura emitida (v_emitida_cobro) con su PDF y la factura que rectifica.
// v_emitida_cobro.pendiente = total − retención IRPF − cobrado. La garantía no va en las facturas (se resta
// antes de facturar): se lleva por obra en v_obra_garantia (G1) y nunca suma aquí.
// · Una rectificativa que resta (pendiente negativo) compensa solo el pendiente de la factura que rectifica
//   (rectifica_id), hasta dejarlo a cero; lo que sobra, o si no tiene original enlazada, va a «A devolver al cliente».
// · cobro: lo que falta por cobrar de cada factura (≥ 0); devolver: lo que hay que devolver (≥ 0);
//   saldo = cobro − devolver (la suma de saldos es la suma de pendientes de la vista).
// · exigible: lo que falta por cobrar (= cobro).
// La usan Facturación y el Panel, para que las dos den las mismas cifras.
export async function cargarCobros() {
  const [v, f] = await Promise.all([
    leerTodo(() => supabase.from('v_emitida_cobro').select('*').eq('marca', MARCA).order('factura_id')),
    leerTodo(() => supabase.from('facturas_emitidas').select('id,rectifica_id,drive_url,retencion,base,tipo_iva,cuota_iva').eq('marca', MARCA).eq('estado', 'emitida').order('id')),
  ]);
  const extra = new Map(f.map((x) => [x.id, x]));
  const filas = v.map((x) => {
    const y = { ...extra.get(x.factura_id), ...x, id: x.factura_id };
    return { ...y, rectificativa: n(y.total) < 0 || !!y.rectifica_id, resta: (n(y.total) < 0 || !!y.rectifica_id) && n(y.pendiente) < 0 };
  });
  const por = new Map(filas.map((x) => [x.id, x]));
  const hueco = new Map(filas.filter((x) => !x.resta).map((x) => [x.id, Math.max(0, n(x.pendiente))]));   // lo que aún puede compensarse
  const comp = new Map();   // compensado en cada original
  const aplicado = new Map();
  filas.filter((x) => x.resta).sort((a, b) => String(a.fecha).localeCompare(String(b.fecha)) || String(a.numero).localeCompare(String(b.numero), 'es', { numeric: true }))
    .forEach((x) => {
      const o = x.rectifica_id && hueco.has(x.rectifica_id) ? x.rectifica_id : null;
      const ap = o ? Math.min(hueco.get(o), -n(x.pendiente)) : 0;
      if (o) { hueco.set(o, hueco.get(o) - ap); comp.set(o, (comp.get(o) || 0) + ap); }
      aplicado.set(x.id, ap);
    });
  const hoy = hoyIso();
  return filas.map((x) => {
    const p = n(x.pendiente);
    const r = { ...x, rect: x.rectifica_id ? por.get(x.rectifica_id) || null : null, dias: x.vencimiento ? dias(x.vencimiento, hoy) : 0 };
    if (x.resta) {
      const ap = aplicado.get(x.id);
      return { ...r, compensado: r2(ap), cobro: 0, devolver: r2(-p - ap), saldo: r2(p + ap) || 0, exigible: 0 };
    }
    const cm = comp.get(x.id) || 0;
    const cobro = r2(Math.max(0, p) - cm), devolver = r2(Math.max(0, -p));
    return { ...r, compensado: r2(cm), cobro, devolver, saldo: r2(cobro - devolver), exigible: cobro };
  });
}
// Resumen para las tarjetas (Facturación y Panel)
export const resumenCobros = (c) => {
  const venc = c.filter((x) => x.dias > 0 && x.exigible > 0.005);
  return {
    pendiente: r2(c.reduce((a, x) => a + x.cobro, 0)), n: c.filter((x) => x.cobro > 0.005).length,
    devolver: r2(c.reduce((a, x) => a + x.devolver, 0)), nDev: c.filter((x) => x.devolver > 0.005).length,
    vencido: r2(venc.reduce((a, x) => a + x.exigible, 0)), nVenc: venc.length,
  };
};

// Estado de cobro en palabras y color (nunca solo color)
export const estadoCobro = (x) => {
  if (x.devolver > 0.005) return ['av', 'A devolver al cliente'];
  if (x.resta) return ['in', 'Rectificativa · compensada'];
  if (Math.abs(x.saldo) < 0.01) return ['ok', x.compensado > 0.005 ? 'Compensada con rectificativa' : x.rectificativa ? 'Saldada' : 'Cobrada'];
  const v = x.dias > 0;
  if (n(x.cobrado) > 0.005 || x.compensado > 0.005) return [v ? 'ko' : 'av', v ? `Parcial · vencida ${x.dias} d` : 'Cobro parcial'];
  return [v ? 'ko' : 'av', v ? `Vencida · ${x.dias} d` : 'Pendiente'];
};
const EstadoCobro = ({ x }) => { const [t, s] = estadoCobro(x); return <Estado tono={t}>{s}</Estado>; };

// Garantía retenida por obra (v_obra_garantia, etapa191). Si la vista aún no existe, lista vacía.
export const cargarGarantias = () => leerTodo(() => supabase.from('v_obra_garantia').select('*').eq('marca', MARCA).order('obra_id')).catch(() => []);

// Antigüedad de lo vencido
const TRAMOS = [['sin', 'Sin vencer', 0], ['t30', '1 a 30 días', 30], ['t60', '31 a 60 días', 60], ['t90', '61 a 90 días', 90], ['mas', 'Más de 90 días', Infinity]];
const tramo = (d) => TRAMOS.find(([, , h]) => d <= h)[0];

export function Facturacion({ base, vista, foco, proyectos }) {
  const v = PESTANAS.some(([k]) => k === vista) ? vista : 'emitidas';
  const [c, setC] = useState(null);
  const [g, setG] = useState(null);
  const [proy, setProy] = useState(() => new Map());   // factura → proyecto (solo Administración, RLS)
  const [aviso, setAviso] = useState('');
  const fallo = (t) => (e) => setAviso((a) => [a, t + ': ' + msg(e)].filter(Boolean).join(' · '));
  useEffect(() => { cargarCobros().then(setC).catch((e) => { fallo('No se pudieron cargar las facturas emitidas')(e); setC([]); }); }, []);
  useEffect(() => {
    if (esAdmin()) leerTodo(() => supabase.from('proyecto_facturas').select('factura_id,proyecto:proyectos_cliente(id,nombre)').eq('marca', MARCA).order('factura_id'))
      .then((r) => setProy(new Map(r.map((x) => [x.factura_id, x.proyecto])))).catch(fallo('No se pudo cargar el proyecto de cada factura'));
  }, []);
  useEffect(() => { cargarGarantias().then(setG); }, []);
  const gar = g ? r2(g.reduce((a, x) => a + n(x.pendiente_facturar), 0)) : null;
  const k = useMemo(() => {
    if (!c) return null;
    const trim = trimestre(hoyIso());
    const del = c.filter((x) => trimestre(x.fecha) === trim);
    return { ...resumenCobros(c), trim, fact: r2(del.reduce((a, x) => a + n(x.total), 0)), nFact: del.length };
  }, [c]);
  return (
    <>
      <header class="cab">
        <div><h1>Facturación</h1><span class="sub">Facturas emitidas, cobros, vencidos, garantías, libro e impuestos · solo consulta</span></div>
      </header>
      {aviso && <div class="aviso aviso-error">{aviso}</div>}
      <div class="tarjetas tarjetas-2">
        <Kpi href="#/facturacion/emitidas" e="Pendiente de cobro" v={k ? eur(k.pendiente) : '…'} nota={k ? `${k.n} ${k.n === 1 ? 'factura' : 'facturas'}${k.devolver > 0.005 ? ` · ${eur(k.devolver)} a devolver` : ''}` : ''} />
        <Kpi href="#/facturacion/vencidos" e="Vencido" v={k ? eur(k.vencido) : '…'} aviso={!!k && k.vencido > 0.005} falta={!!k && k.vencido > 0.005} nota={k ? (k.nVenc ? `${k.nVenc} ${k.nVenc === 1 ? 'factura' : 'facturas'}` : 'nada vencido') : ''} />
        <Kpi e={k ? `Facturado del ${k.trim.slice(-1)}.º trimestre` : 'Facturado del trimestre'} v={k ? eur(k.fact) : '…'} nota={k ? `${k.nFact} ${k.nFact === 1 ? 'factura' : 'facturas'} · con IVA` : ''} />
        <Kpi href="#/facturacion/retenciones" e="Garantía retenida" v={gar == null ? '…' : eur(gar)} nota="pendiente de facturar al final · no suma al cobro" />
      </div>
      <nav class="pestanas pestanas-obra" aria-label="Facturación">
        {PESTANAS.filter(([id]) => esAdmin() || !SOLO_ADMIN.includes(id)).map(([id, t]) => <a href={`#/facturacion/${id}`} class={v === id ? 'on' : ''} aria-current={v === id ? 'page' : undefined}>{t}</a>)}
      </nav>
      {v === 'impuestos' ? <Impuestos />
        : v === 'proyectos' ? proyectos
        : !c ? <Esqueleto n={8} />
        : v === 'libro' ? <Libro c={c} />
        : v === 'vencidos' ? <Vencidos c={c} />
        : v === 'retenciones' ? <Retenciones g={g} base={base} />
        : <Emitidas key={foco || ''} c={c} base={base} foco={foco} proy={proy} />}
    </>
  );
}

/* --- emitidas ------------------------------------------------------------- */
const FILTROS = [['', 'Todas'], ['pendiente', 'Por cobrar'], ['vencida', 'Vencidas'], ['devolver', 'A devolver'], ['cobrada', 'Cobradas'], ['rect', 'Rectificativas']];
const pasa = (x, e) => (!e ? true : e === 'rect' ? x.rectificativa
  : e === 'cobrada' ? Math.abs(x.saldo) < 0.01 && !x.resta
  : e === 'vencida' ? x.exigible > 0.005 && x.dias > 0
  : e === 'devolver' ? x.devolver > 0.005
  : x.cobro > 0.005);
const numero = (x) => x.numero || '—';
const enlace = (x) => <a href={`#/facturacion/emitidas/${x.id}`}>{numero(x)}</a>;

function Emitidas({ c, base, foco, proy }) {
  const trims = useMemo(() => [...new Set(c.map((x) => trimestre(x.fecha)).filter(Boolean))].sort().reverse(), [c]);
  const [trim, setTrim] = useState('');
  const [estado, setEstado] = useState('');
  const [texto, setTexto] = useState('');
  const [sel, setSel] = useState(foco || null);
  const [visor, setVisor] = useState(false);
  // Sin obra, el proyecto de cliente de la factura (si tiene)
  const obra = (x) => nombreObra(porId(base.obras, x.obra_id)) || (proy.get(x.id) ? `Proyecto · ${proy.get(x.id).nombre}` : '');
  const filas = useMemo(() => {
    const t = texto.trim().toLowerCase();
    return c.filter((x) => (!trim || trimestre(x.fecha) === trim) && pasa(x, estado)
      && (!t || [x.cliente_nombre, x.numero, obra(x), String(x.total)].join(' ').toLowerCase().includes(t)))
      .sort((a, b) => String(b.fecha).localeCompare(String(a.fecha)) || String(b.numero).localeCompare(String(a.numero), 'es', { numeric: true }));
  }, [c, trim, estado, texto, proy]);
  useEffect(() => { if (!filas.some((x) => x.id === sel)) setSel((filas[0] || {}).id || null); }, [filas]);
  const suma = (k) => r2(filas.reduce((a, x) => a + n(x[k]), 0));
  const f = porId(filas, sel);
  const pdf = visor && f && urlVisor(f.drive_url);
  useTeclas({ escape: () => setVisor(false) }, []);
  const ponFiltros = (x) => { setTrim(x.trim ?? ''); setEstado(x.estado ?? ''); setTexto(x.texto ?? ''); };
  return (
    <>
      <div class="filtros">
        <select value={trim} onChange={(e) => setTrim(e.target.value)} aria-label="Trimestre">
          <option value="">Todos los trimestres</option>
          {trims.map((t) => <option value={t}>{t.replace('-', ' ')}</option>)}
        </select>
        <div class="segmentos">{FILTROS.map(([k, t]) => <button class={estado === k ? 'on' : ''} onClick={() => setEstado(k)}>{t}</button>)}</div>
        <input class="buscar" placeholder="Filtrar por cliente, número, obra o importe" value={texto} onInput={(e) => setTexto(e.target.value)} />
      </div>
      <Dividido visor={pdf && <Visor url={pdf} titulo={`Factura ${numero(f)} · ${f.cliente_nombre || ''}`} cerrar={() => setVisor(false)} />}>
        <TablaPro id="fact-emitidas" filas={filas} sel={sel} onSel={setSel} vacio="No hay facturas emitidas con este filtro."
          filtros={{ trim, estado, texto }} ponFiltros={ponFiltros}
          chips={[trim && { t: `Trimestre: ${trim.replace('-', ' ')}`, quitar: () => setTrim('') },
            estado && { t: `Estado: ${FILTROS.find(([k]) => k === estado)[1].toLowerCase()}`, quitar: () => setEstado('') },
            texto.trim() && { t: `«${texto.trim()}»`, quitar: () => setTexto('') }].filter(Boolean)}
          pie={<>{filas.length} facturas · total {eur(suma('total'))} · cobrado {eur(suma('cobrado'))} · <b>por cobrar {eur(suma('cobro'))}</b>{suma('devolver') ? <> · a devolver {eur(suma('devolver'))}</> : null}</>}
          cols={[
            { id: 'fecha', t: 'Fecha', f: (x) => fecha(x.fecha), v: (x) => x.fecha, cls: 'c-fecha' },
            { id: 'numero', t: 'Número', f: numero, v: (x) => x.numero, cls: 'trunc c-numero' },
            { id: 'cliente', t: 'Cliente', f: (x) => <div class="trunc">{x.cliente_nombre || '—'}</div>, v: (x) => x.cliente_nombre, agrupar: true },
            { id: 'obra', t: 'Obra', f: (x) => obra(x) || <span class="sub">Sin obra</span>, v: obra, cls: 'trunc c-ancha', agrupar: true, oculta: true },
            { id: 'trimestre', t: 'Trimestre', f: (x) => trimestre(x.fecha).replace('-', ' '), v: (x) => trimestre(x.fecha), cls: 'c-numero', agrupar: true, oculta: true },
            { id: 'base', t: 'Base', f: (x) => eur(x.base), v: (x) => n(x.base), cls: 'num c-imp', suma: true, oculta: true },
            { id: 'total', t: 'Total', f: (x) => eur(x.total), v: (x) => n(x.total), cls: 'num c-imp', suma: true },
            { id: 'cobrado', t: 'Cobrado', f: (x) => eur(x.cobrado), v: (x) => n(x.cobrado), cls: 'num c-imp', suma: true, oculta: true },
            { id: 'pendiente', t: 'Pendiente', f: (x) => eur(x.saldo), v: (x) => x.saldo, cls: 'num c-imp', suma: true },
            { id: 'vence', t: 'Vence', f: (x) => fecha(x.vencimiento), v: (x) => x.vencimiento, cls: 'c-fecha' },
            { id: 'estado', t: 'Cobro', f: (x) => <EstadoCobro x={x} />, v: (x) => estadoCobro(x)[1], cls: 'c-media', agrupar: true },
          ]} />
        <aside class="detalle">{f ? <FichaEmitida key={f.id} f={f} obra={nombreObra(porId(base.obras, f.obra_id))} proyecto={proy.get(f.id)} verPdf={() => setVisor(true)} /> : <div class="vacio">Elige una factura.</div>}</aside>
      </Dividido>
    </>
  );
}

function FichaEmitida({ f, obra, proyecto, verPdf }) {
  return (
    <div class="ficha">
      <div class="etq">{fecha(f.fecha)} · {trimestre(f.fecha).replace('-', ' ')}{f.rectificativa ? ' · rectificativa' : ''}</div>
      <div class="importe-grande">{eur(f.total)}</div>
      <div class="concepto">{f.cliente_nombre || 'Sin cliente'}</div>
      <div><EstadoCobro x={f} /></div>
      <div class="datos">
        <Dato k="Número">{f.numero}</Dato>
        <Dato k="Serie">{f.serie}</Dato>
        <Dato k="Base">{eur(f.base)}</Dato>
        <Dato k={`IVA${f.tipo_iva != null ? ' ' + pct(f.tipo_iva) : ''}`}>{eur(f.cuota_iva)}</Dato>
        <Dato k="Vence">{fecha(f.vencimiento)}</Dato>
        <Dato k="Cobrado">{`${eur(f.cobrado)}${f.ultimo_cobro ? ' el ' + fecha(f.ultimo_cobro) : ''}`}</Dato>
        <Dato k={f.devolver > 0.005 ? 'A devolver' : 'Por cobrar'}>{eur(f.devolver > 0.005 ? f.devolver : f.cobro)}</Dato>
        {f.compensado > 0.005 ? <Dato k={f.resta ? 'Compensa a su factura' : 'Compensado por rectificativa'}>{eur(f.compensado)}</Dato> : null}
        {n(f.retencion) ? <Dato k="Retención IRPF">{eur(f.retencion)}</Dato> : null}
        {f.rect && <Dato k="Rectifica a">{`Factura ${numero(f.rect)} del ${fecha(f.rect.fecha)}`}</Dato>}
        {(obra || !proyecto) && <Dato k="Obra">{obra || null}</Dato>}
        {proyecto && <Dato k="Proyecto"><a href={`#/facturacion/proyectos/${proyecto.id}`}>{proyecto.nombre}</a></Dato>}
      </div>
      <div class="acciones">
        {urlVisor(f.drive_url) && <button class="btn btn-sec solo-escritorio" onClick={verPdf}>Ver PDF al lado</button>}
        <EnlaceDrive url={f.drive_url}>PDF en Drive</EnlaceDrive>
        {!f.drive_url && <span class="sub">Sin PDF en Drive.</span>}
        {f.obra_id && <a class="btn btn-sec" href={`#/obra/${f.obra_id}/certificaciones`}>Certificaciones de la obra</a>}
      </div>
      <p class="sub">Solo consulta: la factura sale de la certificación de la obra y el cobro, de la conciliación con el banco.</p>
    </div>
  );
}

/* --- vencidos por antigüedad --------------------------------------------- */
function Vencidos({ c }) {
  const [cli, setCli] = useState(null);
  const [sel, setSel] = useState(null);
  const vivas = useMemo(() => c.filter((x) => x.exigible > 0.005).map((x) => ({ ...x, tramo: tramo(x.dias) })), [c]);
  const clientes = useMemo(() => {
    const m = new Map();
    vivas.forEach((x) => {
      const k = x.cliente_nombre || 'Sin cliente';
      const r = m.get(k) || { id: k, cliente: k, n: 0, total: 0, vencido: 0, ...Object.fromEntries(TRAMOS.map(([t]) => [t, 0])) };
      r[x.tramo] += x.exigible; r.total += x.exigible; if (x.dias > 0) r.vencido += x.exigible; r.n++;
      m.set(k, r);
    });
    return [...m.values()].sort((a, b) => b.vencido - a.vencido || b.total - a.total);
  }, [vivas]);
  const tot = (t) => r2(vivas.filter((x) => x.tramo === t).reduce((a, x) => a + x.exigible, 0));
  const lista = vivas.filter((x) => !cli || (x.cliente_nombre || 'Sin cliente') === cli).sort((a, b) => b.dias - a.dias);
  const TONO = { sin: 'in', t30: 'av', t60: 'ko', t90: 'ko', mas: 'ko' };
  const nf = (k) => `${k} ${k === 1 ? 'factura' : 'facturas'}`;
  const dev = c.filter((x) => x.devolver > 0.005);
  const totDev = r2(dev.reduce((a, x) => a + x.devolver, 0));
  return (
    <div class="contab fact-venc">
      <div class="tarjetas">
        {TRAMOS.map(([t, e]) => <Kpi e={e} v={eur(tot(t))} aviso={t !== 'sin' && tot(t) > 0.005} nota={nf(vivas.filter((x) => x.tramo === t).length)} />)}
        <Kpi href="#/facturacion/emitidas" e="A devolver al cliente" v={eur(totDev)} nota={`${nf(dev.length)} · aparte, no resta del vencido`} />
      </div>
      <p class="sub">Lo que falta por cobrar. La garantía retenida no está aquí: se factura al final de la obra (Retenciones). Cada rectificativa compensa solo su factura, hasta dejarla a cero; lo que sobra va a «A devolver al cliente».</p>
      <h2>Por cliente</h2>
      <TablaPro id="fact-vencidos-clientes" filas={clientes} sel={cli} onSel={setCli} vacio="Nada pendiente de cobro."
        cols={[
          { id: 'cliente', t: 'Cliente', f: (x) => <div class="trunc">{x.cliente}</div>, v: (x) => x.cliente },
          ...TRAMOS.map(([t, e]) => ({ id: t, t: e, f: (x) => (Math.abs(x[t]) > 0.005 ? <span class={t !== 'sin' && x[t] > 0 ? 'falta' : ''}>{eur(x[t])}</span> : <span class="sub">—</span>), v: (x) => r2(x[t]), cls: 'num c-imp', suma: true })),
          { id: 'total', t: 'Total pendiente', f: (x) => <b>{eur(x.total)}</b>, v: (x) => r2(x.total), cls: 'num c-imp', suma: true },
        ]} />
      <h2>{cli ? `Facturas de ${cli}` : 'Facturas pendientes'}{cli && <> <button class="btn btn-sec btn-peq" onClick={() => setCli(null)}>Ver todas</button></>}</h2>
      <TablaPro id="fact-vencidos-facturas" filas={lista} sel={sel} onSel={setSel} vacio="Nada pendiente de cobro."
        cols={[
          { id: 'numero', t: 'Número', f: enlace, v: (x) => x.numero, cls: 'trunc c-numero' },
          { id: 'cliente', t: 'Cliente', f: (x) => <div class="trunc">{x.cliente_nombre || '—'}</div>, v: (x) => x.cliente_nombre, agrupar: true },
          { id: 'vence', t: 'Vence', f: (x) => fecha(x.vencimiento), v: (x) => x.vencimiento, cls: 'c-fecha' },
          { id: 'tramo', t: 'Antigüedad', f: (x) => <Estado tono={TONO[x.tramo]}>{x.dias > 0 ? `${x.dias} d · ${TRAMOS.find(([t]) => t === x.tramo)[1].toLowerCase()}` : 'sin vencer'}</Estado>, v: (x) => x.dias, cls: 'c-media' },
          { id: 'exigible', t: 'Pendiente', f: (x) => eur(x.exigible), v: (x) => x.exigible, cls: 'num c-imp', suma: true },
        ]} />
    </div>
  );
}

/* --- retenciones en garantía (v_obra_garantia) -------------------------- */
// Por obra: retenido en certificaciones + en anticipos u otras facturas (obra_garantias), lo que queda por
// facturar al final y, cuando exista la factura de devolución, su cobro. Nunca suma a lo exigible.
function Retenciones({ g, base }) {
  const [sel, setSel] = useState(null);
  if (!g) return <Esqueleto n={4} />;
  const filas = g.map((x) => ({ ...x, id: x.obra_id, retenido: r2(n(x.retenido_certificaciones) + n(x.retenido_manual)) }));
  const obra = (x) => nombreObra(porId(base.obras, x.obra_id)) || 'Sin obra';
  const suma = (k) => r2(filas.reduce((a, x) => a + n(x[k]), 0));
  const ret = suma('retenido'), pend = suma('pendiente_facturar'), cobro = suma('pendiente_cobro');
  return (
    <div class="contab">
      <div class="tarjetas tarjetas-2">
        <Kpi e="Retenido" v={eur(ret)} nota={`${filas.length} ${filas.length === 1 ? 'obra' : 'obras'} · certificaciones y anticipos`} />
        <Kpi e="Pendiente de facturar al final" v={eur(pend)} aviso={pend > 0.005} nota="no suma al cobro ni a vencidos" />
        <Kpi e="Devolución por cobrar" v={eur(cobro)} aviso={cobro > 0.005} nota="facturada y aún sin cobrar" />
      </div>
      <p class="sub">La garantía se resta antes de facturar: la de las certificaciones sale de su «Retención en garantía (%)» y la de anticipos u otras facturas, de los apuntes de la obra. Se factura al final y entonces se sigue su cobro.</p>
      <TablaPro id="fact-retenciones-obra" filas={filas} sel={sel} onSel={setSel} vacio="Ninguna obra tiene garantía retenida."
        cols={[
          { id: 'obra', t: 'Obra', f: (x) => <a class="trunc" href={`#/obra/${x.obra_id}`}>{obra(x)}</a>, v: obra, cls: 'c-ancha' },
          { id: 'cert', t: 'Retenido en certificaciones', f: (x) => eur(x.retenido_certificaciones), v: (x) => n(x.retenido_certificaciones), cls: 'num c-imp', suma: true },
          { id: 'man', t: 'Retenido en anticipos', f: (x) => eur(x.retenido_manual), v: (x) => n(x.retenido_manual), cls: 'num c-imp', suma: true },
          { id: 'pend', t: 'Pendiente de facturar al final', f: (x) => eur(x.pendiente_facturar), v: (x) => n(x.pendiente_facturar), cls: 'num c-imp', suma: true },
          { id: 'fact', t: 'Devolución facturada', f: (x) => eur(x.devuelto_facturado), v: (x) => n(x.devuelto_facturado), cls: 'num c-imp', suma: true },
          { id: 'cob', t: 'Devolución por cobrar', f: (x) => eur(x.pendiente_cobro), v: (x) => n(x.pendiente_cobro), cls: 'num c-imp', suma: true },
          { id: 'estado', t: 'Estado', f: (x) => <Estado tono={estadoGar(x)[0]}>{estadoGar(x)[1]}</Estado>, v: (x) => estadoGar(x)[1], cls: 'c-media', agrupar: true },
        ]} />
    </div>
  );
}
const estadoGar = (x) => (n(x.pendiente_facturar) > 0.005 ? ['av', 'Por facturar al final']
  : n(x.pendiente_cobro) > 0.005 ? ['av', 'Facturada · por cobrar'] : ['ok', 'Devuelta']);

/* --- libro de emitidas (v_libro_emitidas_aeat) ---------------------------- */
// Clave de operación de la AEAT en palabras (en pantalla); el CSV lleva la clave para la gestoría.
const clave = (x) => String(x.clave_operacion || '').trim().split(/[\s·]/)[0].toUpperCase();
const CLAVES = { '01': 'Ordinaria', S1: 'Ordinaria', S2: 'Inversión del sujeto pasivo', N1: 'No sujeta', N2: 'No sujeta', E1: 'Exenta', E2: 'Exenta', E3: 'Exenta', E4: 'Exenta', E5: 'Exenta', E6: 'Exenta' };
const tipoOp = (x) => (/^R\d$/.test(clave(x)) || n(x.total) < 0 ? 'Rectificativa' : CLAVES[clave(x)] || 'Otra');

// Se pide por ejercicio (filtro en el servidor); los ejercicios salen de las fechas de las emitidas ya cargadas.
function Libro({ c }) {
  const anios = useMemo(() => [...new Set((c || []).map((x) => String(x.fecha || '').slice(0, 4)).filter(Boolean))].sort().reverse(), [c]);
  const [anio, setAnio] = useState(anios[0] || '');
  // Si se entra directo antes de cargar las emitidas, fija el ejercicio cuando llegan
  useEffect(() => { if (anios.length && !anios.includes(anio)) setAnio(anios[0]); }, [anios]);
  const [d, setD] = useState(null);
  const [per, setPer] = useState('');
  const [sel, setSel] = useState(null);
  const [aviso, setAviso] = useState('');
  useEffect(() => {
    if (!anio) { setD([]); return; }
    setD(null);
    leerTodo(() => supabase.from('v_libro_emitidas_aeat').select('*').eq('marca', MARCA).eq('ejercicio', Number(anio)).order('fecha_expedicion').order('serie').order('numero'))
      .then((r) => { const ls = r.map((x, i) => ({ ...x, id: `${x.serie}|${x.numero}|${i}`, per: `${x.ejercicio}-${x.periodo}` })); setD(ls); setPer(ls.length ? ls[ls.length - 1].per : ''); })
      .catch((e) => { setAviso(msg(e)); setD([]); });
  }, [anio]);
  const periodos = useMemo(() => [...new Set((d || []).map((x) => x.per))].sort().reverse(), [d]);
  const filas = (d || []).filter((x) => x.per === per);
  const exportar = () => {
    const ls = [['Fecha expedición', 'Serie', 'Número', 'NIF destinatario', 'Nombre destinatario', 'Clave', 'Tipo', 'Base imponible', 'Tipo IVA', 'Cuota repercutida', 'Retención', 'Total', 'Factura rectificada'],
      ...filas.map((x) => [fecha(x.fecha_expedicion), x.serie, String(x.numero ?? ''), x.nif_destinatario, x.nombre_destinatario, clave(x), tipoOp(x), n(x.base_imponible), n(x.tipo_iva), n(x.cuota_repercutida), n(x.retencion), n(x.total), x.factura_rectificada])];
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob(['﻿' + ls.map((l) => l.map(celdaCsv).join(';')).join('\r\n')], { type: 'text/csv;charset=utf-8' }));
    a.download = `libro-emitidas-${MARCA}-${per}.csv`;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };
  const suma = (k) => r2(filas.reduce((a, x) => a + n(x[k]), 0));
  return (
    <div class="contab">
      {aviso && <div class="aviso aviso-error">{aviso}</div>}
      <div class="filtros">
        {anios.length > 1 && <select value={anio} onChange={(e) => setAnio(e.target.value)} aria-label="Ejercicio">{anios.map((a) => <option value={a}>{a}</option>)}</select>}
      </div>
      {!d ? <Esqueleto n={8} /> : !periodos.length ? <div class="vacio">Sin facturas emitidas en este ejercicio.</div> : <>
        <div class="filtros">
          <select value={per} onChange={(e) => setPer(e.target.value)} aria-label="Trimestre">{periodos.map((p) => <option value={p}>{p.replace('-', ' · ')}</option>)}</select>
          <button class="btn btn-sec btn-peq exporta" onClick={exportar} disabled={!filas.length}>Exportar CSV para la gestoría</button>
          <span class="sub">{filas.length} facturas · base {eur(suma('base_imponible'))} · IVA {eur(suma('cuota_repercutida'))} · total {eur(suma('total'))}</span>
        </div>
        <TablaPro id="fact-libro" filas={filas} sel={sel} onSel={setSel} vacio="Sin facturas este trimestre."
          cols={[
            { id: 'fecha', t: 'Fecha', f: (x) => fecha(x.fecha_expedicion), v: (x) => x.fecha_expedicion, cls: 'c-fecha' },
            { id: 'serie', t: 'Serie', f: (x) => x.serie, v: (x) => x.serie, cls: 'trunc c-numero', oculta: true },
            { id: 'numero', t: 'Número', f: (x) => x.numero, v: (x) => String(x.numero ?? ''), cls: 'trunc c-numero' },
            { id: 'nif', t: 'NIF', f: (x) => x.nif_destinatario || '—', v: (x) => x.nif_destinatario, cls: 'trunc c-numero' },
            { id: 'cliente', t: 'Cliente', f: (x) => <div class="trunc">{x.nombre_destinatario || '—'}</div>, v: (x) => x.nombre_destinatario, agrupar: true },
            { id: 'tipo', t: 'Tipo', f: (x) => { const t = tipoOp(x); return <Estado tono={t === 'Rectificativa' ? 'in' : t === 'Ordinaria' ? 'gr' : 'av'}>{t}</Estado>; }, v: tipoOp, cls: 'c-media', agrupar: true },
            { id: 'base', t: 'Base', f: (x) => eur(x.base_imponible), v: (x) => n(x.base_imponible), cls: 'num c-imp', suma: true },
            { id: 'tipo_iva', t: 'IVA %', f: (x) => pct(x.tipo_iva), v: (x) => n(x.tipo_iva), cls: 'num c-corta', oculta: true },
            { id: 'cuota', t: 'Cuota', f: (x) => eur(x.cuota_repercutida), v: (x) => n(x.cuota_repercutida), cls: 'num c-imp', suma: true },
            { id: 'retencion', t: 'Retención', f: (x) => eur(x.retencion), v: (x) => n(x.retencion), cls: 'num c-imp', suma: true, oculta: true },
            { id: 'total', t: 'Total', f: (x) => eur(x.total), v: (x) => n(x.total), cls: 'num c-imp', suma: true },
            { id: 'rect', t: 'Rectifica a', f: (x) => x.factura_rectificada || <span class="sub">—</span>, v: (x) => x.factura_rectificada, cls: 'trunc c-numero' },
          ]} />
      </>}
    </div>
  );
}
