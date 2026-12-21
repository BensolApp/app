import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { supabase, teso, MARCA, leer, esAdmin } from './datos.js';
import { Conciliacion } from './conciliacion.jsx';
import { Prevision } from './contabilidad.jsx';
import { eur, fecha, nombreObra, porId, hoyIso } from './util.js';
import { Dato, Campo, Kbd, EnlaceDrive, useTeclas, Dividido, Visor, urlVisor, Kpi, Estado } from './comun.jsx';
import { TablaPro } from './tablapro.jsx';

const ESTADOS = [['pendiente', 'Pendientes'], ['provisional', 'Provisionales'], ['clasificado', 'Clasificados'], ['ignorado', 'Descartados']];
const nombre = (lista, id) => (porId(lista, id) || {}).nombre || '';
const num = (n) => (n == null || n === '' ? null : Number(n));

// Tesorería y bancos (#/tesoreria, R5 · BEN-SIS-MEM-015 §3): saldo y previsión a 30/60/90 días arriba;
// movimientos, conciliación y previsiones manuales en pestañas. Gastos y proveedores, en Compras.
const PESTANAS = [['movimientos', 'Movimientos'], ['conciliacion', 'Conciliación'], ['prevision', 'Previsión y saldo']];
export function Tesoreria({ base, recargar, vista }) {
  const v = PESTANAS.some(([k]) => k === vista) ? vista : 'movimientos';
  const [p, setP] = useState(null);
  const [caja, setCaja] = useState(null);
  const [aviso, setAviso] = useState('');
  // P1: la previsión es solo de Administración (sin todo el detalle, la cifra saldría incompleta)
  const cargarP = () => Promise.all([
    esAdmin() ? leer(supabase.from('v_prevision_tesoreria').select('*').eq('marca', MARCA).order('dias')) : [],
    leer(supabase.from('v_inicio_caja').select('cuenta_id,saldo,pendientes_n,pendientes_importe').eq('marca', MARCA)),
  ]).then(([a, b]) => { setP(a); setCaja(b); }).catch((e) => { setAviso('No se pudo cargar el saldo: ' + e.message); setP([]); setCaja([]); });
  useEffect(() => { cargarP(); }, []);
  const hoy = p && p[0] && p[0].saldo_hoy != null ? Number(p[0].saldo_hoy) : null;
  const sinClas = (caja || []).reduce((a, c) => a + (Number(c.pendientes_n) || 0), 0);
  const sinClasImp = (caja || []).reduce((a, c) => a + (Number(c.pendientes_importe) || 0), 0);
  return (
    <>
      <header class="cab">
        <div><h1>Tesorería y bancos</h1><span class="sub">Saldo, previsión, movimientos y conciliación</span></div>
      </header>
      {aviso && <div class="aviso aviso-error">{aviso}</div>}
      <div class="tarjetas tarjetas-2">
        {esAdmin() && <Kpi href="#/tesoreria/prevision" e="Saldo hoy" v={p ? eur(hoy) : '…'} nota={caja ? `${caja.length} ${caja.length === 1 ? 'cuenta' : 'cuentas'} de BENSOL` : ''} />}
        {(p || []).map((x) => (
          <Kpi href="#/tesoreria/prevision" e={`A ${x.dias} días`} v={eur(x.saldo_previsto)} aviso={Number(x.saldo_previsto) < 0} falta={Number(x.saldo_previsto) < 0}
            nota={`entra ${eur(x.entradas)} · sale ${eur(x.salidas)}${Number(x.de_ello_vencido) ? ` · de ello vencido ${eur(x.de_ello_vencido)}` : ''}`} />
        ))}
        <Kpi href="#/tesoreria/movimientos" e="Sin clasificar" v={caja ? sinClas : '…'} aviso={sinClas > 0} nota={caja ? eur(sinClasImp) : ''} />
      </div>
      <nav class="pestanas pestanas-obra" aria-label="Tesorería y bancos">
        {PESTANAS.filter(([id]) => esAdmin() || id !== 'prevision').map(([id, t]) => <a href={`#/tesoreria/${id}`} class={v === id ? 'on' : ''} aria-current={v === id ? 'page' : undefined}>{t}</a>)}
      </nav>
      {v === 'conciliacion' ? <Conciliacion base={base} recargar={recargar} />
        : v === 'prevision' ? <Prevision p={p} recargarP={cargarP} />
        : <Movimientos base={base} recargar={recargar} alCambiar={cargarP} />}
    </>
  );
}

/* --- movimientos del banco y clasificación ---------------------------------- */
function Movimientos({ base, recargar, alCambiar }) {
  const [cuentaId, setCuentaId] = useState((base.cuentas[0] || {}).id || '');
  const [estado, setEstado] = useState('pendiente');
  const [filas, setFilas] = useState(null);
  const [sel, setSel] = useState(null);
  const [error, setError] = useState('');
  const [marcadas, setMarcadas] = useState([]);
  const [lote, setLote] = useState({ v: 0, confirmar: false, busy: false, aviso: '' });
  const cuenta = porId(base.cuentas, cuentaId);

  const cargar = async (quedarseEn) => {
    setError('');
    try {
      const f = await teso.movimientos(supabase, { cuentaId, estado });
      setFilas(f);
      setSel(quedarseEn && f.some((x) => x.id === quedarseEn) ? quedarseEn : (f[0] || {}).id || null);
    } catch (e) { setError(e.message); setFilas([]); }
  };
  useEffect(() => { setFilas(null); if (cuentaId) cargar(); else setFilas([]); }, [cuentaId, estado]);
  // Facturas que ya paga otro movimiento clasificado o provisional (de las cuentas de BENSOL): no se vuelven a proponer.
  const [usadas, setUsadas] = useState(new Set());
  const cargarUsadas = () => (base.cuentas.length ? supabase.from('teso_movimientos').select('factura_id').not('factura_id', 'is', null)
    .in('estado', ['clasificado', 'provisional']).in('cuenta_id', base.cuentas.map((c) => c.id)).limit(10000)
    .then(({ data, error }) => { if (error) throw error; setUsadas(new Set(data.map((x) => x.factura_id))); }).catch((e) => setError('Facturas ya pagadas: ' + e.message)) : Promise.resolve());
  useEffect(() => { cargarUsadas(); }, [base]);

  // Lo mismo que usa la app para proponer (reglas, terceros, facturas revisadas, obras abiertas).
  const ctx = useMemo(() => ({
    reglas: base.reglas, terceros: base.terceros,
    facturas: base.facturas.filter((f) => f.estado !== 'pendiente_revision' && (base.pagos.get(f.id) || {}).estado_pago !== 'pagada' && !usadas.has(f.id)),
    obras: base.obras.filter((o) => o.estado !== 'cerrada').map((o) => ({ id: o.id, claves: [o.nombre || o.cliente, o.poblacion] })),
  }), [base, usadas]);

  const m = porId(filas, sel);
  const siguiente = () => { const i = filas.findIndex((x) => x.id === sel); return (filas[i + 1] || filas[i - 1] || {}).id; };
  // Solo se recarga todo si cambian facturas o reglas; si no, basta con la lista.
  const guardado = async (mismoEstado, cambiaBase) => { if (cambiaBase) await recargar(); alCambiar(); cargarUsadas(); cargar(mismoEstado ? sel : siguiente()); };

  // Sugerencia de cada pendiente: la misma que se ve en el detalle (inicial → teso.proponer).
  const sug = useMemo(() => new Map((filas || []).filter((x) => x.estado === 'pendiente').map((x) => [x.id, inicial(x, ctx)])), [filas, ctx]);
  const sugTxt = (x) => { const i = sug.get(x.id); return i && i.c.tipo ? [teso.TIPOS[i.c.tipo], nombre(base.terceros, i.c.tercero_id), i.c.factura_id && 'con factura'].filter(Boolean).join(' · ') : ''; };
  // Aceptar en bloque (flujo «Banco», MEM-015 §7): solo pendientes marcados con tipo propuesto, y una factura
  // como mucho para un movimiento del lote (si no, la conciliaría dos veces). Cada uno, la misma RPC que «Guardar».
  // En bloque solo va una factura si lo que queda por pagar de ella es justo |importe| del movimiento
  // (nada de pagos parciales: esos, uno a uno).
  const facturaCuadra = (x) => {
    const fid = sug.get(x.id).c.factura_id;
    if (!fid) return true;
    const pago = base.pagos.get(fid), f = porId(base.facturas, fid);
    if (!f || (pago && pago.estado_pago === 'parcial')) return false;
    const pend = pago && pago.pendiente != null ? Number(pago.pendiente) : Number(f.total);
    return Math.abs(Math.abs(pend) - Math.abs(Number(x.importe))) <= 0.01;
  };
  const plan = useMemo(() => {
    const ok = marcadas.filter((x) => x.estado === 'pendiente' && sug.has(x.id) && sug.get(x.id).c.tipo);
    const usos = {};
    ok.forEach((x) => { const fid = sug.get(x.id).c.factura_id; if (fid) usos[fid] = (usos[fid] || 0) + 1; });
    const repetida = (x) => usos[sug.get(x.id).c.factura_id] > 1;
    const unicas = ok.filter((x) => !repetida(x));
    const van = unicas.filter(facturaCuadra);
    return { van, sinSug: marcadas.length - ok.length, repetidas: ok.length - unicas.length, parciales: unicas.length - van.length, total: van.reduce((a, x) => a + (Number(x.importe) || 0), 0) };
  }, [marcadas, sug, base]);
  useEffect(() => { setLote((l) => ({ ...l, confirmar: false })); }, [plan]);
  const enCurso = useRef(false);   // dos pulsaciones seguidas de A no lanzan el lote dos veces
  const aceptarLote = async () => {
    if (!esAdmin()) return;   // P1: sin administración, solo lectura
    const van = plan.van;
    if (!van.length || lote.busy || enCurso.current) return;
    if (van.length > 1 && !lote.confirmar) { setLote({ ...lote, confirmar: true, aviso: '' }); return; }
    enCurso.current = true;
    setLote({ ...lote, busy: true, confirmar: false, aviso: '' });
    let hechos = 0, fallo = '', conFactura = false;
    try {
      for (const x of van) {
        const { datos, f } = datosClasificar(sug.get(x.id).c, base, 'clasificado');
        try { await teso.clasificarMovimiento(supabase, x.id, datos, null); hechos++; conFactura = conFactura || !!f; }
        catch (e) { fallo = `No se pudo guardar «${x.concepto}»: ${e.message}. Los siguientes no se han tocado.`; break; }
      }
      if (conFactura) await recargar();
      alCambiar(); cargarUsadas(); await cargar();
    } catch (e) { fallo = (fallo ? fallo + ' ' : '') + 'No se pudo recargar: ' + e.message; }
    finally {
      // Pase lo que pase: se libera el botón y se dice cuántos quedaron guardados.
      enCurso.current = false;
      setLote((l) => ({ v: l.v + 1, confirmar: false, busy: false, aviso: `${hechos} movimiento${hechos === 1 ? '' : 's'} clasificado${hechos === 1 ? '' : 's'}.${fallo ? ' ' + fallo : ''}` }));
    }
  };
  useTeclas({ a: () => estado === 'pendiente' && aceptarLote() }, [plan, lote, estado]);

  return (
    <>
      <div class="filtros">
        <select value={cuentaId} onChange={(e) => setCuentaId(e.target.value)} aria-label="Cuenta">
          {base.cuentas.map((c) => <option value={c.id}>{c.nombre}{c.iban_fin ? ` ·${c.iban_fin}` : ''}{c.tipo === 'socio' ? ' (socio)' : ''}</option>)}
        </select>
        <div class="segmentos">
          {ESTADOS.map(([k, t]) => <button class={estado === k ? 'on' : ''} onClick={() => setEstado(k)}>{t}</button>)}
        </div>
        <span class="ayuda"><Kbd>↑</Kbd><Kbd>↓</Kbd> mover · <Kbd>Intro</Kbd> tipo · <Kbd>G</Kbd> guardar · <Kbd>P</Kbd> provisional · <Kbd>D</Kbd> descartar{estado === 'pendiente' && <> · <Kbd>Espacio</Kbd> marcar · <Kbd>A</Kbd> aceptar marcadas</>}</span>
        {estado === 'pendiente' && <button class="btn btn-pri btn-peq lote-btn escribe" disabled={lote.busy || !plan.van.length} onClick={aceptarLote} title="Aceptar la sugerencia de los movimientos marcados (A)">
          {lote.busy ? 'Guardando…' : lote.confirmar ? `Confirmar: clasificar ${plan.van.length}` : `Aceptar sugerencias marcadas${plan.van.length ? ' · ' + plan.van.length : ''}`} <Kbd>A</Kbd></button>}
      </div>
      {error && <div class="aviso aviso-error">{error}</div>}
      {estado === 'pendiente' && (lote.confirmar || lote.aviso || plan.sinSug > 0 || plan.repetidas > 0 || plan.parciales > 0) && <div class={'aviso' + (lote.confirmar ? ' aviso-confirmar' : '')} role="status">
        {lote.confirmar ? `¿Clasificar ${plan.van.length} movimientos (${eur(plan.total)}) con su sugerencia? Pulsa otra vez «Confirmar» (o A). Se guardan uno a uno, igual que con «Guardar».` : lote.aviso}
        {plan.sinSug > 0 && ` ${plan.sinSug} marcado${plan.sinSug === 1 ? '' : 's'} sin sugerencia no se toca${plan.sinSug === 1 ? '' : 'n'}.`}
        {plan.repetidas > 0 && ` ${plan.repetidas} marcados proponen la misma factura: van uno a uno.`}
        {plan.parciales > 0 && ` ${plan.parciales} con factura a medio pagar o que no cuadra con lo pendiente: van uno a uno.`}
      </div>}
      {!base.cuentas.length && <div class="vacio">No hay cuentas de BENSOL. Se dan de alta en la app (Tesorería → Ajustes).</div>}
      <Dividido>
        <TablaPro id="tesoreria-movimientos" filas={filas} sel={sel} onSel={setSel} vacio="No hay movimientos en este estado."
          filtros={{ estado }} ponFiltros={(x) => x.estado && setEstado(x.estado)}
          marcar={estado === 'pendiente'} onMarcadas={setMarcadas} limpiar={`${cuentaId}|${estado}|${lote.v}`}
          pie={filas && filas.length > 0 && <>{filas.length} movimientos · <b>saldo {eur(filas.reduce((a, x) => a + (Number(x.importe) || 0), 0))}</b></>}
          cols={[
            { id: 'fecha', t: 'Fecha', f: (x) => fecha(x.f_operacion), v: (x) => x.f_operacion, cls: 'c-fecha' },
            { id: 'concepto', t: 'Concepto', f: (x) => <><div class="trunc">{x.concepto}</div>{x.ordenante && <div class="sub trunc">{x.ordenante}</div>}</>, v: (x) => x.concepto },
            { id: 'ordenante', t: 'Ordenante', f: (x) => <div class="trunc">{x.ordenante}</div>, v: (x) => x.ordenante, cls: 'c-ancha', agrupar: true, oculta: true },
            { id: 'importe', t: 'Importe', f: (x) => <span class={x.importe < 0 ? '' : 'pos'}>{eur(x.importe)}</span>, v: (x) => Number(x.importe), cls: 'num c-imp', suma: true },
            // En pendientes el tipo aún no está: en su sitio, la sugerencia (regla guardada o propuesta por proveedor/importe)
            estado === 'pendiente'
              ? { id: 'sugerencia', t: 'Sugerencia', f: (x) => (sugTxt(x) ? <div class="trunc"><Estado tono={sug.get(x.id).p.porRegla ? 'ok' : 'in'}>{sug.get(x.id).p.porRegla ? 'Regla' : 'Propuesta'}</Estado> {sugTxt(x)}</div> : <span class="sub">Sin sugerencia</span>),
                v: (x) => (sugTxt(x) ? `${sug.get(x.id).p.porRegla ? 'Regla' : 'Propuesta'} · ${sugTxt(x)}` : ''), cls: 'c-ancha', agrupar: true }
              : { id: 'tipo', t: 'Tipo', f: (x) => teso.TIPOS[x.tipo] || <span class="falta">?</span>, v: (x) => teso.TIPOS[x.tipo] || '', cls: 'c-media', agrupar: true },
            { id: 'tercero', t: 'Tercero', f: (x) => <div class="trunc">{nombre(base.terceros, x.tercero_id)}</div>, v: (x) => nombre(base.terceros, x.tercero_id), cls: 'c-ancha', agrupar: true, oculta: true },
            { id: 'obra', t: 'Obra', f: (x) => nombreObra(porId(base.obras, x.obra_id)) || <span class="sub">—</span>, v: (x) => nombreObra(porId(base.obras, x.obra_id)), cls: 'trunc c-media', agrupar: true },
            { id: 'nota', t: 'Nota', f: (x) => <div class="trunc">{x.nota}</div>, v: (x) => x.nota, cls: 'c-ancha', oculta: true },
          ]} />
        <aside class="detalle">
          {m ? <EditorMovimiento key={m.id} m={m} base={base} ctx={ctx} cuenta={cuenta} onGuardado={guardado} />
            : <div class="vacio">Elige un movimiento.</div>}
        </aside>
      </Dividido>
    </>
  );
}

// Formulario inicial: lo guardado o, si está pendiente, lo que propone tesoreria.js (como en la app).
function inicial(m, ctx) {
  const p = m.estado === 'pendiente' ? teso.proponer(m, ctx) : {};
  const de = (k) => m[k] || p[k] || '';
  const b = m.base != null ? m.base : p.base;
  return { p, c: { tipo: de('tipo'), tercero_id: de('tercero_id'), obra_id: de('obra_id'), factura_id: de('factura_id'), base: b == null ? '' : String(b).replace('.', ','), nota: m.nota || '', regla: false, patron: (m.ordenante || m.concepto || '').toLowerCase() } };
}

// Datos de teso_clasificar_movimiento a partir del formulario: los usan «Guardar» y «Aceptar sugerencias marcadas».
function datosClasificar(v, base, estado) {
  const f = v.factura_id ? porId(base.facturas, v.factura_id) : null;
  const n = teso.numero(v.base);
  return { f, datos: {
    estado, tipo: v.tipo, tercero_id: v.tercero_id, obra_id: v.obra_id || (f && f.obra_id) || '',
    factura_id: v.factura_id, base: Number.isFinite(n) ? n : (f && f.base != null ? Number(f.base) : ''), nota: v.nota.trim(),
  } };
}

function EditorMovimiento({ m, base, ctx, cuenta, onGuardado }) {
  const ini = useMemo(() => inicial(m, ctx), [m.id]);
  const [c, setC] = useState(ini.c);
  const [busy, setBusy] = useState(false);
  const [aviso, setAviso] = useState('');
  const tipoRef = useRef();
  const pon = (k) => (e) => setC({ ...c, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value });

  const obras = base.obras.filter((o) => o.estado !== 'cerrada' || o.id === c.obra_id);
  const facs = m.importe < 0 ? teso.facturasDelImporte(ctx.facturas, m.importe) : [];
  const facActual = porId(base.facturas, c.factura_id);
  const opcionesFac = facActual && !facs.includes(facActual) ? [facActual, ...facs] : facs;
  const p = ini.p;
  const sugerencia = [teso.TIPOS[p.tipo], nombre(base.terceros, p.tercero_id), nombreObra(porId(base.obras, p.obra_id)), p.factura_id && 'factura del mismo importe'].filter(Boolean);

  // Misma lógica que A.tesoGuardar de la app (index.html): una sola RPC transaccional (etapa141).
  const guardar = async (estado) => {
    if (!esAdmin()) return;   // P1: sin administración, solo lectura
    if (busy) return;
    const v = { ...c };
    if (estado === 'ignorado' && cuenta && cuenta.tipo === 'socio') { estado = 'clasificado'; Object.assign(v, { tipo: 'personal', tercero_id: '', obra_id: '', factura_id: '', base: '', regla: false }); }
    if (estado !== 'ignorado' && !v.tipo) { setAviso('Elige el tipo de movimiento.'); tipoRef.current && tipoRef.current.focus(); return; }
    setBusy(true); setAviso('');
    try {
      const { datos, f } = datosClasificar(v, base, estado);
      const regla = estado === 'clasificado' && v.regla && v.patron.trim().length >= 3;
      await teso.clasificarMovimiento(supabase, m.id, datos, regla ? { marca: MARCA, patron: v.patron.trim(), tipo: v.tipo, tercero_id: v.tercero_id || '', obra_id: v.obra_id || '' } : null);
      await onGuardado(estado === m.estado, !!(estado === 'clasificado' && f) || regla);
    } catch (e) { setAviso('No se pudo guardar: ' + e.message); }
    setBusy(false);
  };

  useTeclas({
    g: () => guardar('clasificado'), s: () => guardar('clasificado'),
    p: () => m.estado !== 'clasificado' && guardar('provisional'),
    d: () => guardar('ignorado'),
    enter: () => tipoRef.current && tipoRef.current.focus(),
  }, [c, busy, m.id]);
  // En un campo: Ctrl+Intro guarda y Esc sale del campo (para volver a moverse con las flechas).
  // Ctrl+S guarda también fuera de los campos (X2).
  useEffect(() => {
    const h = (e) => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); guardar('clasificado'); } };
    addEventListener('keydown', h);
    return () => removeEventListener('keydown', h);
  }, [c, busy, m.id]);
  const enForm = (e) => {
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); guardar('clasificado'); }
    else if (e.key === 'Escape') e.target.blur();
  };

  const opciones = (obj, vacio) => [<option value="">{vacio}</option>, ...Object.entries(obj).map(([k, t]) => <option value={k}>{t}</option>)];
  return (
    <div class="ficha" onKeyDown={enForm} data-tecla-g>
      <div class="etq">{fecha(m.f_operacion)}{m.f_valor && m.f_valor !== m.f_operacion ? ` · valor ${fecha(m.f_valor)}` : ''}</div>
      <div class="importe-grande">{eur(m.importe)}</div>
      <div class="concepto">{m.concepto}</div>
      {m.ordenante && <div class="sub">{m.ordenante}</div>}
      {sugerencia.length > 0 && m.estado === 'pendiente' && (
        <div class="sugerencia">{p.porRegla ? 'Por regla guardada' : 'Sugerencia'}: {sugerencia.join(' · ')}</div>
      )}
      <Campo k="Tipo">
        <select ref={tipoRef} value={c.tipo} onChange={pon('tipo')}>{opciones(teso.TIPOS, 'Elegir…')}</select>
      </Campo>
      <Campo k="Proveedor, subcontrata o persona">
        <select value={c.tercero_id} onChange={pon('tercero_id')}>{opciones(Object.fromEntries(base.terceros.map((t) => [t.id, t.nombre])), 'Sin asignar')}</select>
      </Campo>
      <Campo k="Obra (si es de varias, la más grande)">
        <select value={c.obra_id} onChange={pon('obra_id')}>{opciones(Object.fromEntries(obras.map((o) => [o.id, nombreObra(o)])), 'Sin obra (gasto general)')}</select>
      </Campo>
      {opcionesFac.length > 0 && (
        <Campo k="Factura recibida que paga">
          <select value={c.factura_id} onChange={pon('factura_id')}>{opciones(Object.fromEntries(opcionesFac.map((f) => [f.id, [f.proveedor, f.numero, fecha(f.fecha)].filter(Boolean).join(' · ')])), 'Ninguna')}</select>
        </Campo>
      )}
      <Campo k="Base sin IVA (vacío si no lleva IVA o va con factura)">
        <input value={c.base} onInput={pon('base')} inputMode="decimal" autocomplete="off" />
      </Campo>
      <Campo k="Nota"><input value={c.nota} onInput={pon('nota')} autocomplete="off" /></Campo>
      <label class="check"><input type="checkbox" checked={c.regla} onChange={pon('regla')} /> Recordar para los próximos cuyo concepto contenga:</label>
      <input value={c.patron} onInput={pon('patron')} disabled={!c.regla} autocomplete="off" aria-label="Texto de la regla" />
      {aviso && <div class="aviso aviso-error">{aviso}</div>}
      <div class="acciones">
        <button class="btn btn-pri escribe" disabled={busy} onClick={() => guardar('clasificado')} title="Guardar (G, S o Ctrl+S)">{busy ? 'Guardando…' : 'Guardar'} <Kbd>G</Kbd></button>
        {m.estado !== 'clasificado' && <button class="btn btn-sec escribe" disabled={busy} onClick={() => guardar('provisional')} title="Provisional (P)">Provisional <Kbd>P</Kbd></button>}
        <button class="btn btn-sec escribe" disabled={busy} onClick={() => guardar('ignorado')} title="Descartar (D)">{cuenta && cuenta.tipo === 'socio' ? 'Personal' : 'No es de empresa'} <Kbd>D</Kbd></button>
      </div>
    </div>
  );
}

/* --- gastos (solo lectura en esta entrega; pestaña de Compras desde R5) ------- */
const PERIODOS = [['mes', 'Este mes'], ['mes_ant', 'Mes anterior'], ['trim', 'Trimestre'], ['anio', 'Año'], ['todo', 'Todo']];
const ESTADOS_GASTO = { completo: 'Completo', pendiente_factura: 'Falta factura' };

// foco: id del gasto, u «obra=<id>» para abrir los gastos de una obra (paleta, «#»).
export function Gastos({ base, foco }) {
  const deObra = /^obra=/.test(foco || '') ? foco.slice(5) : '';
  if (deObra) foco = '';
  const [per, setPer] = useState(foco || deObra ? 'todo' : 'anio');
  const [estado, setEstado] = useState('');
  const [texto, setTexto] = useState('');
  const [obra, setObra] = useState(deObra);
  const [sel, setSel] = useState(foco || null);
  const [visor, setVisor] = useState(false);
  const r = useMemo(() => {
    const { desde, hasta } = teso.periodo(per);
    const enPer = base.gastos.filter((g) => (!desde || g.fecha >= desde) && (!hasta || g.fecha <= hasta)
      && (!obra || (g.lineas || []).some((l) => l.obra_id === obra)));
    return teso.filtrarGastos(enPer, { estado, texto }, base.terceros);
  }, [base, per, estado, texto, obra]);
  useEffect(() => { if (!r.filas.some((g) => g.id === sel)) setSel((r.filas[0] || {}).id || null); }, [r]);
  const g = porId(r.filas, sel);
  const pdf = visor && g && urlVisor(g.drive_url);
  useTeclas({ escape: () => setVisor(false) }, []);
  const ponFiltros = (x) => { setPer(x.per || 'anio'); setEstado(x.estado ?? ''); setTexto(x.texto ?? ''); setObra(x.obra ?? ''); };
  const quien = (x) => nombre(base.terceros, x.tercero_id) || x.concepto || x.nota || teso.DOC_TIPOS[x.doc_tipo];
  const obraDe = (x) => { const ls = x.lineas || []; const ids = [...new Set(ls.map((l) => l.obra_id))]; return ids.length > 1 ? 'Varias' : nombreObra(porId(base.obras, ids[0])); };

  return (
    <>
      <div class="filtros">
        <div class="segmentos">{PERIODOS.map(([k, t]) => <button class={per === k ? 'on' : ''} onClick={() => setPer(k)}>{t}</button>)}</div>
        <select value={estado} onChange={(e) => setEstado(e.target.value)} aria-label="Estado">
          <option value="">Todos</option><option value="pendiente_factura">Falta factura</option><option value="sin_banco">Sin movimiento de banco</option>
        </select>
        <select value={obra} onChange={(e) => setObra(e.target.value)} aria-label="Obra">
          <option value="">Todas las obras</option>
          {base.obras.map((o) => <option value={o.id}>{nombreObra(o)}</option>)}
        </select>
        <input class="buscar" placeholder="Filtrar por proveedor, concepto, nota o número" value={texto} onInput={(e) => setTexto(e.target.value)} />
      </div>
      <Dividido visor={pdf && <Visor url={pdf} titulo={`Gasto ${fecha(g.fecha)} · ${eur(g.total)}`} cerrar={() => setVisor(false)} />}>
        <TablaPro id="tesoreria-gastos" filas={r.filas} sel={sel} onSel={setSel} vacio="No hay gastos con este filtro."
          filtros={{ per, estado, texto, obra }} ponFiltros={ponFiltros}
          chips={[estado && { t: estado === 'pendiente_factura' ? 'Falta factura' : 'Sin movimiento de banco', quitar: () => setEstado('') },
            obra && { t: `Obra: ${nombreObra(porId(base.obras, obra)) || 'otra'}`, quitar: () => setObra('') },
            texto.trim() && { t: `«${texto.trim()}»`, quitar: () => setTexto('') }].filter(Boolean)}
          pie={<>{r.n} gastos · base {eur(r.base)} · IVA {eur(r.iva)} · <b>total {eur(r.total)}</b></>}
          cols={[
            { id: 'fecha', t: 'Fecha', f: (x) => fecha(x.fecha), v: (x) => x.fecha, cls: 'c-fecha' },
            { id: 'proveedor', t: 'Proveedor / concepto', f: (x) => <div class="trunc">{quien(x)}</div>, v: quien, agrupar: true },
            { id: 'numero', t: 'Número', f: (x) => x.numero, v: (x) => x.numero, cls: 'trunc c-numero', oculta: true },
            { id: 'obra', t: 'Obra', f: (x) => obraDe(x) || <span class="sub">—</span>, v: obraDe, cls: 'trunc c-ancha', agrupar: true },
            { id: 'base', t: 'Base', f: (x) => eur(x.base), v: (x) => num(x.base), cls: 'num c-imp', suma: true, oculta: true },
            { id: 'iva', t: 'IVA', f: (x) => eur(x.iva), v: (x) => num(x.iva), cls: 'num c-imp', suma: true, oculta: true },
            { id: 'total', t: 'Total', f: (x) => eur(x.total), v: (x) => num(x.total), cls: 'num c-imp', suma: true },
            { id: 'pagador', t: 'Pagó', f: (x) => teso.PAGADORES[x.pagador] || x.pagador, v: (x) => teso.PAGADORES[x.pagador] || x.pagador, cls: 'c-media', agrupar: true, oculta: true },
            { id: 'estado', t: 'Estado', f: (x) => (x.estado === 'pendiente_factura' ? <span class="chip chip-aviso">Falta factura</span> : ESTADOS_GASTO[x.estado] || x.estado), v: (x) => ESTADOS_GASTO[x.estado] || x.estado, cls: 'c-media', agrupar: true },
            { id: 'banco', t: 'Banco', f: (x) => ((x.conc || []).length ? '✓' : <span class="sub">—</span>), v: (x) => ((x.conc || []).length ? 'Sí' : 'No'), cls: 'c-corta' },
          ]} />
        <aside class="detalle">{g ? <FichaGasto g={g} base={base} verPdf={() => setVisor(true)} /> : <div class="vacio">Elige un gasto.</div>}</aside>
      </Dividido>
    </>
  );
}

export function FichaGasto({ g, base, verPdf }) {
  const f = porId(base.facturas, g.factura_id);
  return (
    <div class="ficha">
      <div class="etq">{fecha(g.fecha)} · {teso.DOC_TIPOS[g.doc_tipo] || g.doc_tipo}{g.numero ? ` ${g.numero}` : ''}</div>
      <div class="importe-grande">{eur(g.total)}</div>
      <div class="concepto">{nombre(base.terceros, g.tercero_id) || g.concepto || '—'}</div>
      {g.concepto && nombre(base.terceros, g.tercero_id) && <div class="sub">{g.concepto}</div>}
      <div class="datos">
        <Dato k="Base">{eur(g.base)}</Dato>
        <Dato k="IVA">{eur(g.iva)}</Dato>
        <Dato k="Pagó">{teso.PAGADORES[g.pagador] || g.pagador}</Dato>
        <Dato k="Deducible">{g.deducible ? 'Sí' : 'No'}</Dato>
        <Dato k="Estado">{ESTADOS_GASTO[g.estado] || g.estado}</Dato>
      </div>
      {g.nota && <p class="nota">{g.nota}</p>}
      <div class="acciones">
        {verPdf && urlVisor(g.drive_url) && <button class="btn btn-pri solo-escritorio" onClick={verPdf}>Ver PDF al lado</button>}
        <EnlaceDrive url={g.drive_url}>PDF del gasto</EnlaceDrive>
        {f && <a class="btn btn-sec" href={`#/compras/facturas/${f.id}`}>Ver factura {f.numero || ''}</a>}
      </div>
      <h2>Reparto</h2>
      {(g.lineas || []).length ? (
        <table class="mini">{g.lineas.map((l) => <tr><td>{l.imputacion === teso.GENERAL ? `Estructura / general · ${l.motivo_general || ''}` : nombreObra(porId(base.obras, l.obra_id)) || <span class="falta">Sin obra</span>}</td><td>{teso.CATEGORIAS[l.categoria] || l.categoria}{l.cuenta_pgc ? ` · ${l.cuenta_pgc}` : ''}</td><td class="num">{eur(l.importe)}</td></tr>)}</table>
      ) : <div class="sub">Sin líneas.</div>}
      <h2>Banco</h2>
      {(g.conc || []).length ? (
        <table class="mini">{g.conc.map((c) => <tr><td>{fecha(c.mov && c.mov.f_operacion)}</td><td class="trunc">{c.mov && c.mov.concepto}</td><td class="num">{eur(c.importe)}</td></tr>)}</table>
      ) : <div class="sub">Sin movimiento de banco enlazado.</div>}
    </div>
  );
}

/* --- proveedores: datos bancarios (etapa173; solo Administración por RLS) ---- */
const ibanTxt = (i) => (i ? i.replace(/(.{4})/g, '$1 ').trim() : '');
export function Proveedores({ base, recargar, foco }) {
  const [texto, setTexto] = useState('');
  const [sel, setSel] = useState(foco || null);
  const filas = useMemo(() => {
    const t = teso.norm(texto);
    return base.terceros.filter((x) => !t || teso.norm([x.nombre, x.nif, ...(x.alias || [])].join(' ')).includes(t));
  }, [base, texto]);
  useEffect(() => { if (!filas.some((x) => x.id === sel)) setSel((filas[0] || {}).id || null); }, [filas]);
  const t = porId(filas, sel);
  const cuenta = (x) => (!x.iban ? '' : x.iban_verificado_en ? 'Verificada' : 'Sin verificar');
  return (
    <>
      <div class="filtros">
        <input class="buscar" placeholder="Filtrar por nombre, NIF o alias" value={texto} onInput={(e) => setTexto(e.target.value)} />
      </div>
      <Dividido>
        <TablaPro id="tesoreria-proveedores" filas={filas} sel={sel} onSel={setSel} vacio="No hay terceros con este filtro."
          filtros={{ texto }} ponFiltros={(x) => setTexto(x.texto ?? '')}
          pie={<>{filas.length} terceros</>}
          cols={[
            { id: 'nombre', t: 'Nombre', f: (x) => <div class="trunc">{x.nombre}</div>, v: (x) => x.nombre },
            { id: 'nif', t: 'NIF', f: (x) => x.nif || <span class="sub">—</span>, v: (x) => x.nif, cls: 'c-media' },
            { id: 'tipo', t: 'Tipo', f: (x) => teso.TIPOS_TERCERO[x.tipo] || x.tipo, v: (x) => teso.TIPOS_TERCERO[x.tipo] || x.tipo, cls: 'c-media', agrupar: true },
            { id: 'iban', t: 'Cuenta', f: (x) => (!x.iban ? <span class="sub">—</span> : x.iban_verificado_en ? 'Verificada' : <span class="chip chip-aviso">Sin verificar</span>), v: cuenta, cls: 'c-media', agrupar: true },
          ]} />
        <aside class="detalle">{t ? <FichaTercero key={t.id} t={t} recargar={recargar} empleados={base.empleados} /> : <div class="vacio">Elige un tercero.</div>}</aside>
      </Dividido>
    </>
  );
}

const ERR_IBAN = { teso_terceros_iban_check: 'IBAN no válido: ES y 22 cifras, con dígito de control correcto.', teso_terceros_bic_check: 'BIC no válido: 8 u 11 letras o cifras.',
  teso_terceros_email_check: 'Correo no válido.', teso_terceros_telefono_check: 'Teléfono no válido: solo cifras, espacios y +.' };
const vacioNull = (v) => (v || '').trim() || null;
function FichaTercero({ t, recargar, empleados }) {
  const [c, setC] = useState({ empleado_id: t.empleado_id || '', iban: t.iban || '', bic: t.bic || '', iban_fuente: t.iban_fuente || '', direccion: t.direccion || '', contacto: t.contacto || '', email: t.email || '', telefono: t.telefono || '' });
  const [busy, setBusy] = useState(false);
  const [aviso, setAviso] = useState('');
  const [avisoEmp, setAvisoEmp] = useState('');
  const pon = (k) => (e) => setC({ ...c, [k]: e.target.value });
  const grabar = async (campos, setErr = setAviso) => {
    if (!esAdmin()) return;   // P1: sin administración, solo lectura
    setBusy(true); setAviso(''); setAvisoEmp('');
    try { await teso.guardar(supabase, 'terceros', { id: t.id, ...campos }); await recargar(); }
    catch (e) { const k = Object.keys(ERR_IBAN).find((x) => String(e.message).includes(x)); setErr(k ? ERR_IBAN[k] : e.message); }
    finally { setBusy(false); }
  };
  return (
    <div class="ficha">
      <div class="etq">{teso.TIPOS_TERCERO[t.tipo] || t.tipo}{t.nif ? ` · ${t.nif}` : ''}</div>
      <div class="concepto">{t.nombre}</div>
      {(t.alias || []).length > 0 && <div class="sub">{t.alias.join(' · ')}</div>}
      {t.tipo === 'trabajador' && <>
        <h2>Empleado</h2>
        {!t.empleado_id && <div class="aviso aviso-error">Sin enlazar: el trabajador no verá sus anticipos.</div>}
        {/* MEM-014: enlaza el tercero con su ficha de empleado (misma marca) para «Anticipos del mes» en la app. */}
        <Campo k="Empleado"><select value={c.empleado_id} onChange={pon('empleado_id')}>
          <option value="">Sin enlazar</option>
          {(empleados || []).filter((e) => (e.activo !== false || e.id === t.empleado_id) && e.marca === t.marca).sort((a, b) => (a.nombre_completo || a.nombre).localeCompare(b.nombre_completo || b.nombre))
            .map((e) => <option value={e.id}>{e.nombre_completo || e.nombre}</option>)}
        </select></Campo>
        <div class="acciones escribe"><button class="btn btn-sec" disabled={busy || c.empleado_id === (t.empleado_id || '')} onClick={() => grabar({ empleado_id: c.empleado_id || null }, setAvisoEmp)}>{busy ? 'Guardando…' : 'Guardar empleado'}</button></div>
        {avisoEmp && <div class="aviso aviso-error">{avisoEmp}</div>}
      </>}
      <h2>Contacto</h2>
      <div class="datos">
        <Dato k="Dirección">{t.direccion || null}</Dato>
        <Dato k="Persona de contacto">{t.contacto || null}</Dato>
        <Dato k="Teléfono">{t.telefono ? <a href={`tel:${t.telefono.replace(/\s/g, '')}`}>{t.telefono}</a> : null}</Dato>
        <Dato k="Correo">{t.email ? <a href={`mailto:${t.email}`}>{t.email}</a> : null}</Dato>
      </div>
      <h2>Datos bancarios</h2>
      {t.iban && !t.iban_verificado_en && <div class="aviso aviso-error">Cuenta sin verificar: confirmar por teléfono con el proveedor antes de pagar.</div>}
      <div class="datos">
        <Dato k="IBAN">{t.iban ? ibanTxt(t.iban) : null}</Dato>
        <Dato k="BIC">{t.bic || null}</Dato>
        <Dato k="Fuente">{t.iban_fuente || null}</Dato>
        <Dato k="Verificada">{t.iban_verificado_en ? fecha(t.iban_verificado_en) : (t.iban ? <span class="falta">Sin verificar</span> : null)}</Dato>
      </div>
      <h2>Editar</h2>
      <Campo k="IBAN"><input value={c.iban} onInput={pon('iban')} autocomplete="off" spellcheck={false} placeholder="ES00 0000 0000 0000 0000 0000" /></Campo>
      <Campo k="BIC"><input value={c.bic} onInput={pon('bic')} autocomplete="off" spellcheck={false} /></Campo>
      <Campo k="Fuente (de dónde sale el IBAN)"><input value={c.iban_fuente} onInput={pon('iban_fuente')} autocomplete="off" /></Campo>
      <Campo k="Dirección"><input value={c.direccion} onInput={pon('direccion')} autocomplete="off" /></Campo>
      <Campo k="Persona de contacto"><input value={c.contacto} onInput={pon('contacto')} autocomplete="off" /></Campo>
      <Campo k="Teléfono"><input type="tel" value={c.telefono} onInput={pon('telefono')} autocomplete="off" /></Campo>
      <Campo k="Correo"><input type="email" value={c.email} onInput={pon('email')} autocomplete="off" spellcheck={false} /></Campo>
      <p class="sub">Si cambia el IBAN, la verificación se anula sola.</p>
      {aviso && <div class="aviso aviso-error">{aviso}</div>}
      <div class="acciones">
        <button class="btn btn-pri escribe" disabled={busy} onClick={() => grabar({ ...(t.tipo === 'trabajador' ? { empleado_id: c.empleado_id || null } : {}), iban: c.iban, bic: c.bic, iban_fuente: vacioNull(c.iban_fuente), direccion: vacioNull(c.direccion), contacto: vacioNull(c.contacto), email: vacioNull(c.email), telefono: vacioNull(c.telefono) })}>{busy ? 'Guardando…' : 'Guardar'}</button>
        {t.iban && !t.iban_verificado_en && <button class="btn btn-sec escribe" disabled={busy} onClick={() => grabar({ iban_verificado_en: hoyIso() })}>Marcar verificado hoy</button>}
      </div>
    </div>
  );
}
