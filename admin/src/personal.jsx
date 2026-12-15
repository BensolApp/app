// Personal (MEM-001, etapa147): estado de cada trabajador (documentos, EPIs, aviso GPS), subir PDF
// a uno o a varios, entregar EPIs con su «Registro de entrega de EPI» firmado en la app, y el
// recordatorio del aviso GPS. Todo lo que firma o sube pasa por la función firmas-laborales
// (doc_subir / geo_recordar), que comprueba la sesión y el rol de Administración.
import { useEffect, useMemo, useState } from 'preact/hooks';
import { supabase } from './datos.js';
import { fecha } from './util.js';
import { Campo, Esqueleto, Dividido } from './comun.jsx';

const TIPOS = { contrato: 'Contrato', nomina: 'Nómina', finiquito: 'Finiquito', otro: 'Otro documento' };
const hoy = () => new Date().toISOString().slice(0, 10);
const masMeses = (f, m) => { if (!m) return ''; const d = new Date(f + 'T12:00'); d.setMonth(d.getMonth() + Number(m)); return d.toISOString().slice(0, 10); };
const ok = ({ data, error }) => { if (error) throw error; return data; };
const funcion = async (accion, body) => {
  const { data, error } = await supabase.functions.invoke('firmas-laborales', { body: { accion, ...body } });
  if (error) { let m = error.message; try { m = (await error.context.json()).error || m; } catch (e) { /* nada */ } throw new Error(m); }
  if (data && data.error) throw new Error(data.error);
  return data;
};
const aBase64 = (blobOArchivo) => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(',')[1]); r.onerror = rej; r.readAsDataURL(blobOArchivo); });

let jspdf = null;
export const cargarJsPDF = () => jspdf || (jspdf = new Promise((res, rej) => {
  if (window.jspdf) return res(window.jspdf.jsPDF);
  const s = document.createElement('script'); s.src = '/vendor/jspdf.umd.min.js';
  s.onload = () => res(window.jspdf.jsPDF); s.onerror = () => { jspdf = null; rej(new Error('No se pudo cargar el generador de PDF')); };
  document.head.appendChild(s);
}));

// «Registro de entrega de EPI» (RD 773/1997, art. 7): lo firma el trabajador en la app (acuse).
export async function pdfRegistroEpi(trabajador, fechaEntrega, lineas) {
  const JsPDF = await cargarJsPDF();
  const doc = new JsPDF({ unit: 'mm', format: 'a4' });
  doc.setFillColor(250, 191, 16); doc.rect(15, 12, 180, 1.2, 'F');
  doc.setFont('helvetica', 'bold'); doc.setFontSize(9); doc.text('BENSOL INGENIERIA SL', 15, 20);
  doc.setFontSize(14); doc.text('REGISTRO DE ENTREGA DE EPI', 15, 30);
  doc.setFont('helvetica', 'normal'); doc.setFontSize(9);
  doc.text(`Trabajador: ${trabajador}`, 15, 38); doc.text(`Fecha de entrega: ${fecha(fechaEntrega)}`, 15, 43);
  let y = 53;
  doc.setFont('helvetica', 'bold'); ['Equipo', 'Norma', 'Talla', 'Cant.', 'Reponer'].forEach((t, i) => doc.text(t, [15, 85, 125, 145, 165][i], y));
  doc.setLineWidth(0.3); doc.line(15, y + 1.5, 195, y + 1.5); doc.setFont('helvetica', 'normal');
  lineas.forEach((l) => { y += 7; [l.nombre, l.norma || '', l.talla || '—', String(l.cantidad), l.reponer_en ? fecha(l.reponer_en) : '—'].forEach((t, i) => doc.text(t, [15, 85, 125, 145, 165][i], y)); });
  y += 14;
  const texto = 'El trabajador declara haber recibido los equipos de protección individual indicados, en buen estado, y la información sobre su uso, conservación y reposición. Se compromete a utilizarlos y cuidarlos según las instrucciones y a avisar de cualquier defecto o pérdida (RD 773/1997, arts. 7 y 10; Ley 31/1995, art. 29). La firma se hace en la app de control de obra y queda registrada con fecha, hora, IP y dispositivo.';
  doc.text(doc.splitTextToSize(texto, 180), 15, y);
  return doc.output('blob');
}

// foco: id del trabajador que se abre (paleta, «@»).
export function Personal({ foco }) {
  const [d, setD] = useState(null);
  const [aviso, setAviso] = useState('');
  const [marcados, setMarcados] = useState(new Set());
  const [sel, setSel] = useState(null);
  const [panel, setPanel] = useState('');            // 'subir' | 'epi'
  const [busy, setBusy] = useState(false);
  const [gps, setGps] = useState(null);              // { faltan: [...] }
  const [confirmarGps, setConfirmarGps] = useState(false);

  const cargar = async () => {
    try {
      const [gente, docs, epis, cat, reponer] = await Promise.all([
        supabase.from('empleados').select('id,nombre,rol,activo,fecha_baja').in('rol', ['operario', 'jefe']).neq('activo', false).order('nombre').then(ok),
        supabase.from('documentos_laborales').select('id,empleado_id,tipo,titulo,firmado_en,visto_en').then(ok),
        supabase.from('epi_entregas').select('id,empleado_id,epi_id,talla,cantidad,entregado_en,reponer_en,devuelto_en,documento_id').then(ok),
        supabase.from('epi_catalogo').select('*').eq('activo', true).order('orden').then(ok),
        supabase.from('v_epi_reponer').select('*').order('reponer_en').then(ok),
      ]);
      setD({ gente: gente.filter((e) => !e.fecha_baja), docs, epis, cat, reponer });
      setSel((s) => s || (gente.some((e) => e.id === foco) ? foco : (gente[0] || {}).id) || null);
    } catch (e) { setAviso('No se pudo cargar: ' + e.message); setD({ gente: [], docs: [], epis: [], cat: [], reponer: [] }); }
    try { setGps(await funcion('geo_recordar', {})); } catch (e) { setGps({ error: e.message }); }
  };
  useEffect(() => { cargar(); }, []);

  const filas = useMemo(() => (d ? d.gente.map((e) => {
    const docs = d.docs.filter((x) => x.empleado_id === e.id);
    const epis = d.epis.filter((x) => x.empleado_id === e.id && !x.devuelto_en);
    return {
      ...e, pend: docs.filter((x) => !x.firmado_en).length, firm: docs.filter((x) => x.firmado_en).length,
      epis: epis.length, caducados: epis.filter((x) => x.reponer_en && x.reponer_en < hoy()).length,
      gps: gps && gps.faltan ? !gps.faltan.some((f) => f.id === e.id) : null,
    };
  }) : []), [d, gps]);
  const destinatarios = marcados.size ? [...marcados] : sel ? [sel] : [];
  const nombre = (id) => (d.gente.find((e) => e.id === id) || {}).nombre || '';
  const marcar = (id) => setMarcados((m) => { const n = new Set(m); n.has(id) ? n.delete(id) : n.add(id); return n; });

  const enviarGps = async () => {
    if (!confirmarGps) { setConfirmarGps(true); return; }
    setConfirmarGps(false); setBusy(true);
    try { const r = await funcion('geo_recordar', { enviar: true }); setAviso(`Aviso GPS enviado a ${r.enviados}.${r.sin_correo.length ? ' Sin correo: ' + r.sin_correo.join(', ') + '.' : ''}${r.errores.length ? ' Fallaron: ' + r.errores.join(', ') + '.' : ''}`); }
    catch (e) { setAviso('No se pudo enviar: ' + e.message); }
    setBusy(false);
  };

  if (!d) return <Esqueleto n={10} />;
  const faltanGps = gps && gps.faltan ? gps.faltan.length : null;
  return (
    <div class="personal">
      <div class="cab"><h1>Personal</h1><span class="sub">Documentos laborales, EPIs y aviso GPS · solo Administración</span></div>
      {aviso && <div class="aviso sin-red" role="status">{aviso}</div>}
      {d.reponer.length > 0 && (
        <div class="aviso aviso-error" role="alert">
          <b>EPIs que tocan reponer: {d.reponer.length}</b> · {d.reponer.slice(0, 6).map((r) => `${r.empleado}: ${r.epi} (${r.estado === 'caducado' ? 'caducado' : 'antes del ' + fecha(r.reponer_en)})`).join(' · ')}{d.reponer.length > 6 ? '…' : ''}
        </div>
      )}
      <div class="acciones">
        <button class="btn btn-pri" disabled={!destinatarios.length} onClick={() => setPanel('subir')}>Subir PDF {destinatarios.length > 1 ? `a ${destinatarios.length}` : ''}</button>
        <button class="btn btn-sec" disabled={!sel} onClick={() => setPanel('epi')}>Entregar EPI</button>
        {!confirmarGps && <button class="btn btn-sec" disabled={busy || !faltanGps} onClick={enviarGps}>
          {`Enviar aviso GPS a todos los que no lo han firmado${faltanGps != null ? ` (${faltanGps})` : ''}`}
        </button>}
        {gps && gps.error && <span class="sub">Aviso GPS: {gps.error}</span>}
      </div>
      {confirmarGps && (
        <div class="aviso aviso-error confirmar-gps" role="alertdialog" aria-label="Confirmar el aviso GPS">
          <b>¿Enviar el aviso GPS por correo a {faltanGps} {faltanGps === 1 ? 'trabajador' : 'trabajadores'}?</b>
          <div>{gps.faltan.map((f) => f.nombre + (f.correo ? '' : ' (sin correo)')).join(' · ')}</div>
          <div class="acciones"><button class="btn btn-pri" disabled={busy} onClick={enviarGps}>Sí, enviar a {faltanGps}</button><button class="btn btn-sec" onClick={() => setConfirmarGps(false)}>Cancelar</button></div>
        </div>
      )}
      <Dividido>
        <div class="tabla-caja">
          <table class="tabla">
            <thead><tr><th class="c-check"><input type="checkbox" aria-label="Marcar todos" checked={marcados.size === filas.length && filas.length > 0} onChange={() => setMarcados((m) => (m.size === filas.length ? new Set() : new Set(filas.map((f) => f.id))))} /></th>
              <th>Trabajador</th><th class="c-corta">Por firmar</th><th class="c-corta">Firmados</th><th class="c-corta">EPIs</th><th class="c-corta">Caducados</th><th class="c-corta">Aviso GPS</th></tr></thead>
            <tbody>
              {filas.map((f) => (
                <tr key={f.id} class={f.id === sel ? 'sel' : ''} onClick={() => setSel(f.id)}>
                  <td class="c-check" onClick={(e) => e.stopPropagation()}><input type="checkbox" aria-label={'Marcar a ' + f.nombre} checked={marcados.has(f.id)} onChange={() => marcar(f.id)} /></td>
                  <td>{f.nombre}<div class="sub">{f.rol === 'jefe' ? 'Encargado' : 'Operario'}</div></td>
                  <td class="c-corta">{f.pend ? <span class="chip chip-aviso">{f.pend}</span> : '0'}</td>
                  <td class="c-corta">{f.firm}</td>
                  <td class="c-corta">{f.epis}</td>
                  <td class="c-corta">{f.caducados ? <span class="chip falta">{f.caducados}</span> : '0'}</td>
                  <td class="c-corta">{f.gps == null ? '—' : f.gps ? 'Sí' : <span class="falta">No</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div class="detalle">
          {panel === 'subir' ? <SubirPdf para={destinatarios} nombre={nombre} cerrar={(m) => { setPanel(''); if (m) { setAviso(m); setMarcados(new Set()); cargar(); } }} />
            : panel === 'epi' && sel ? <EntregarEpi emp={sel} nombre={nombre(sel)} cat={d.cat} cerrar={(m) => { setPanel(''); if (m) { setAviso(m); cargar(); } }} />
              : sel ? <FichaPersonal emp={sel} nombre={nombre(sel)} d={d} /> : <div class="vacio">Elige un trabajador.</div>}
        </div>
      </Dividido>
    </div>
  );
}

function FichaPersonal({ emp, nombre, d }) {
  const docs = d.docs.filter((x) => x.empleado_id === emp);
  const epis = d.epis.filter((x) => x.empleado_id === emp);
  const cat = (id) => d.cat.find((c) => c.id === id) || {};
  return (
    <div class="ficha">
      <h2>{nombre}</h2>
      <span class="etq">Documentos</span>
      <table class="mini"><tbody>{docs.length ? docs.map((x) => <tr><td>{x.titulo}</td><td class="num">{x.firmado_en ? 'Firmado' : x.visto_en ? 'Visto' : 'Enviado'}</td></tr>) : <tr><td class="sub">Sin documentos.</td></tr>}</tbody></table>
      <span class="etq" style="margin-top:16px">EPIs entregados</span>
      <table class="mini"><tbody>{epis.length ? epis.map((x) => <tr><td>{cat(x.epi_id).nombre}{x.talla ? ' · ' + x.talla : ''} × {x.cantidad}<div class="sub">{fecha(x.entregado_en)}{x.devuelto_en ? ' · devuelto' : ''}{x.documento_id ? '' : ' · sin registro'}</div></td>
        <td class={'num' + (x.reponer_en && x.reponer_en < hoy() && !x.devuelto_en ? ' falta' : '')}>{x.reponer_en ? 'Reponer ' + fecha(x.reponer_en) : '—'}</td></tr>) : <tr><td class="sub">Sin EPIs entregados.</td></tr>}</tbody></table>
    </div>
  );
}

function SubirPdf({ para, nombre, cerrar }) {
  const [tipo, setTipo] = useState('nomina');
  const [titulo, setTitulo] = useState('');
  const [periodo, setPeriodo] = useState('');
  const [archivo, setArchivo] = useState(null);
  const [correo, setCorreo] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [hechos, setHechos] = useState([]);           // ya enviados: un reintento no los repite
  const subir = async () => {
    if (!archivo || !titulo.trim()) { setError('Falta el PDF o el título.'); return; }
    if (archivo.type !== 'application/pdf') { setError('El archivo tiene que ser un PDF.'); return; }
    setBusy(true); setError('');
    const b64 = await aBase64(archivo); const mal = []; const ok2 = [...hechos];
    for (const id of para.filter((x) => !hechos.includes(x))) {
      try { await funcion('doc_subir', { empleado_id: id, tipo, titulo: titulo.trim(), periodo: periodo.trim() || null, pdf_base64: b64, avisar_correo: correo }); ok2.push(id); }
      catch (e) { mal.push(nombre(id) + ': ' + e.message); }
    }
    setHechos(ok2); setBusy(false);
    if (mal.length) setError(`Enviado a ${ok2.length}. No se pudo a ${mal.join(' · ')}. «Reintentar» solo vuelve a enviar a estos.`);
    else cerrar(`Documento enviado a ${para.length === 1 ? nombre(para[0]) : para.length + ' trabajadores'}. Lo verán en «Mis documentos» para firmar el acuse.`);
  };
  return (
    <div class="ficha">
      <h2>Subir PDF a {para.length === 1 ? nombre(para[0]) : para.length + ' trabajadores'}</h2>
      <Campo k="Tipo"><select value={tipo} onChange={(e) => setTipo(e.target.value)}>{Object.entries(TIPOS).map(([k, v]) => <option value={k}>{v}</option>)}</select></Campo>
      <Campo k="Título"><input value={titulo} onInput={(e) => setTitulo(e.target.value)} placeholder="Nómina de noviembre" /></Campo>
      <Campo k="Periodo (opcional)"><input value={periodo} onInput={(e) => setPeriodo(e.target.value)} placeholder="2026-11" /></Campo>
      <Campo k="PDF"><input type="file" accept="application/pdf" onChange={(e) => setArchivo(e.target.files[0] || null)} /></Campo>
      <label class="check"><input type="checkbox" checked={correo} onChange={(e) => setCorreo(e.target.checked)} /> Avisar por correo (sin adjunto)</label>
      {error && <div class="aviso aviso-error">{error}</div>}
      <div class="acciones"><button class="btn btn-pri" disabled={busy} onClick={subir}>{busy ? 'Enviando…' : hechos.length ? `Reintentar (${para.length - hechos.length})` : 'Enviar'}</button><button class="btn btn-sec" onClick={() => cerrar('')}>Cancelar</button></div>
    </div>
  );
}

function EntregarEpi({ emp, nombre, cat, cerrar }) {
  const [dia, setDia] = useState(hoy());
  const [lineas, setLineas] = useState([{ epi_id: (cat[0] || {}).id || '', talla: '', cantidad: 1, reponer_en: '' }]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const c = (id) => cat.find((x) => x.id === id) || {};
  const pon = (i, k, v) => setLineas(lineas.map((l, j) => (j === i ? { ...l, [k]: v } : l)));
  // Clave de la entrega: la misma en cada reintento, así la RPC no duplica nada (etapa148).
  const [lote] = useState(() => crypto.randomUUID());
  const guardar = async () => {
    const ls = lineas.filter((l) => l.epi_id);
    if (!ls.length) { setError('Añade al menos un equipo.'); return; }
    setBusy(true); setError('');
    try {
      const pedir = (documento) => supabase.rpc('epi_registrar_entrega', {
        p_lote: lote, p_empleado: emp, p_fecha: dia, p_documento: documento || null,
        p_lineas: ls.map((l) => ({ epi_id: l.epi_id, talla: l.talla, cantidad: Number(l.cantidad) || 1, reponer_en: l.reponer_en || masMeses(dia, c(l.epi_id).vida_meses) || null })),
      }).then(ok);
      const hechas = await pedir();
      if (!hechas.every((h) => h.documento_id)) {
        // ¿Ya se subió el registro en un intento anterior? Se busca por la marca del lote en el título.
        const marca = lote.slice(0, 8);
        const ya = await supabase.from('documentos_laborales').select('id').eq('empleado_id', emp).eq('tipo', 'epi').like('titulo', '%' + marca).limit(1).then(ok);
        let docId = ya[0] && ya[0].id;
        if (!docId) {
          const pdf = await pdfRegistroEpi(nombre, dia, hechas.map((h) => ({ ...h, nombre: c(h.epi_id).nombre, norma: c(h.epi_id).norma })));
          docId = (await funcion('doc_subir', { empleado_id: emp, tipo: 'epi', titulo: `Registro de entrega de EPI · ${fecha(dia)} · ${marca}`, periodo: dia.slice(0, 7), pdf_base64: await aBase64(pdf), avisar_correo: true })).id;
        }
        await pedir(docId);
      }
      cerrar(`EPIs entregados a ${nombre}. El registro está en sus documentos para firmar.`);
    } catch (e) { setError('No se pudo terminar: ' + e.message + '. Pulsa otra vez: no se duplica.'); setBusy(false); }
  };
  return (
    <div class="ficha">
      <h2>Entregar EPI a {nombre}</h2>
      <Campo k="Fecha de entrega"><input type="date" value={dia} onInput={(e) => setDia(e.target.value)} /></Campo>
      {lineas.map((l, i) => (
        <div class="epi-linea">
          <Campo k="Equipo"><select value={l.epi_id} onChange={(e) => pon(i, 'epi_id', e.target.value)}>{cat.map((x) => <option value={x.id}>{x.nombre}</option>)}</select></Campo>
          <div class="datos">
            <Campo k="Talla"><input value={l.talla} disabled={!c(l.epi_id).con_talla} onInput={(e) => pon(i, 'talla', e.target.value)} /></Campo>
            <Campo k="Cantidad"><input type="number" min="1" max="99" value={l.cantidad} onInput={(e) => pon(i, 'cantidad', e.target.value)} /></Campo>
          </div>
          <Campo k={'Reponer o caduca' + (c(l.epi_id).vida_meses ? ` (por defecto ${c(l.epi_id).vida_meses} meses)` : '')}><input type="date" value={l.reponer_en || masMeses(dia, c(l.epi_id).vida_meses)} onInput={(e) => pon(i, 'reponer_en', e.target.value)} /></Campo>
        </div>
      ))}
      <button class="btn btn-sec" onClick={() => setLineas([...lineas, { epi_id: (cat[0] || {}).id || '', talla: '', cantidad: 1, reponer_en: '' }])}>+ Otro equipo</button>
      {error && <div class="aviso aviso-error">{error}</div>}
      <div class="acciones"><button class="btn btn-pri" disabled={busy} onClick={guardar}>{busy ? 'Guardando…' : 'Entregar y enviar a firmar'}</button><button class="btn btn-sec" onClick={() => cerrar('')}>Cancelar</button></div>
      <p class="sub">Se genera el «Registro de entrega de EPI» en PDF y le llega a «Mis documentos» para firmar. Una vez firmado, la entrega no se cambia: si hay un error, registra una entrega nueva.</p>
    </div>
  );
}
