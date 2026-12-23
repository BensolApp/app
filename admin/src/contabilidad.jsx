// Contabilidad (X6, BEN-SIS-MEM-010): borradores de los modelos 303, 111 y 115. La previsión de
// tesorería a 30/60/90 días pasa en R5 a Tesorería y bancos (Prevision se exporta para allí) y los impuestos,
// en R6 a Facturación › Impuestos. Los borradores NO se presentan desde aquí: los revisa y
// presenta la gestoría. Solo BENSOL (cada empresa lleva su propia contabilidad).
import { useEffect, useMemo, useState } from 'preact/hooks';
import { supabase, leer, leerTodo, MARCA, esAdmin } from './datos.js';
import { eur, fecha, hoyIso, nombreObra } from './util.js';
import { Campo, Esqueleto, Dato, Estado, Kpi, TextoConEnlaces } from './comun.jsx';
import { TablaPro } from './tablapro.jsx';
import { Lineas } from './grafico.jsx';

const REPETIR = { no: 'Una vez', mensual: 'Cada mes', trimestral: 'Cada trimestre' };
// Estado de una previsión: color y texto. Confirmada solo si lo están el importe y la fecha.
const estadoPrev = (x) => (x.factura_emitida_id || x.factura_recibida_id ? ['gr', 'Facturada'] : x.importe_confirmado && x.fecha_confirmada ? ['ok', 'Confirmado']
  : ['av', x.importe_confirmado ? 'Estimado · falta la fecha' : x.fecha_confirmada ? 'Estimado · falta el importe' : 'Estimado']);
const msg = (e) => (e && e.message) || String(e);
const n = (x) => (x == null || x === '' ? null : Number(x));

// p: filas de v_prevision_tesoreria (las carga Tesorería, que pinta las cifras arriba); recargarP las vuelve a pedir.
export function Prevision({ p, recargarP }) {
  const [lista, setLista] = useState(null);
  const [sel, setSel] = useState(null);
  const [aviso, setAviso] = useState('');
  const [busy, setBusy] = useState(false);
  const [obras, setObras] = useState([]);
  const [terceros, setTerceros] = useState([]);
  const [dup, setDup] = useState([]);   // previsiones que ya tienen factura: contarían dos veces
  const vacia = () => ({ concepto: '', importe: '', signo: '-', fecha: hoyIso(), repetir: 'no', hasta: '', obra_id: '', cert_numero: '', imp_ok: false, fecha_ok: false, tercero_id: '', doc_url: '' });
  const [f, setF] = useState(vacia);
  const cargar = () => Promise.all([
    leer(supabase.from('teso_previsiones').select('*').eq('marca', MARCA).order('fecha')),
    leer(supabase.from('v_previsiones_duplicadas').select('*').eq('marca', MARCA)),
    lista && recargarP(),   // al abrir, ya las ha pedido Tesorería; después de guardar o borrar, otra vez
  ]).then(([b, dd]) => { setLista(b); setDup(dd); }).catch((e) => { setAviso(msg(e)); setLista([]); });
  useEffect(() => {
    cargar();
    leerTodo(() => supabase.from('teso_terceros').select('id,nombre').eq('marca', MARCA).order('nombre').order('id')).then(setTerceros).catch((e) => setAviso(msg(e)));
    leerTodo(() => supabase.from('obras').select('id,numero,nombre').eq('marca', MARCA).order('numero').order('id')).then(setObras).catch((e) => setAviso(msg(e)));
  }, []);
  const editar = (id) => {
    setSel(id);
    const x = (lista || []).find((r) => r.id === id);
    if (x) setF({ id: x.id, concepto: x.concepto, importe: String(Math.abs(x.importe)), signo: x.importe < 0 ? '-' : '+', fecha: x.fecha, repetir: x.repetir, hasta: x.hasta || '', obra_id: x.obra_id || '', cert_numero: x.cert_numero ? String(x.cert_numero) : '', imp_ok: !!x.importe_confirmado, fecha_ok: !!x.fecha_confirmada, tercero_id: x.tercero_id || '', doc_url: x.doc_url || '', x });
  };
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const guardar = async (e, confirmar) => {
    if (!esAdmin()) return;   // P1: sin administración, solo lectura
    e.preventDefault();
    if (f.doc_url.trim() && !/^https:\/\//.test(f.doc_url.trim())) { setAviso('El enlace al documento tiene que empezar por https://'); return; }
    const imp = Number(String(f.importe).replace(',', '.'));
    if (!f.concepto.trim() || !(imp > 0)) { setAviso('Pon concepto e importe mayor que 0.'); return; }
    const cert = f.signo === '+' && f.repetir === 'no' && f.obra_id && String(f.cert_numero).trim() ? Number(f.cert_numero) : null;
    if (cert != null && !(Number.isInteger(cert) && cert > 0)) { setAviso('El nº de certificación tiene que ser un número entero.'); return; }
    setBusy(true); setAviso('');
    const fila = { marca: MARCA, concepto: f.concepto.trim(), importe: f.signo === '-' ? -imp : imp, fecha: f.fecha, repetir: f.repetir, hasta: f.repetir === 'no' ? null : f.hasta || null, obra_id: f.obra_id || null, cert_numero: cert,
      importe_confirmado: !!confirmar || f.imp_ok, fecha_confirmada: !!confirmar || f.fecha_ok, tercero_id: f.tercero_id || null, doc_url: f.doc_url.trim() || null };
    try {
      if (f.id) await leer(supabase.from('teso_previsiones').update(fila).eq('id', f.id));
      else await leer(supabase.from('teso_previsiones').insert(fila));
      setF(vacia()); setSel(null); await cargar();
    } catch (er) { setAviso(msg(er)); }
    setBusy(false);
  };
  const borrar = async () => {
    if (!esAdmin()) return;   // P1: sin administración, solo lectura
    setBusy(true);
    try { await leer(supabase.from('teso_previsiones').delete().eq('id', f.id)); setF(vacia()); setSel(null); await cargar(); } catch (er) { setAviso(msg(er)); }
    setBusy(false);
  };
  const enlazar = async (x) => {
    if (!esAdmin()) return;
    setBusy(true); setAviso('');
    try { await leer(supabase.from('teso_previsiones').update({ [x.tipo === 'emitida' ? 'factura_emitida_id' : 'factura_recibida_id']: x.factura_id }).eq('id', x.prevision_id)); setF(vacia()); setSel(null); await cargar(); } catch (er) { setAviso(msg(er)); }
    setBusy(false);
  };
  const hoy = p && p[0] ? n(p[0].saldo_hoy) : null;
  const ap = (p && p[0]) || {};
  const aparte = [['sin_fecha_cobrar', 'Por cobrar sin fecha'], ['sin_fecha_pagar', 'Por pagar sin fecha'], ['se_compensa', 'Se compensa, no es dinero']].filter(([k]) => n(ap[k]));
  return (
    <div class="contab">
      {aviso && <div class="aviso aviso-error">{aviso}</div>}
      {!p && <Esqueleto n={3} />}
      {p && p.length > 0 && <Lineas titulo="Saldo previsto" alto={140} x={['Hoy', ...p.map((x) => `${x.dias} d`)]} series={[{ t: 'Firme', cls: 'g-cert', v: [hoy, ...p.map((x) => n(x.saldo_firme))] }, { t: 'Con estimados', cls: 'g-venta', v: [hoy, ...p.map((x) => n(x.saldo_previsto))] }]} />}
      <p class="sub"><b>Firme</b>: cuenta todos los pagos, también los estimados, y solo los cobros con factura, con fecha acordada o confirmados. <b>Con estimados</b> suma además los cobros sin confirmar.</p>
      <p class="sub">Incluye cobros de facturas emitidas, pagos de facturas recibidas, saldos con terceros con fecha y las previsiones manuales de abajo (nóminas, alquiler, impuestos…). Las rectificativas de facturas ya cobradas se descuentan del próximo cobro de su obra.</p>
      {aparte.length > 0 && <div class="fuera-prevision"><p class="sub">No están en el saldo previsto:</p><div class="tarjetas">{aparte.map(([k, t]) => <Kpi key={k} e={t} v={eur(ap[k])} />)}</div></div>}
      {dup.length > 0 && <div class="aviso aviso-error" role="alert">{dup.map((x) => <div key={x.prevision_id + x.factura_id}>
        {x.segura ? 'Ya está facturada' : 'Puede estar ya facturada'}: «{x.concepto}» ({eur(x.importe)}) y la factura {x.factura} del {fecha(x.factura_fecha)}. {x.segura ? 'Enlázala para no contarla dos veces.' : 'Si es la misma, enlázala para no contarla dos veces.'}{' '}
        <button type="button" class="btn btn-sec btn-peq escribe" disabled={busy} onClick={() => enlazar(x)}>Es esta factura</button>{' '}
        <button type="button" class="btn btn-sec btn-peq" onClick={() => editar(x.prevision_id)}>Ver previsión</button></div>)}</div>}
      <div class="contab-prev">
        <TablaPro id="previsiones" filas={lista} sel={sel} onSel={editar} vacio="Sin previsiones manuales."
          cols={[
            { id: 'fecha', t: 'Fecha', f: (x) => fecha(x.fecha), v: (x) => x.fecha, cls: 'c-fecha' },
            { id: 'concepto', t: 'Concepto', f: (x) => <div class="trunc">{x.concepto}</div>, v: (x) => x.concepto },
            { id: 'estado', t: 'Estado', f: (x) => { const [tono, txt] = estadoPrev(x); return <Estado tono={tono}>{txt}</Estado>; }, v: (x) => estadoPrev(x)[1], agrupar: true },
            { id: 'importe', t: 'Importe', f: (x) => <span class={x.importe < 0 ? 'falta' : 'pos'}>{eur(x.importe)}</span>, v: (x) => n(x.importe), cls: 'num c-imp', suma: true },
            { id: 'repetir', t: 'Repetir', f: (x) => `${REPETIR[x.repetir || 'no'] || x.repetir}${x.hasta ? ' hasta ' + fecha(x.hasta) : ''}`, v: (x) => x.repetir, cls: 'c-ancha', agrupar: true },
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
            <Campo k="Obra (opcional)"><select value={f.obra_id} onChange={set('obra_id')}><option value="">Sin obra</option>{obras.map((o) => <option value={o.id}>{nombreObra(o)}</option>)}</select></Campo>
            {f.signo === '+' && f.repetir === 'no' && f.obra_id && <Campo k="Certificación nº"><input inputMode="numeric" value={f.cert_numero} onInput={set('cert_numero')} placeholder="Avisa al facturarla" /></Campo>}
          </div>
          <div class="datos">
            <Campo k="Cliente o proveedor (opcional)"><select value={f.tercero_id} onChange={set('tercero_id')}><option value="">Sin indicar</option>{terceros.map((x) => <option value={x.id}>{x.nombre}</option>)}</select></Campo>
            <Campo k="Documento firmado (enlace, opcional)"><input type="url" value={f.doc_url} onInput={set('doc_url')} placeholder="https://drive.google.com/…" /></Campo>
          </div>
          <label class="check"><input type="checkbox" checked={f.imp_ok} onChange={(e) => setF({ ...f, imp_ok: e.target.checked })} /> Importe cerrado</label>{' '}
          <label class="check"><input type="checkbox" checked={f.fecha_ok} onChange={(e) => setF({ ...f, fecha_ok: e.target.checked })} /> Fecha cerrada</label>
          {f.x && (f.x.factura_emitida_id || f.x.factura_recibida_id) && <p class="sub">Enlazada a su factura: ya no cuenta como previsión. <button type="button" class="btn btn-sec btn-peq escribe" disabled={busy} onClick={async () => { setBusy(true); try { await leer(supabase.from('teso_previsiones').update({ factura_emitida_id: null, factura_recibida_id: null }).eq('id', f.id)); setF(vacia()); setSel(null); await cargar(); } catch (er) { setAviso(msg(er)); } setBusy(false); }}>Quitar el enlace</button></p>}
          <div class="acciones">
            <button class="btn btn-pri escribe" disabled={busy}>{f.id ? 'Guardar' : 'Añadir'}</button>
            {!(f.imp_ok && f.fecha_ok) && <button type="button" class="btn btn-sec escribe" disabled={busy} title="Importe y fecha cerrados o firmados" onClick={(e) => guardar(e, true)}>Confirmar</button>}
            {f.id && <button type="button" class="btn btn-sec escribe" disabled={busy} onClick={borrar}>Borrar</button>}
            {f.id && <button type="button" class="btn btn-sec escribe" onClick={() => { setF(vacia()); setSel(null); }}>Nueva</button>}
          </div>
          {f.id && <Historial id={f.id} v={lista} />}
        </form>
      </div>
      {esAdmin() && <SaldosTerceros recargarP={recargarP} terceros={terceros} />}
      {esAdmin() && <SaldoSocio />}
    </div>
  );
}

// Cambios de una previsión (auditoría): quién, cuándo y valor anterior.
const CAMPOS = { importe: 'Importe', fecha: 'Fecha', concepto: 'Concepto', importe_confirmado: 'Importe cerrado', fecha_confirmada: 'Fecha cerrada', doc_url: 'Documento', cert_numero: 'Certificación nº' };
const valor = (k, v) => (v == null ? '—' : k === 'importe' ? eur(v) : k === 'fecha' ? fecha(v) : v === true ? 'sí' : v === false ? 'no' : String(v));
function Historial({ id, v }) {
  const [h, setH] = useState(null);
  useEffect(() => {
    let vivo = true; setH(null);
    Promise.all([
      leer(supabase.from('auditoria').select('id,accion,cambios,usuario,en').eq('tabla', 'teso_previsiones').eq('registro_id', id).order('en', { ascending: false }).limit(20)),
      leerTodo(() => supabase.from('empleados').select('id,user_id,nombre').order('id')),
    ]).then(([a, g]) => vivo && setH(a.map((x) => ({ ...x, quien: (g.find((e) => e.user_id && e.user_id === x.usuario) || {}).nombre || 'Sistema' })))).catch(() => vivo && setH([]));
    return () => { vivo = false; };
  }, [id, v]);
  const lineas = (h || []).map((x) => ({ ...x, c: Object.entries(x.cambios || {}).filter(([k]) => CAMPOS[k]) })).filter((x) => x.accion === 'I' || x.c.length);
  if (!lineas.length) return null;
  return (
    <details class="historial-prev"><summary>Cambios ({lineas.length})</summary>
      {lineas.map((x) => <div class="sub" key={x.id}>{fecha(String(x.en).slice(0, 10))} · {x.quien}: {x.accion === 'I' ? 'la creó' : x.c.map(([k, y]) => `${CAMPOS[k]} ${Array.isArray(y) ? `${valor(k, y[0])} → ${valor(k, y[1])}` : ''}`).join(' · ')}</div>)}
    </details>
  );
}

// Saldos abiertos con terceros (v_saldos_terceros): se añaden, se cambian y se cierran a mano. Los que se compensan (con el motivo que se escriba) no cuentan en la previsión.
function SaldosTerceros({ recargarP, terceros }) {
  const [filas, setFilas] = useState(null);
  const [f, setF] = useState(null);
  const [aviso, setAviso] = useState('');
  const [busy, setBusy] = useState(false);
  const cargar = () => leerTodo(() => supabase.from('v_saldos_terceros').select('*').eq('marca', MARCA).in('situacion', ['abierto', 'vencido']).order('fecha').order('id'))
    .then(setFilas).catch((e) => setAviso('No se pudieron cargar los saldos con terceros: ' + msg(e)));
  useEffect(() => { cargar(); }, []);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const abrir = (x) => { setAviso(''); setF(x ? { id: x.id, tercero_id: x.tercero_id, concepto: x.concepto, sentido: x.sentido, importe: String(x.importe), vencimiento: x.vencimiento || '', compensa: !!x.se_compensa, motivo: x.motivo_compensa || '', nota: x.nota || '' }
    : { tercero_id: '', concepto: '', sentido: 'cobrar', importe: '', vencimiento: '', compensa: false, motivo: '', nota: '' }); };
  const escribir = async (q) => { setBusy(true); setAviso(''); try { await leer(q); setF(null); await cargar(); await recargarP(); } catch (e) { setAviso(msg(e)); } setBusy(false); };
  const guardar = (e) => {
    e.preventDefault();
    if (!esAdmin()) return;
    const imp = Number(String(f.importe).replace(',', '.'));
    if (!f.tercero_id || !f.concepto.trim() || !(imp > 0)) { setAviso('Pon la persona o empresa, el concepto y un importe mayor que 0.'); return; }
    if (f.compensa && !f.motivo.trim()) { setAviso('Escribe con qué se compensa.'); return; }
    const fila = { tercero_id: f.tercero_id, concepto: f.concepto.trim(), sentido: f.sentido, importe: imp, vencimiento: f.vencimiento || null, se_compensa: f.compensa, motivo_compensa: f.compensa ? f.motivo.trim() : null, nota: f.nota.trim() || null };
    escribir(f.id ? supabase.from('teso_saldos_terceros').update(fila).eq('id', f.id) : supabase.from('teso_saldos_terceros').insert({ ...fila, marca: MARCA, clase: 'acuerdo', cuenta_pgc: f.sentido === 'cobrar' ? '440' : '410', fecha: hoyIso() }));
  };
  const cerrar = (estado) => esAdmin() && escribir(supabase.from('teso_saldos_terceros').update({ estado }).eq('id', f.id));
  const motivos = [...new Set(['Se compensa con trabajo', 'Se compensa con material', ...(filas || []).map((x) => x.motivo_compensa).filter(Boolean)])];
  return (
    <section class="saldos-terceros">
      <h2>Saldos con terceros</h2>
      {aviso && <div class="aviso aviso-error" role="alert">{aviso}</div>}
      {!filas ? !aviso && <Esqueleto n={2} /> : !filas.length ? <div class="sub">Sin saldos abiertos.</div> : <table class="mini reparto"><tbody>
        {filas.map((x) => <tr key={x.id}>
          <td>{x.tercero}<div class="sub">{x.concepto} · {x.se_compensa ? x.motivo_compensa || 'se compensa' : x.vencimiento ? `vence ${fecha(x.vencimiento)}` : 'sin fecha'}</div>
            <button type="button" class="btn btn-sec btn-peq escribe" disabled={busy} onClick={() => abrir(x)}>Cambiar</button></td>
          <td class="num">{x.sentido === 'cobrar' ? 'Nos deben' : 'Debemos'}<br />{eur(x.pendiente)}</td>
        </tr>)}
      </tbody></table>}
      {!f ? <div class="acciones"><button type="button" class="btn btn-sec escribe" onClick={() => abrir(null)}>Añadir saldo</button></div> : (
        <form class="detalle" onSubmit={guardar}>
          <h3>{f.id ? 'Cambiar saldo' : 'Nuevo saldo'}</h3>
          <div class="datos">
            <Campo k="Persona o empresa"><select value={f.tercero_id} onChange={set('tercero_id')}><option value="">Elige…</option>{terceros.map((x) => <option value={x.id}>{x.nombre}</option>)}</select></Campo>
            <Campo k="Quién debe"><select value={f.sentido} onChange={set('sentido')}><option value="cobrar">Nos deben</option><option value="pagar">Debemos</option></select></Campo>
            <Campo k="Importe (€)"><input inputMode="decimal" value={f.importe} onInput={set('importe')} /></Campo>
            <Campo k="Fecha prevista"><input type="date" value={f.vencimiento} onInput={set('vencimiento')} /></Campo>
          </div>
          <Campo k="Concepto"><input value={f.concepto} maxLength={160} onInput={set('concepto')} /></Campo>
          <Campo k="Nota"><input value={f.nota} onInput={set('nota')} /></Campo>
          <label class="check"><input type="checkbox" checked={f.compensa} onChange={(e) => setF({ ...f, compensa: e.target.checked, motivo: e.target.checked ? f.motivo || motivos[0] : f.motivo })} /> No es dinero: se compensa</label>
          {f.compensa && <Campo k="Con qué se compensa (elige o escribe)"><input list="motivos-compensa" value={f.motivo} maxLength={80} onInput={set('motivo')} /><datalist id="motivos-compensa">{motivos.map((m) => <option value={m} />)}</datalist></Campo>}
          <div class="acciones">
            <button class="btn btn-pri escribe" disabled={busy}>{f.id ? 'Guardar' : 'Añadir'}</button>
            {f.id && <button type="button" class="btn btn-sec escribe" disabled={busy} onClick={() => cerrar('saldado')}>Marcar como saldado</button>}
            {f.id && <button type="button" class="btn btn-sec escribe" disabled={busy} onClick={() => cerrar('anulado')}>Anular</button>}
            <button type="button" class="btn btn-sec" onClick={() => setF(null)}>Cancelar</button>
          </div>
        </form>
      )}
    </section>
  );
}

// Cuenta con el socio (v_saldo_socio_pendiente, solo Administración y solo lectura): lo documentado y, si hay, lo que
// espera justificante. En positivo, la empresa debe al socio; en negativo, al revés (como saldoSocio de tesoreria.js).
function SaldoSocio() {
  const [d, setD] = useState(null);
  const [aviso, setAviso] = useState('');
  useEffect(() => {
    Promise.all([
      leer(supabase.from('v_saldo_socio_pendiente').select('*').eq('marca', MARCA).maybeSingle()),
      leerTodo(() => supabase.from('socio_pendiente_justificar').select('id,concepto,importe,nota').eq('marca', MARCA).eq('estado', 'pendiente').order('fecha').order('id')),
    ]).then(([s, lineas]) => setD({ s, lineas })).catch((e) => setAviso('No se pudo cargar la cuenta con el socio: ' + msg(e)));
  }, []);
  const quien = (x) => (n(x) > 0 ? 'la empresa debe al socio' : n(x) < 0 ? 'el socio debe a la empresa' : 'sin deuda');
  const s = d && d.s;
  return (
    <section class="saldo-socio">
      <h2>Cuenta con el socio</h2>
      {aviso ? <div class="aviso aviso-error" role="alert">{aviso}</div> : !d ? <Esqueleto n={2} /> : !s ? <div class="sub">Sin movimientos con el socio.</div> : <>
        <div class="tarjetas">
          <Kpi e="Saldo documentado" v={eur(s.saldo_documentado)} nota={quien(s.saldo_documentado)} />
          {n(s.pendiente_justificar) ? <>
            <Kpi e="Pendiente de justificante" v={eur(s.pendiente_justificar)} nota="falta el documento" />
            <Kpi e="Con lo pendiente" v={eur(s.saldo_con_pendiente)} nota={quien(s.saldo_con_pendiente)} />
          </> : null}
        </div>
        {n(s.pendiente_justificar) ? <table class="mini reparto"><tbody>
          {d.lineas.map((x) => <tr key={x.id}><td>{x.concepto}{x.nota && <div class="sub"><TextoConEnlaces texto={x.nota} /></div>}</td><td class="num">{eur(x.importe)}</td></tr>)}
        </tbody></table> : null}
      </>}
    </section>
  );
}

// Casillas de los borradores (orientativo: la gestoría revisa y presenta)
const C303 = [
  ['devengado_21_base', 'Devengado 21 % · base'], ['devengado_21_cuota', 'Devengado 21 % · cuota'],
  ['devengado_10_base', 'Devengado 10 % · base'], ['devengado_10_cuota', 'Devengado 10 % · cuota'],
  ['no_sujeta_o_isp_base', 'Emitidas sin IVA (ISP / no sujeta) · base'],
  ['isp_recibido_base', 'ISP recibido · base'], ['isp_autorepercutido_cuota', 'ISP · cuota autorrepercutida'],
  ['soportado_base', 'Soportado deducible · base'], ['soportado_cuota', 'Soportado deducible · cuota'],
  ['soportado_no_deducible_cuota', 'IVA soportado no deducible (no se declara) · cuota'],
];
const CRET = [['perceptores', 'Perceptores', false], ['base', 'Base de retenciones', true], ['retenciones', 'Retenciones', true]];

export function Impuestos() {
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
          <button class="btn btn-sec btn-peq exporta" onClick={exportar}>Exportar CSV para la gestoría</button>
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
