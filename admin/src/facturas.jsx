import { useEffect, useMemo, useState } from 'preact/hooks';
import { fr, teso, supabase, leer, esAdmin } from './datos.js';
import { eur, fecha, trimestre, nombreObra, porId } from './util.js';
import { Dato, EnlaceDrive, Dividido, Visor, urlVisor, useTeclas, Estado } from './comun.jsx';
import { TablaPro } from './tablapro.jsx';
import { SelectorObra, pasarAGasto } from './conciliacion.jsx';

// El pago no se marca a mano: sale de la conciliación con el banco (v_factura_pago, etapa141).
const PAGO = { pendiente: 'Sin pagar', parcial: 'Pago parcial', pagada: 'Pagada' };
const TONO_PAGO = { pendiente: 'av', parcial: 'av', pagada: 'ok' };
const num = (n) => (n == null || n === '' ? null : Number(n));

export function Facturas({ base, recargar, foco }) {
  const trims = useMemo(() => [...new Set(base.facturas.map((f) => trimestre(f.fecha)).filter(Boolean))].sort().reverse(), [base]);
  const [trim, setTrim] = useState(foco ? '' : trims[0] || '');
  const [estado, setEstado] = useState('');
  const [conGasto, setConGasto] = useState('');
  const [texto, setTexto] = useState('');
  const [sel, setSel] = useState(foco || null);
  const [visor, setVisor] = useState(false);
  const gastoDe = useMemo(() => new Map(base.gastos.filter((g) => g.factura_id).map((g) => [g.factura_id, g])), [base]);

  const filas = useMemo(() => {
    const t = texto.trim().toLowerCase();
    return base.facturas
      .filter((f) => (!trim || trimestre(f.fecha) === trim) && (!estado || f.estado === estado)
        && (!conGasto || (conGasto === 'sin') === !gastoDe.has(f.id))
        && (!t || [f.proveedor, f.numero, f.cif, f.concepto, String(f.total)].join(' ').toLowerCase().includes(t)))
      .sort((a, b) => String(b.fecha || '').localeCompare(String(a.fecha || '')));
  }, [base, trim, estado, conGasto, texto]);
  useEffect(() => { if (!filas.some((f) => f.id === sel)) setSel((filas[0] || {}).id || null); }, [filas]);
  const obraDe = (x) => (x.imputacion === teso.GENERAL ? 'Estructura / general' : nombreObra(porId(base.obras, x.obra_id)));
  const suma = (k) => filas.reduce((a, f) => a + (Number(f[k]) || 0), 0);
  const f = porId(filas, sel);
  const pdf = visor && f && urlVisor(f.drive_url);
  useTeclas({ escape: () => setVisor(false) }, []);
  const ponFiltros = (x) => { setTrim(x.trim ?? ''); setEstado(x.estado ?? ''); setConGasto(x.conGasto ?? ''); setTexto(x.texto ?? ''); };

  return (
    <>
      <div class="filtros">
        <select value={trim} onChange={(e) => setTrim(e.target.value)} aria-label="Trimestre">
          <option value="">Todos los trimestres</option>
          {trims.map((t) => <option value={t}>{t.replace('-', ' ')}</option>)}
        </select>
        <div class="segmentos">
          {[['', 'Todas'], ...Object.entries(fr.ESTADOS)].map(([k, t]) => <button class={estado === k ? 'on' : ''} onClick={() => setEstado(k)}>{t}</button>)}
        </div>
        <select value={conGasto} onChange={(e) => setConGasto(e.target.value)} aria-label="Gasto">
          <option value="">Con y sin gasto</option><option value="con">Con gasto</option><option value="sin">Sin gasto</option>
        </select>
        <input class="buscar" placeholder="Filtrar por proveedor, número, CIF o importe" value={texto} onInput={(e) => setTexto(e.target.value)} />
      </div>
      <Dividido visor={pdf && <Visor url={pdf} titulo={`${f.proveedor || 'Factura'} ${f.numero || ''}`} cerrar={() => setVisor(false)} />}>
        <TablaPro id="facturas" filas={filas} sel={sel} onSel={setSel} vacio="No hay facturas con este filtro."
          filtros={{ trim, estado, conGasto, texto }} ponFiltros={ponFiltros}
          chips={[trim && { t: `Trimestre: ${trim.replace('-', ' ')}`, quitar: () => setTrim('') },
            estado && { t: `Estado: ${(fr.ESTADOS[estado] || estado).toLowerCase()}`, quitar: () => setEstado('') },
            conGasto && { t: conGasto === 'sin' ? 'Sin gasto' : 'Con gasto', quitar: () => setConGasto('') },
            texto.trim() && { t: `«${texto.trim()}»`, quitar: () => setTexto('') }].filter(Boolean)}
          pie={<>{filas.length} facturas · base {eur(suma('base'))} · IVA {eur(suma('iva'))} · <b>total {eur(suma('total'))}</b></>}
          cols={[
            { id: 'fecha', t: 'Fecha', f: (x) => fecha(x.fecha), v: (x) => x.fecha, cls: 'c-fecha' },
            { id: 'proveedor', t: 'Proveedor', f: (x) => <div class="trunc">{x.proveedor || <span class="falta">Sin leer</span>}</div>, v: (x) => x.proveedor, agrupar: true },
            { id: 'cif', t: 'CIF', f: (x) => x.cif, v: (x) => x.cif, cls: 'trunc c-numero', oculta: true },
            { id: 'numero', t: 'Número', f: (x) => x.numero, v: (x) => x.numero, cls: 'trunc c-numero' },
            { id: 'obra', t: 'Obra', f: (x) => obraDe(x) || <span class="sub">—</span>, v: obraDe, cls: 'trunc c-ancha', agrupar: true, oculta: true },
            { id: 'trimestre', t: 'Trimestre', f: (x) => trimestre(x.fecha).replace('-', ' '), v: (x) => trimestre(x.fecha), cls: 'c-numero', agrupar: true, oculta: true },
            { id: 'base', t: 'Base', f: (x) => eur(x.base), v: (x) => num(x.base), cls: 'num c-imp', suma: true, oculta: true },
            { id: 'iva', t: 'IVA', f: (x) => eur(x.iva), v: (x) => num(x.iva), cls: 'num c-imp', suma: true, oculta: true },
            { id: 'total', t: 'Total', f: (x) => eur(x.total), v: (x) => num(x.total), cls: 'num c-imp', suma: true },
            { id: 'estado', t: 'Estado', f: (x) => <Estado tono={x.estado === 'pendiente_revision' ? 'av' : 'ok'}>{fr.ESTADOS[x.estado] || x.estado}</Estado>, v: (x) => fr.ESTADOS[x.estado] || x.estado, cls: 'c-media', agrupar: true },
            { id: 'pago', t: 'Pago', f: (x) => { const e = (base.pagos.get(x.id) || {}).estado_pago; return PAGO[e] ? <Estado tono={TONO_PAGO[e]}>{PAGO[e]}</Estado> : <span class="sub">—</span>; }, v: (x) => PAGO[(base.pagos.get(x.id) || {}).estado_pago] || '', cls: 'c-media', agrupar: true },
            { id: 'gasto', t: 'Gasto', f: (x) => (gastoDe.has(x.id) ? '✓' : Number(x.total) ? <span class="falta">Sin gasto</span> : <span class="sub">0 €</span>), v: (x) => (gastoDe.has(x.id) ? 'Con gasto' : 'Sin gasto'), cls: 'c-gasto' },
          ]} />
        <aside class="detalle">{f ? <FichaFactura key={f.id} f={f} gasto={gastoDe.get(f.id)} base={base} recargar={recargar} verPdf={() => setVisor(true)} /> : <div class="vacio">Elige una factura.</div>}</aside>
      </Dividido>
    </>
  );
}

function FichaFactura({ f, gasto, base, recargar, verPdf }) {
  const pago = base.pagos.get(f.id);
  return (
    <div class="ficha">
      <div class="etq">{fecha(f.fecha)} · {trimestre(f.fecha).replace('-', ' ')}</div>
      <div class="importe-grande">{eur(f.total)}</div>
      <div class="concepto">{f.proveedor || 'Proveedor sin leer'}</div>
      <div class="datos">
        <Dato k="Número">{f.numero}</Dato>
        <Dato k="CIF">{f.cif}</Dato>
        <Dato k="Base">{eur(f.base)}</Dato>
        <Dato k="IVA">{eur(f.iva)}</Dato>
        <Dato k="Estado">{fr.ESTADOS[f.estado] || f.estado}</Dato>
        <Dato k="Obra">{f.imputacion === teso.GENERAL ? `Estructura / general · ${f.motivo_general || ''}` : nombreObra(porId(base.obras, f.obra_id)) || null}</Dato>
        <Dato k="Categoría">{teso.CATEGORIAS[f.categoria] || null}</Dato>
        <Dato k="Pago">{pago ? `${PAGO[pago.estado_pago] || pago.estado_pago}${Number(pago.pagado) ? ` · ${eur(pago.pagado)}${pago.ultimo_pago ? ' el ' + fecha(pago.ultimo_pago) : ''}` : ''}` : null}</Dato>
      </div>
      {f.concepto && <p class="nota">{f.concepto}</p>}
      {f.drive_error && <div class="aviso aviso-error">Drive: {f.drive_error}</div>}
      <div class="acciones">
        {urlVisor(f.drive_url) && <button class="btn btn-sec solo-escritorio" onClick={verPdf}>Ver PDF al lado</button>}
        <EnlaceDrive url={f.drive_url}>PDF en Drive</EnlaceDrive>
        <EnlaceDrive url={f.drive_obra_url}>Copia en la obra</EnlaceDrive>
        {!f.drive_url && <span class="sub">Sin copia en Drive.</span>}
      </div>
      <h2>Gasto</h2>
      {gasto ? (
        <div class="enlazado">
          <div>{fecha(gasto.fecha)} · {eur(gasto.total)} · {gasto.estado === 'pendiente_factura' ? 'falta factura' : 'completo'} · {(gasto.conc || []).length ? 'con banco' : 'sin banco'}</div>
          <a class="btn btn-sec" href={`#/compras/gastos/${gasto.id}`}>Ver gasto</a>
        </div>
      ) : f.estado === 'pendiente_revision' ? <div class="falta">Sin gasto: primero hay que revisarla en la app (Facturas).</div>
        : Number(f.total) ? <ImputarFactura f={f} base={base} recargar={recargar} /> : <div class="sub">Sin gasto (0 €).</div>}
    </div>
  );
}

// Obra (o general con motivo) y categoría de una factura revisada sin gasto: la misma escritura que la cola
// «Facturas sin gasto» de Conciliación (teso_factura_a_gasto). Si hay un gasto suelto que encaja, se enlaza.
function ImputarFactura({ f, base, recargar }) {
  const [fila, setFila] = useState(undefined);
  const [c, setC] = useState({ obra: f.imputacion === teso.GENERAL ? teso.GENERAL : f.obra_id || '', categoria: f.categoria || '', motivo: f.motivo_general || '' });
  const [busy, setBusy] = useState(false);
  const [aviso, setAviso] = useState('');
  useEffect(() => {
    leer(supabase.from('v_facturas_sin_gasto').select('*').eq('factura_id', f.id).limit(1)).then((r) => setFila(r[0] || null)).catch((e) => { setAviso('No se pudo comprobar: ' + e.message); setFila(null); });
  }, [f.id]);
  const pasar = async (enlazar) => {
    if (!esAdmin()) return;   // P1: sin administración, solo lectura
    if (busy || !fila) return;
    setBusy(true); setAviso('');
    try { const txt = await pasarAGasto(fila, c, enlazar); await recargar(); setAviso(txt); } catch (e) { setAviso(e.message); }
    setBusy(false);
  };
  if (fila === undefined) return <div class="sub">Comprobando…</div>;
  if (!fila) return <div class="falta">Sin gasto.{aviso && <div class="aviso aviso-error">{aviso}</div>}</div>;
  return (
    <div class="imputar-ficha">
      {fila.gasto_propuesto_id ? <>
        <div class="falta">Sin gasto. Hay un gasto que encaja: del {fecha(fila.gasto_fecha)} · {eur(fila.gasto_total)}{fila.gasto_concepto ? ` · ${fila.gasto_concepto}` : ''}{fila.candidatos > 1 && <> <Estado tono="av">{fila.candidatos} posibles</Estado></>}</div>
        <div class="acciones escribe"><button class="btn btn-pri" disabled={busy} onClick={() => pasar(true)}>{busy ? 'Guardando…' : 'Enlazar con ese gasto'}</button></div>
      </> : <>
        <div class="falta">Sin gasto. Elige obra y categoría para crearlo:</div>
        <div class="imputar">
          <SelectorObra base={base} valor={c.obra} onChange={(v) => setC({ ...c, obra: v })} />
          <select value={c.categoria} onChange={(e) => setC({ ...c, categoria: e.target.value })} aria-label="Categoría" aria-invalid={c.categoria ? undefined : 'true'}>
            <option value="">Categoría…</option>{Object.entries(teso.CATEGORIAS).map(([k, t]) => <option value={k}>{t}</option>)}
          </select>
          {c.obra === teso.GENERAL && <input value={c.motivo} onInput={(e) => setC({ ...c, motivo: e.target.value })} placeholder="Motivo" aria-label="Motivo" />}
        </div>
        <div class="acciones escribe"><button class="btn btn-pri" disabled={busy} onClick={() => pasar(false)}>{busy ? 'Guardando…' : `Crear gasto de ${eur(f.total)}`}</button></div>
      </>}
      {aviso && <div class="aviso" role="status">{aviso}</div>}
    </div>
  );
}
