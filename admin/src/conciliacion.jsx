// Tesorería · colas de trabajo del ERP (BEN-SIS-MEM-002).
//  Conciliación (D7, etapa152): gastos sin movimiento de banco con su propuesta (mismo importe ±0,01,
//    fecha ±45 días, sin proveedor contradictorio) y facturas revisadas sin gasto. Aceptar = una RPC
//    (teso_conciliar_lote / teso_factura_a_gasto) que vuelve a comprobarlo todo en el servidor.
//  Sin obra (D5, etapa151): líneas de gasto sin obra ni «Estructura / general»; asignación en bloque.
import { useEffect, useMemo, useState } from 'preact/hooks';
import { supabase, teso, MARCA, esAdmin } from './datos.js';
import { eur, fecha, nombreObra, porId } from './util.js';
import { Esqueleto } from './comun.jsx';

const nombre = (lista, id) => (porId(lista, id) || {}).nombre || '';
const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const pendienteDe = (g) => r2(Math.abs(Number(g.total) || 0) - (g.conc || []).reduce((a, c) => a + Math.abs(Number(c.importe) || 0), 0));
const obrasAbiertas = (base, actual) => base.obras.filter((o) => o.estado !== 'cerrada' || o.id === actual);

// Selector de imputación: obra, o «Estructura / general» (pide motivo).
export function SelectorObra({ base, valor, onChange, etiqueta = 'Obra' }) {
  return (
    <select value={valor} onChange={(e) => onChange(e.target.value)} aria-label={etiqueta} aria-invalid={valor ? undefined : 'true'}>
      <option value="">Elegir obra…</option>
      <option value={teso.GENERAL}>Estructura / general (con motivo)</option>
      {obrasAbiertas(base, valor).map((o) => <option value={o.id}>{nombreObra(o)}</option>)}
    </select>
  );
}

export function Conciliacion({ base, recargar }) {
  const [vista, setVista] = useState('gastos');
  const [props, setProps] = useState(null);
  const [facs, setFacs] = useState(null);
  const [aviso, setAviso] = useState('');
  const [busy, setBusy] = useState(false);
  const cargar = async () => {
    try { const [p, f] = await Promise.all([teso.propuestasConciliacion(supabase, MARCA), teso.facturasSinGasto(supabase, MARCA)]); setProps(p); setFacs(f); }
    catch (e) { setAviso('No se pudo cargar: ' + e.message); setProps([]); setFacs([]); }
  };
  useEffect(() => { cargar(); }, []);
  const hecho = async (txt) => { setAviso(txt); await recargar(); await cargar(); };

  const sinBanco = useMemo(() => base.gastos.filter((g) => pendienteDe(g) > 0.01), [base]);
  return (
    <>
      <div class="filtros">
        <div class="segmentos" role="group" aria-label="Cola">
          <button class={vista === 'gastos' ? 'on' : ''} onClick={() => setVista('gastos')}>Gastos sin banco · {sinBanco.length}</button>
          <button class={vista === 'facturas' ? 'on' : ''} onClick={() => setVista('facturas')}>Facturas sin gasto · {facs ? facs.length : '…'}</button>
        </div>
        <span class="ayuda">Propuesta = mismo importe (±0,01 €) y fecha ±45 días; se comprueba otra vez al aceptar.</span>
      </div>
      {aviso && <div class="aviso" role="status">{aviso}</div>}
      {!props || !facs ? <Esqueleto />
        : vista === 'gastos' ? <ColaGastos base={base} gastos={sinBanco} props={props} busy={busy} setBusy={setBusy} hecho={hecho} setAviso={setAviso} />
          : <ColaFacturas base={base} facs={facs} busy={busy} setBusy={setBusy} hecho={hecho} setAviso={setAviso} />}
    </>
  );
}

function ColaGastos({ base, gastos, props, busy, setBusy, hecho, setAviso }) {
  const mejor = useMemo(() => new Map(props.filter((p) => p.rango === 1).map((p) => [p.gasto_id, p])), [props]);
  const otras = useMemo(() => { const n = {}; props.forEach((p) => { n[p.gasto_id] = (n[p.gasto_id] || 0) + 1; }); return n; }, [props]);
  const filas = useMemo(() => [...gastos].sort((a, b) => (mejor.has(b.id) - mejor.has(a.id)) || String(b.fecha).localeCompare(String(a.fecha))), [gastos, mejor]);
  const [marcados, setMarcados] = useState(new Set());
  const [confirmar, setConfirmar] = useState(false);   // varias: segundo toque (R5)
  useEffect(() => { setConfirmar(false); }, [marcados]);
  const marcar = (id) => setMarcados((m) => { const n = new Set(m); n.has(id) ? n.delete(id) : n.add(id); return n; });
  // «Seguras»: el movimiento solo encaja con este gasto.
  const seguras = () => setMarcados(new Set(filas.filter((g) => mejor.has(g.id) && mejor.get(g.id).gastos_mismo_mov === 1).map((g) => g.id)));
  // Solo cuenta lo marcado que sigue en la cola con propuesta.
  const vivos = filas.filter((g) => marcados.has(g.id) && mejor.has(g.id));
  const aceptar = async (ids) => {
    if (!esAdmin()) return;   // P1: sin administración, solo lectura
    const pares = ids.map((id) => mejor.get(id)).filter(Boolean);
    if (!pares.length || busy) return;
    if (pares.length > 1 && !confirmar) { setConfirmar(true); setAviso(`¿Enlazar ${pares.length} gastos con su movimiento (${eur(ids.reduce((a, id) => a + pendienteDe(filas.find((g) => g.id === id)), 0))})? Pulsa otra vez «Confirmar». Todo o nada: el servidor lo vuelve a comprobar.`); return; }
    setConfirmar(false); setBusy(true); setAviso('');
    try {
      const r = await teso.conciliarLote(supabase, pares);
      setMarcados(new Set());
      await hecho(`${r.hechos} gasto${r.hechos === 1 ? '' : 's'} enlazado${r.hechos === 1 ? '' : 's'} con el banco${r.saltados ? ` · ${r.saltados} ya estaba${r.saltados === 1 ? '' : 'n'} cuadrado${r.saltados === 1 ? '' : 's'}` : ''}.`);
    } catch (e) { setAviso('No se pudo: ' + e.message + '. No se ha guardado ninguno.'); }
    setBusy(false);
  };
  if (!filas.length) return <div class="vacio">Todos los gastos están cuadrados con el banco.</div>;
  const conProp = filas.filter((g) => mejor.has(g.id)).length;
  return (
    <div class="tabla-caja">
      <div class="acciones">
        <button class="btn btn-sec escribe" onClick={seguras} disabled={busy}>Marcar las inequívocas</button>
        <button class="btn btn-pri escribe" onClick={() => aceptar(vivos.map((g) => g.id))} disabled={busy || !vivos.length}>{busy ? 'Guardando…' : confirmar ? `Confirmar: enlazar ${vivos.length}` : `Aceptar marcadas (${vivos.length})`}</button>
      </div>
      <table class="tabla">
        <thead><tr><th class="c-check" /><th class="c-fecha">Fecha</th><th>Gasto</th><th class="c-media">Pagó</th><th class="num c-imp">Pendiente</th><th>Movimiento propuesto</th><th class="c-media" /></tr></thead>
        <tbody>
          {filas.map((g) => {
            const p = mejor.get(g.id);
            return (
              <tr key={g.id}>
                <td class="c-check">{p && <input type="checkbox" aria-label="Marcar" checked={marcados.has(g.id)} onChange={() => marcar(g.id)} />}</td>
                <td class="c-fecha">{fecha(g.fecha)}</td>
                <td class="trunc"><a href={`#/compras/gastos/${g.id}`}>{nombre(base.terceros, g.tercero_id) || g.concepto || g.nota || teso.DOC_TIPOS[g.doc_tipo]}</a></td>
                <td class="c-media">{teso.PAGADORES[g.pagador] || g.pagador}</td>
                <td class="num c-imp">{eur(pendienteDe(g))}</td>
                <td class="trunc">{p ? <>
                  {fecha(p.f_operacion)} · {eur(p.mov_importe)} · {p.mov_concepto || p.mov_ordenante} <span class="sub">({p.dias} d)</span>
                  {p.mismo_tercero && <span class="chip">Mismo proveedor</span>}
                  {p.gastos_mismo_mov > 1 && <span class="chip chip-aviso">Encaja con {p.gastos_mismo_mov} gastos</span>}
                  {otras[g.id] > 1 && <span class="sub"> · {otras[g.id] - 1} más</span>}
                </> : <span class="sub">Sin propuesta{g.pagador !== 'bensol' ? ' (no lo pagó la cuenta de la empresa)' : ''}</span>}</td>
                <td class="c-media">{p && <button class="btn btn-sec escribe" disabled={busy} onClick={() => aceptar([g.id])}>Aceptar</button>}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <div class="pie">{filas.length} gastos sin cuadrar · {conProp} con propuesta · total pendiente {eur(filas.reduce((a, g) => a + pendienteDe(g), 0))}</div>
    </div>
  );
}

// Factura revisada sin gasto (fila de v_facturas_sin_gasto) → enlazar con el gasto propuesto o crear su gasto
// con obra (o general con motivo) y categoría. La usan esta cola y la ficha de la factura en Compras (R5).
export async function pasarAGasto(f, c, enlazar) {
  if (!esAdmin()) return null;   // P1: sin administración, solo lectura
  if (!enlazar) {
    const falta = teso.faltaImputacion({ obra_id: c.obra, motivo_general: c.motivo, categoria: c.categoria });
    if (falta) throw new Error(teso.AVISO_IMPUTACION[falta].replace(' de cada línea', ''));
  }
  try { await teso.facturaAGasto(supabase, f.factura_id, enlazar ? { gastoId: f.gasto_propuesto_id } : { categoria: c.categoria, obraId: c.obra, motivo: c.motivo }); }
  catch (e) { throw new Error('No se pudo: ' + e.message); }
  return enlazar ? 'Factura enlazada con su gasto.' : 'Gasto creado desde la factura.';
}

function ColaFacturas({ base, facs, busy, setBusy, hecho, setAviso }) {
  const [form, setForm] = useState({});   // factura_id → { obra, categoria, motivo }
  const de = (f) => form[f.factura_id] || { obra: f.imputacion === teso.GENERAL ? teso.GENERAL : f.obra_id || '', categoria: f.categoria || '', motivo: f.motivo_general || '' };
  const pon = (f, k, v) => setForm({ ...form, [f.factura_id]: { ...de(f), [k]: v } });
  const pasar = async (f, enlazar) => {
    if (!esAdmin()) return;   // P1: sin administración, solo lectura
    if (busy) return;
    setBusy(true); setAviso('');
    try { const txt = await pasarAGasto(f, de(f), enlazar); await hecho(txt); } catch (e) { setAviso(e.message); }
    setBusy(false);
  };
  if (!facs.length) return <div class="vacio">Todas las facturas revisadas tienen su gasto.</div>;
  return (
    <div class="tabla-caja">
      <table class="tabla">
        <thead><tr><th class="c-fecha">Fecha</th><th>Proveedor</th><th class="num c-imp">Total</th><th>Gasto propuesto o imputación</th><th class="c-media" /></tr></thead>
        <tbody>
          {facs.map((f) => {
            const c = de(f);
            return (
              <tr key={f.factura_id}>
                <td class="c-fecha">{fecha(f.fecha)}</td>
                <td class="trunc"><a href={`#/compras/facturas/${f.factura_id}`}>{f.proveedor || 'Sin leer'}</a>{f.numero && <div class="sub">{f.numero}</div>}</td>
                <td class="num c-imp">{eur(f.total)}</td>
                <td>{f.gasto_propuesto_id
                  ? <>Gasto del {fecha(f.gasto_fecha)} · {eur(f.gasto_total)} · {f.gasto_concepto || ''}{f.candidatos > 1 && <span class="chip chip-aviso">{f.candidatos} posibles</span>}</>
                  : <div class="imputar">
                      <SelectorObra base={base} valor={c.obra} onChange={(v) => pon(f, 'obra', v)} />
                      <select value={c.categoria} onChange={(e) => pon(f, 'categoria', e.target.value)} aria-label="Categoría" aria-invalid={c.categoria ? undefined : 'true'}>
                        <option value="">Categoría…</option>{Object.entries(teso.CATEGORIAS).map(([k, t]) => <option value={k}>{t}</option>)}
                      </select>
                      {c.obra === teso.GENERAL && <input value={c.motivo} onInput={(e) => pon(f, 'motivo', e.target.value)} placeholder="Motivo" aria-label="Motivo" />}
                    </div>}</td>
                <td class="c-media">{f.gasto_propuesto_id
                  ? <button class="btn btn-sec escribe" disabled={busy} onClick={() => pasar(f, true)}>Enlazar</button>
                  : <button class="btn btn-sec escribe" disabled={busy} onClick={() => pasar(f, false)}>Crear gasto</button>}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <div class="pie">{facs.length} facturas sin gasto · {facs.filter((f) => f.gasto_propuesto_id).length} con gasto propuesto · {eur(facs.reduce((a, f) => a + (Number(f.total) || 0), 0))}</div>
    </div>
  );
}

export function SinObra({ base, recargar }) {
  const lineas = useMemo(() => base.gastos.flatMap((g) => (g.lineas || []).filter((l) => !l.obra_id && l.imputacion !== teso.GENERAL).map((l) => ({ ...l, g })))
    .sort((a, b) => String(b.g.fecha).localeCompare(String(a.g.fecha))), [base]);
  const [marcados, setMarcados] = useState(new Set());
  const [obra, setObra] = useState('');
  const [motivo, setMotivo] = useState('');
  const [aviso, setAviso] = useState('');
  const [busy, setBusy] = useState(false);
  const marcar = (id) => setMarcados((m) => { const n = new Set(m); n.has(id) ? n.delete(id) : n.add(id); return n; });
  const todos = () => setMarcados((m) => (m.size === lineas.length ? new Set() : new Set(lineas.map((l) => l.id))));
  const asignar = async () => {
    if (!esAdmin()) return;   // P1: sin administración, solo lectura
    if (busy || !marcados.size) return;
    setBusy(true); setAviso('');
    try {
      const n = await teso.imputarLineas(supabase, [...marcados], obra, motivo);
      setMarcados(new Set()); setMotivo('');
      setAviso(`${n} línea${n === 1 ? '' : 's'} imputada${n === 1 ? '' : 's'}.`);
      await recargar();
    } catch (e) { setAviso('No se pudo: ' + e.message); }
    setBusy(false);
  };
  return (
    <>
      <div class="filtros">
        <span class="ayuda">Cada línea de gasto va a una obra o a «Estructura / general» con motivo. Las nuevas ya no se pueden guardar sin ello.</span>
      </div>
      {aviso && <div class="aviso" role="status">{aviso}</div>}
      {!lineas.length ? <div class="vacio">No queda ninguna línea sin obra.</div> : (
        <div class="tabla-caja">
          <div class="acciones imputar">
            <SelectorObra base={base} valor={obra} onChange={setObra} etiqueta="Asignar a" />
            {obra === teso.GENERAL && <input value={motivo} onInput={(e) => setMotivo(e.target.value)} placeholder="Motivo (p. ej. oficina, almacén)" aria-label="Motivo" />}
            <button class="btn btn-pri escribe" disabled={busy || !marcados.size || !obra} onClick={asignar}>{busy ? 'Guardando…' : `Asignar ${marcados.size || ''}`}</button>
          </div>
          <table class="tabla">
            <thead><tr>
              <th class="c-check"><input type="checkbox" aria-label="Marcar todas" checked={marcados.size === lineas.length} onChange={todos} /></th>
              <th class="c-fecha">Fecha</th><th>Proveedor / concepto</th><th class="c-media">Categoría</th><th class="num c-imp">Importe</th>
            </tr></thead>
            <tbody>
              {lineas.map((l) => (
                <tr key={l.id} onClick={() => marcar(l.id)}>
                  <td class="c-check" onClick={(e) => e.stopPropagation()}><input type="checkbox" aria-label="Marcar" checked={marcados.has(l.id)} onChange={() => marcar(l.id)} /></td>
                  <td class="c-fecha">{fecha(l.g.fecha)}</td>
                  <td class="trunc"><a href={`#/compras/gastos/${l.g.id}`} onClick={(e) => e.stopPropagation()}>{nombre(base.terceros, l.g.tercero_id) || l.g.concepto || l.g.nota || teso.DOC_TIPOS[l.g.doc_tipo]}</a></td>
                  <td class="c-media">{teso.CATEGORIAS[l.categoria] || l.categoria}</td>
                  <td class="num c-imp">{eur(l.importe)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div class="pie">{lineas.length} líneas sin obra · {eur(lineas.reduce((a, l) => a + (Number(l.importe) || 0), 0))}</div>
        </div>
      )}
    </>
  );
}
