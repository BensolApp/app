// Contabilidad (X6, BEN-SIS-MEM-010): previsión de tesorería a 30/60/90 días y borradores de
// los modelos 303, 111 y 115. Los borradores NO se presentan desde aquí: los revisa y
// presenta la gestoría. Solo BENSOL (cada empresa lleva su propia contabilidad).
import { useEffect, useMemo, useState } from 'preact/hooks';
import { supabase, leer, MARCA } from './datos.js';
import { eur, fecha, hoyIso } from './util.js';
import { Campo, Esqueleto, Dato } from './comun.jsx';
import { TablaPro } from './tablapro.jsx';
import { Lineas } from './grafico.jsx';

const REPETIR = { no: 'Una vez', mensual: 'Cada mes', trimestral: 'Cada trimestre' };
const msg = (e) => (e && e.message) || String(e);
const n = (x) => (x == null || x === '' ? null : Number(x));

export function Contabilidad({ vista }) {
  const v = vista === 'impuestos' ? 'impuestos' : 'prevision';
  return (
    <>
      <header class="cab"><h1>Contabilidad</h1>
        <nav class="pestanas">
          <a href="#/contabilidad/prevision" class={v === 'prevision' ? 'on' : ''}>Previsión de tesorería</a>
          <a href="#/contabilidad/impuestos" class={v === 'impuestos' ? 'on' : ''}>Impuestos (borrador)</a>
        </nav>
      </header>
      {v === 'impuestos' ? <Impuestos /> : <Prevision />}
    </>
  );
}

function Prevision() {
  const [p, setP] = useState(null);
  const [lista, setLista] = useState(null);
  const [sel, setSel] = useState(null);
  const [aviso, setAviso] = useState('');
  const [busy, setBusy] = useState(false);
  const vacia = () => ({ concepto: '', importe: '', signo: '-', fecha: hoyIso(), repetir: 'no', hasta: '' });
  const [f, setF] = useState(vacia);
  const cargar = () => Promise.all([
    leer(supabase.from('v_prevision_tesoreria').select('*').eq('marca', MARCA).order('dias')),
    leer(supabase.from('teso_previsiones').select('*').eq('marca', MARCA).order('fecha')),
  ]).then(([a, b]) => { setP(a); setLista(b); }).catch((e) => { setAviso(msg(e)); setP([]); setLista([]); });
  useEffect(() => { cargar(); }, []);
  const editar = (id) => {
    setSel(id);
    const x = (lista || []).find((r) => r.id === id);
    if (x) setF({ id: x.id, concepto: x.concepto, importe: String(Math.abs(x.importe)), signo: x.importe < 0 ? '-' : '+', fecha: x.fecha, repetir: x.repetir, hasta: x.hasta || '' });
  };
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const guardar = async (e) => {
    e.preventDefault();
    const imp = Number(String(f.importe).replace(',', '.'));
    if (!f.concepto.trim() || !(imp > 0)) { setAviso('Pon concepto e importe mayor que 0.'); return; }
    setBusy(true); setAviso('');
    const fila = { marca: MARCA, concepto: f.concepto.trim(), importe: f.signo === '-' ? -imp : imp, fecha: f.fecha, repetir: f.repetir, hasta: f.repetir === 'no' ? null : f.hasta || null };
    try {
      if (f.id) await leer(supabase.from('teso_previsiones').update(fila).eq('id', f.id));
      else await leer(supabase.from('teso_previsiones').insert(fila));
      setF(vacia()); setSel(null); await cargar();
    } catch (er) { setAviso(msg(er)); }
    setBusy(false);
  };
  const borrar = async () => {
    setBusy(true);
    try { await leer(supabase.from('teso_previsiones').delete().eq('id', f.id)); setF(vacia()); setSel(null); await cargar(); } catch (er) { setAviso(msg(er)); }
    setBusy(false);
  };
  const hoy = p && p[0] ? n(p[0].saldo_hoy) : null;
  return (
    <div class="contab">
      {aviso && <div class="aviso aviso-error">{aviso}</div>}
      {!p ? <Esqueleto n={3} /> : (
        <div class="tarjetas">
          <div class="tarjeta"><span class="etq">Saldo hoy</span><b class="tarjeta-n">{eur(hoy)}</b><span class="sub">Bancos de BENSOL</span></div>
          {p.map((x) => (
            <div class={'tarjeta' + (Number(x.saldo_previsto) < 0 ? ' t-aviso' : '')}><span class="etq">A {x.dias} días</span><b class={'tarjeta-n' + (Number(x.saldo_previsto) < 0 ? ' falta' : '')}>{eur(x.saldo_previsto)}</b>
              <span class="sub">entra {eur(x.entradas)} · sale {eur(x.salidas)}{Number(x.de_ello_vencido) ? ` · de ello vencido ${eur(x.de_ello_vencido)}` : ''}</span></div>
          ))}
        </div>
      )}
      {p && p.length > 0 && <Lineas titulo="Saldo previsto" alto={140} x={['Hoy', ...p.map((x) => `${x.dias} d`)]} series={[{ t: 'Saldo previsto', cls: 'g-cert', v: [hoy, ...p.map((x) => n(x.saldo_previsto))] }]} />}
      <p class="sub">Incluye cobros de facturas emitidas, pagos de facturas recibidas, saldos con terceros y las previsiones manuales de abajo (nóminas, alquiler, impuestos…).</p>
      <div class="contab-prev">
        <TablaPro id="previsiones" filas={lista} sel={sel} onSel={editar} vacio="Sin previsiones manuales."
          cols={[
            { id: 'fecha', t: 'Fecha', f: (x) => fecha(x.fecha), v: (x) => x.fecha, cls: 'c-fecha' },
            { id: 'concepto', t: 'Concepto', f: (x) => <div class="trunc">{x.concepto}</div>, v: (x) => x.concepto },
            { id: 'importe', t: 'Importe', f: (x) => <span class={x.importe < 0 ? 'falta' : 'pos'}>{eur(x.importe)}</span>, v: (x) => n(x.importe), cls: 'num c-imp', suma: true },
            { id: 'repetir', t: 'Repetir', f: (x) => `${REPETIR[x.repetir] || x.repetir}${x.hasta ? ' hasta ' + fecha(x.hasta) : ''}`, v: (x) => x.repetir, cls: 'c-ancha', agrupar: true },
          ]} />
        <form class="detalle" onSubmit={guardar}>
          <h2 class="sin-margen">{f.id ? 'Cambiar previsión' : 'Nueva previsión'}</h2>
          <Campo k="Concepto"><input value={f.concepto} maxLength={120} onInput={set('concepto')} placeholder="Nóminas, alquiler, IVA…" /></Campo>
          <div class="datos">
            <Campo k="Entra o sale"><select value={f.signo} onChange={set('signo')}><option value="-">Sale (pago)</option><option value="+">Entra (cobro)</option></select></Campo>
            <Campo k="Importe (€)"><input inputMode="decimal" value={f.importe} onInput={set('importe')} /></Campo>
            <Campo k="Fecha"><input type="date" value={f.fecha} onInput={set('fecha')} /></Campo>
            <Campo k="Repetir"><select value={f.repetir} onChange={set('repetir')}>{Object.entries(REPETIR).map(([k, t]) => <option value={k}>{t}</option>)}</select></Campo>
            {f.repetir !== 'no' && <Campo k="Hasta"><input type="date" value={f.hasta} onInput={set('hasta')} /></Campo>}
          </div>
          <div class="acciones">
            <button class="btn btn-pri" disabled={busy}>{f.id ? 'Guardar' : 'Añadir'}</button>
            {f.id && <button type="button" class="btn btn-sec" disabled={busy} onClick={borrar}>Borrar</button>}
            {f.id && <button type="button" class="btn btn-sec" onClick={() => { setF(vacia()); setSel(null); }}>Nueva</button>}
          </div>
        </form>
      </div>
    </div>
  );
}

// Casillas de los borradores (orientativo: la gestoría revisa y presenta)
const C303 = [
  ['devengado_21_base', 'Devengado 21 % · base'], ['devengado_21_cuota', 'Devengado 21 % · cuota'],
  ['devengado_10_base', 'Devengado 10 % · base'], ['devengado_10_cuota', 'Devengado 10 % · cuota'],
  ['no_sujeta_o_isp_base', 'Emitidas sin IVA (ISP / no sujeta) · base'],
  ['isp_recibido_base', 'ISP recibido · base'], ['isp_autorepercutido_cuota', 'ISP · cuota autorrepercutida'],
  ['soportado_base', 'Soportado deducible · base'], ['soportado_cuota', 'Soportado deducible · cuota'],
];
const CRET = [['perceptores', 'Perceptores', false], ['base', 'Base de retenciones', true], ['retenciones', 'Retenciones', true]];

function Impuestos() {
  const [d, setD] = useState(null);
  const [per, setPer] = useState('');
  const [aviso, setAviso] = useState('');
  useEffect(() => {
    Promise.all(['v_borrador_303', 'v_borrador_111', 'v_borrador_115'].map((v) => leer(supabase.from(v).select('*').eq('marca', MARCA))))
      .then(([a, b, c]) => {
        setD({ m303: a, m111: b, m115: c });
        const ps = [...new Set([...a, ...b, ...c].map((x) => `${x.ejercicio}-${x.periodo}`))].sort().reverse();
        setPer(ps[0] || '');
      }).catch((e) => { setAviso(msg(e)); setD({ m303: [], m111: [], m115: [] }); });
  }, []);
  const periodos = useMemo(() => (d ? [...new Set([...d.m303, ...d.m111, ...d.m115].map((x) => `${x.ejercicio}-${x.periodo}`))].sort().reverse() : []), [d]);
  const de = (ls) => (ls || []).find((x) => `${x.ejercicio}-${x.periodo}` === per);
  const r303 = d && de(d.m303), r111 = d && de(d.m111), r115 = d && de(d.m115);
  const exportar = () => {
    const ls = [['Modelo', 'Casilla', 'Importe']];
    if (r303) C303.forEach(([k, t]) => ls.push(['303', t, r303[k]])), ls.push(['303', 'Resultado orientativo', r303.resultado_orientativo]);
    [['111', r111], ['115', r115]].forEach(([m, r]) => r && CRET.forEach(([k, t]) => ls.push([m, t, r[k]])));
    const csv = '﻿BORRADOR para la gestoría · no se presenta desde aquí\r\n' + ls.map((l) => l.map((v) => String(v ?? '').replace('.', ',')).join(';')).join('\r\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    a.download = `borrador-impuestos-${MARCA}-${per}.csv`;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };
  return (
    <div class="contab">
      <div class="borrador-cab" role="note"><b>BORRADOR para la gestoría</b> · no se presenta desde aquí · lo revisa y presenta la gestoría</div>
      {aviso && <div class="aviso aviso-error">{aviso}</div>}
      {!d ? <Esqueleto n={6} /> : !periodos.length ? <div class="vacio">Sin datos de facturas para ningún trimestre.</div> : <>
        <div class="filtros">
          <select value={per} onChange={(e) => setPer(e.target.value)} aria-label="Trimestre">{periodos.map((p) => <option value={p}>{p.replace('-', ' · ')}</option>)}</select>
          <button class="btn btn-sec btn-peq" onClick={exportar}>Exportar CSV para la gestoría</button>
        </div>
        <div class="modelos">
          <section class="modelo">
            <h2>Modelo 303 · IVA <span class="chip chip-aviso">BORRADOR</span></h2>
            {!r303 ? <div class="sub">Sin datos.</div> : <table class="mini">{C303.map(([k, t]) => <tr><td>{t}</td><td class="num">{eur(r303[k])}</td></tr>)}
              <tr class="total"><td><b>Resultado orientativo</b></td><td class="num"><b>{eur(r303.resultado_orientativo)}</b></td></tr></table>}
          </section>
          {[['111', 'Retenciones de trabajo y profesionales', r111], ['115', 'Retenciones de alquileres', r115]].map(([m, t, r]) => (
            <section class="modelo">
              <h2>Modelo {m} · {t} <span class="chip chip-aviso">BORRADOR</span></h2>
              {!r ? <div class="sub">Sin retenciones este trimestre.</div> : <div class="datos">{CRET.map(([k, tt, e]) => <Dato k={tt}>{e ? eur(r[k]) : r[k]}</Dato>)}</div>}
            </section>
          ))}
        </div>
      </>}
    </div>
  );
}
