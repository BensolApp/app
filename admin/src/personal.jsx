// Personal (MEM-001, etapa147): estado de cada trabajador (documentos, EPIs, aviso GPS), subir PDF
// a uno o a varios, entregar EPIs con su «Registro de entrega de EPI» firmado en la app, y el
// recordatorio del aviso GPS. Todo lo que firma o sube pasa por la función firmas-laborales
// (doc_subir / geo_recordar), que comprueba la sesión y el rol de Administración.
// R7 (MEM-015): pestañas Plantilla, EPIs y Documentos laborales (esta última, solo consulta) de
// Personal y RRHH, con los mismos datos y escrituras de antes. Se carga aparte (rrhh.jsx, import()).
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { supabase, esAdmin } from './datos.js';
import { fecha, porId } from './util.js';
import { Campo, Esqueleto, Dividido, EnlaceDrive, Estado, Dato } from './comun.jsx';
import { TablaPro } from './tablapro.jsx';

const TIPOS = { contrato: 'Contrato', nomina: 'Nómina', finiquito: 'Finiquito', otro: 'Otro documento' };
const TIPOS_VER = { ...TIPOS, prorroga: 'Prórroga', despido: 'Despido', sancion: 'Sanción', alta_ss: 'Alta en la Seguridad Social', baja_ss: 'Baja en la Seguridad Social',
  variacion_ss: 'Variación en la Seguridad Social', certificado_empresa: 'Certificado de empresa', rgpd: 'Protección de datos', consentimiento_imagen: 'Consentimiento de imagen',
  consentimiento_gps: 'Consentimiento GPS', epi: 'Registro de EPI', autorizacion_equipo: 'Autorización de equipo', formacion_prl: 'Formación PRL', informacion_prl: 'Información PRL', aviso_gps: 'Aviso GPS' };
const hoy = () => new Date().toISOString().slice(0, 10);
const masMeses = (f, m) => { if (!m) return ''; const d = new Date(f + 'T12:00'); d.setMonth(d.getMonth() + Number(m)); return d.toISOString().slice(0, 10); };
const ok = ({ data, error }) => { if (error) throw error; return data; };
const funcion = async (accion, body) => {
  const { data, error } = await supabase.functions.invoke('firmas-laborales', { body: { accion, ...body } });
  if (error) { let m = error.message; try { m = (await error.context.json()).error || m; } catch (e) { /* nada */ } throw new Error(m); }
  if (data && data.error) throw new Error(data.error);
  return data;
};
// MEM-014: firma en dos pasos. Sin columna estado (registros previos): firmado_en → acusado.
const estadoDoc = (x) => x.estado || (x.firmado_en ? 'acusado' : 'pendiente_trabajador');
const ESTADOS = { pendiente_trabajador: 'Pendiente del trabajador', pendiente_empresa: 'Pendiente de mi firma', firmado: 'Firmado', acusado: 'Recibido', entregado: 'Entregado', anulado: 'Anulado' };
const TONO_DOC = { pendiente_trabajador: 'av', pendiente_empresa: 'in', firmado: 'ok', acusado: 'ok', entregado: 'ok', anulado: 'gr' };
const EstadoDoc = ({ x }) => <Estado tono={TONO_DOC[estadoDoc(x)]}>{ESTADOS[estadoDoc(x)] || 'Sin estado'}</Estado>;
// Estado de una persona y de una entrega de EPI, en texto y color (R7)
const estadoPersona = (f) => (f.caducados ? ['ko', 'EPI caducado'] : f.pend ? ['av', 'Documentos por firmar'] : f.gps === false ? ['av', 'Falta el aviso GPS'] : ['ok', 'Al día']);
const en15 = () => { const d = new Date(); d.setDate(d.getDate() + 15); return d.toISOString().slice(0, 10); };
const estadoEpi = (x) => (x.devuelto_en ? ['gr', 'Devuelto'] : !x.reponer_en ? ['ok', 'Al día'] : x.reponer_en < hoy() ? ['ko', 'Caducado'] : x.reponer_en <= en15() ? ['av', 'Reponer pronto'] : ['ok', 'Al día']);
const fechaHora = (iso) => (iso ? new Date(iso).toLocaleString('es-ES', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '');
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

// foco: id del trabajador que se abre (paleta, «@»); en Documentos, «pendientes» abre los pendientes de acuse.
// vista: '' (plantilla) | 'epis' | 'documentos'. sel / setSel: el trabajador elegido, guardado en rrhh.jsx
// para que no se pierda al cambiar de pestaña.
export function Personal({ foco, vista, base, sel, setSel }) {
  const [d, setD] = useState(null);
  const [aviso, setAviso] = useState('');
  const [marcados, setMarcados] = useState(new Set());
  const [panel, setPanel] = useState('');            // 'subir' | 'epi'
  const [busy, setBusy] = useState(false);
  const [gps, setGps] = useState(null);              // { faltan: [...] }
  const [confirmarGps, setConfirmarGps] = useState(false);

  const cargar = async () => {
    try {
      const [gente, docs, epis, cat, reponer] = await Promise.all([
        supabase.from('empleados').select('id,nombre,rol,activo,fecha_baja').in('rol', ['operario', 'jefe']).neq('activo', false).order('nombre').then(ok),
        // P1: documentos laborales (datos personales), solo Administración
        esAdmin() ? supabase.from('documentos_laborales').select('*').then(ok) : [],
        supabase.from('epi_entregas').select('id,empleado_id,epi_id,talla,cantidad,entregado_en,reponer_en,devuelto_en,documento_id').then(ok),
        supabase.from('epi_catalogo').select('*').eq('activo', true).order('orden').then(ok),
        supabase.from('v_epi_reponer').select('*').order('reponer_en').then(ok),
      ]);
      setD({ gente: gente.filter((e) => !e.fecha_baja), docs, epis, cat, reponer });
      setSel((s) => s || (gente.some((e) => e.id === foco) ? foco : (gente[0] || {}).id) || null);
    } catch (e) { setAviso('No se pudo cargar: ' + e.message); setD({ gente: [], docs: [], epis: [], cat: [], reponer: [] }); }
    if (esAdmin()) try { setGps(await funcion('geo_recordar', {})); } catch (e) { setGps({ error: e.message }); }
  };
  useEffect(() => { cargar(); }, []);
  // «@persona» con el módulo ya abierto: se aplica una vez por foco (recargar d no deshace la elección)
  const focoAplicado = useRef(null);
  useEffect(() => { if (d && foco !== focoAplicado.current && d.gente.some((e) => e.id === foco)) { focoAplicado.current = foco; setSel(foco); } }, [foco, d]);

  const filas = useMemo(() => (d ? d.gente.map((e) => {
    const docs = d.docs.filter((x) => x.empleado_id === e.id);
    const epis = d.epis.filter((x) => x.empleado_id === e.id && !x.devuelto_en);
    return {
      ...e, pend: docs.filter((x) => estadoDoc(x) === 'pendiente_trabajador').length, firm: docs.filter((x) => ['firmado', 'acusado'].includes(estadoDoc(x))).length,
      epis: epis.length, caducados: epis.filter((x) => x.reponer_en && x.reponer_en < hoy()).length,
      gps: gps && gps.faltan ? !gps.faltan.some((f) => f.id === e.id) : null,
    };
  }) : []), [d, gps]);
  const destinatarios = marcados.size ? [...marcados] : sel ? [sel] : [];
  const nombre = (id) => (d.gente.find((e) => e.id === id) || porId(base.empleados, id) || {}).nombre || '';
  const activo = d && d.gente.some((e) => e.id === sel);   // de baja o inactivo: solo consulta, sin entregar EPI
  const marcar = (id) => setMarcados((m) => { const n = new Set(m); n.has(id) ? n.delete(id) : n.add(id); return n; });

  const enviarGps = async () => {
    if (!esAdmin()) return;   // P1: sin administración, solo lectura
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
      {aviso && <div class="aviso sin-red" role="status">{aviso}</div>}
      {vista === 'documentos' ? <DocumentosLaborales key={foco === 'pendientes' ? 'p' : 't'} docs={d.docs} nombre={nombre} inicial={foco === 'pendientes' ? 'pendiente_trabajador' : ''} />
        : vista === 'epis' ? <>
          {d.reponer.length > 0 && (
            <div class="aviso aviso-error" role="alert">
              <b>EPIs que tocan reponer: {d.reponer.length}</b> · {d.reponer.slice(0, 6).map((r) => `${r.empleado}: ${r.epi} (${r.estado === 'caducado' ? 'caducado' : 'antes del ' + fecha(r.reponer_en)})`).join(' · ')}{d.reponer.length > 6 ? '…' : ''}
            </div>
          )}
          <Dividido>
            <EpisEntregados d={d} nombre={nombre} alElegir={(id) => { setSel(id); setPanel(''); }}>
              <select value={sel || ''} aria-label="Trabajador" onChange={(e) => { setSel(e.target.value); setPanel(''); }}>
                {sel && !activo && <option value={sel}>{nombre(sel) || 'Trabajador'} (de baja)</option>}{d.gente.map((e) => <option value={e.id}>{e.nombre}</option>)}</select>
              <button class="btn btn-pri escribe" disabled={!activo} title={sel && !activo ? 'De baja: solo consulta' : undefined} onClick={() => setPanel('epi')}>Entregar EPI</button>
            </EpisEntregados>
            <div class="detalle">
              {panel === 'epi' && activo ? <EntregarEpi emp={sel} nombre={nombre(sel)} cat={d.cat} cerrar={(m) => { setPanel(''); if (m) { setAviso(m); cargar(); } }} />
                : sel ? <FichaPersonal emp={sel} nombre={nombre(sel)} d={d} /> : <div class="vacio">Elige un trabajador.</div>}
            </div>
          </Dividido>
        </> : <>
      {esAdmin() && <PendientesFirma alCambiar={cargar} />}
      {d.reponer.length > 0 && <div class="aviso aviso-error" role="alert"><b>EPIs que tocan reponer: {d.reponer.length}</b> · <a href="#/personal/epis">Ver en EPIs ›</a></div>}
      <div class="acciones escribe">
        <button class="btn btn-pri escribe" disabled={!destinatarios.length} onClick={() => setPanel('subir')}>Subir PDF {destinatarios.length > 1 ? `a ${destinatarios.length}` : ''}</button>
        <button class="btn btn-sec escribe" disabled={!activo} onClick={() => setPanel('epi')}>Entregar EPI</button>
        {!confirmarGps && <button class="btn btn-sec escribe" disabled={busy || !faltanGps} onClick={enviarGps}>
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
            <thead><tr><th class="c-check solo-admin"><input type="checkbox" aria-label="Marcar todos" checked={marcados.size === filas.length && filas.length > 0} onChange={() => setMarcados((m) => (m.size === filas.length ? new Set() : new Set(filas.map((f) => f.id))))} /></th>
              <th>Trabajador</th><th class="c-media">Estado</th><th class="c-corta solo-admin">Por firmar</th><th class="c-corta solo-admin">Firmados</th><th class="c-corta">EPIs</th><th class="c-corta">Caducados</th><th class="c-corta solo-admin">Aviso GPS</th></tr></thead>
            <tbody>
              {filas.map((f) => (
                <tr key={f.id} class={f.id === sel ? 'sel' : ''} onClick={() => setSel(f.id)}>
                  <td class="c-check solo-admin" onClick={(e) => e.stopPropagation()}><input type="checkbox" aria-label={'Marcar a ' + f.nombre} checked={marcados.has(f.id)} onChange={() => marcar(f.id)} /></td>
                  <td>{f.nombre}<div class="sub">{f.rol === 'jefe' ? 'Encargado' : 'Operario'}</div></td>
                  <td class="c-media"><Estado tono={estadoPersona(f)[0]}>{estadoPersona(f)[1]}</Estado></td>
                  <td class="c-corta solo-admin">{f.pend ? <span class="chip chip-aviso">{f.pend}</span> : '0'}</td>
                  <td class="c-corta solo-admin">{f.firm}</td>
                  <td class="c-corta">{f.epis}</td>
                  <td class="c-corta">{f.caducados ? <span class="chip falta">{f.caducados}</span> : '0'}</td>
                  <td class="c-corta solo-admin">{f.gps == null ? '—' : f.gps ? 'Sí' : <span class="falta">No</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div class="detalle">
          {panel === 'subir' ? <SubirPdf para={destinatarios} nombre={nombre} cerrar={(m) => { setPanel(''); if (m) { setAviso(m); setMarcados(new Set()); cargar(); } }} />
            : panel === 'epi' && activo ? <EntregarEpi emp={sel} nombre={nombre(sel)} cat={d.cat} cerrar={(m) => { setPanel(''); if (m) { setAviso(m); cargar(); } }} />
              : sel ? <FichaPersonal emp={sel} nombre={nombre(sel)} d={d} /> : <div class="vacio">Elige un trabajador.</div>}
        </div>
      </Dividido>
      </>}
    </div>
  );
}

// EPIs (R7): todas las entregas con su estado (caducado, reponer en 15 días, al día, devuelto) y su registro firmado.
const FILTROS_EPI = [['vigentes', 'En uso'], ['reponer', 'Por reponer'], ['', 'Todas']];
function EpisEntregados({ d, nombre, alElegir, children }) {
  const [filtro, setFiltro] = useState('vigentes');
  const [sel, setSel] = useState(null);
  const cat = (id) => d.cat.find((c) => c.id === id) || {};
  const filas = useMemo(() => d.epis.map((x) => {
    const doc = x.documento_id && d.docs.find((y) => y.id === x.documento_id);
    return { ...x, trabajador: nombre(x.empleado_id), equipo: cat(x.epi_id).nombre || 'Equipo retirado del catálogo', est: estadoEpi(x),
      reg: !doc ? ['gr', 'Sin registro'] : estadoDoc(doc) === 'anulado' ? ['gr', 'Anulado'] : ['firmado', 'acusado', 'entregado'].includes(estadoDoc(doc)) ? ['ok', 'Firmado'] : ['av', 'Por firmar'] };
  }).filter((x) => !filtro || (filtro === 'vigentes' ? !x.devuelto_en : ['ko', 'av'].includes(x.est[0])))
    .sort((a, b) => String(b.entregado_en).localeCompare(String(a.entregado_en))), [d, filtro]);
  return (
    <div style={{ minWidth: 0 }}>
      <div class="filtros">
        <div class="segmentos" role="group" aria-label="Qué EPIs">{FILTROS_EPI.map(([k, t]) => <button class={filtro === k ? 'on' : ''} aria-pressed={filtro === k} onClick={() => setFiltro(k)}>{t}</button>)}</div>
        {children}
      </div>
      <TablaPro id="rrhh-epis" filas={filas} sel={sel} onSel={(id) => { setSel(id); const x = porId(filas, id); if (x) alElegir(x.empleado_id); }} vacio="No hay EPIs con este filtro."
        pie={`${filas.length} ${filas.length === 1 ? 'entrega' : 'entregas'}`}
        cols={[
          { id: 'trabajador', t: 'Trabajador', f: (x) => x.trabajador, v: (x) => x.trabajador, cls: 'trunc', agrupar: true },
          { id: 'equipo', t: 'Equipo', f: (x) => <div class="trunc">{x.equipo}{x.talla ? ' · ' + x.talla : ''} × {x.cantidad}</div>, v: (x) => x.equipo, agrupar: true },
          { id: 'entregado', t: 'Entregado', f: (x) => fecha(x.entregado_en), v: (x) => x.entregado_en, cls: 'c-fecha', oculta: true },
          { id: 'reponer', t: 'Reponer', f: (x) => (x.reponer_en ? fecha(x.reponer_en) : '—'), v: (x) => x.reponer_en, cls: 'c-fecha' },
          { id: 'estado', t: 'Estado', f: (x) => <Estado tono={x.est[0]}>{x.est[1]}</Estado>, v: (x) => x.est[1], cls: 'c-media', agrupar: true },
          { id: 'registro', t: 'Registro firmado', f: (x) => <Estado tono={x.reg[0]}>{x.reg[1]}</Estado>, v: (x) => x.reg[1], cls: 'c-media', agrupar: true },
        ]} />
    </div>
  );
}

// Documentos laborales (R7): solo consulta. Enviar, contrafirmar y el aviso GPS siguen en Plantilla.
const FILTROS_DOC = [['', 'Todos'], ['pendiente_trabajador', 'Pendientes de acuse'], ['pendiente_empresa', 'Pendientes de mi firma'], ['firmados', 'Firmados']];
function DocumentosLaborales({ docs, nombre, inicial }) {
  const [filtro, setFiltro] = useState(inicial);
  const [sel, setSel] = useState(null);
  const cuenta = (k) => docs.filter((x) => (k === 'firmados' ? ['firmado', 'acusado'].includes(estadoDoc(x)) : !k || estadoDoc(x) === k)).length;
  const filas = useMemo(() => docs.filter((x) => !filtro || (filtro === 'firmados' ? ['firmado', 'acusado'].includes(estadoDoc(x)) : estadoDoc(x) === filtro))
    .map((x) => ({ ...x, trabajador: nombre(x.empleado_id) || 'Trabajador de baja' }))
    .sort((a, b) => String(b.enviado_en || '').localeCompare(String(a.enviado_en || ''))), [docs, filtro]);
  const x = porId(filas, sel);
  return (
    <>
      <div class="filtros">
        <div class="segmentos" role="group" aria-label="Estado">{FILTROS_DOC.map(([k, t]) => <button class={filtro === k ? 'on' : ''} aria-pressed={filtro === k} onClick={() => setFiltro(k)}>{t} · {cuenta(k)}</button>)}</div>
        <span class="ayuda">Solo consulta. Para enviar un documento o contrafirmar, en Plantilla.</span>
      </div>
      <Dividido>
        <TablaPro id="rrhh-docs" filas={filas} sel={sel} onSel={setSel} vacio="No hay documentos con este filtro."
          pie={`${filas.length} ${filas.length === 1 ? 'documento' : 'documentos'}`}
          cols={[
            { id: 'trabajador', t: 'Trabajador', f: (y) => y.trabajador, v: (y) => y.trabajador, cls: 'trunc', agrupar: true },
            { id: 'titulo', t: 'Documento', f: (y) => <div class="trunc">{y.titulo}</div>, v: (y) => y.titulo },
            { id: 'tipo', t: 'Tipo', f: (y) => TIPOS_VER[y.tipo] || 'Otro documento', v: (y) => TIPOS_VER[y.tipo] || 'Otro documento', cls: 'trunc', agrupar: true, oculta: true },
            { id: 'enviado', t: 'Enviado', f: (y) => fecha(y.enviado_en), v: (y) => y.enviado_en, cls: 'c-fecha' },
            { id: 'estado', t: 'Estado', f: (y) => <EstadoDoc x={y} />, v: (y) => ESTADOS[estadoDoc(y)], cls: 'c-media', agrupar: true },
            { id: 'firmado', t: 'Firmado', f: (y) => (y.firmado_en ? fecha(y.firmado_en) : '—'), v: (y) => y.firmado_en, cls: 'c-fecha' },
          ]} />
        <aside class="detalle">{x ? (
          <div class="ficha">
            <span class="etq">{TIPOS_VER[x.tipo] || 'Otro documento'}{x.periodo ? ' · ' + x.periodo : ''}</span>
            <div class="concepto">{x.titulo}</div>
            <div><EstadoDoc x={x} /></div>
            <div class="datos">
              <Dato k="Trabajador">{x.trabajador}</Dato>
              <Dato k="Enviado">{fechaHora(x.enviado_en) || '—'}</Dato>
              <Dato k="Visto">{fechaHora(x.visto_en) || '—'}</Dato>
              <Dato k="Firmado por el trabajador">{fechaHora(x.firmado_en) || '—'}</Dato>
              {x.requiere_contrafirma && <Dato k="Contrafirmado">{fechaHora(x.contrafirmado_en) || '—'}</Dato>}
              {x.anulado_en && <Dato k="Anulado">{fechaHora(x.anulado_en)}{x.anulado_motivo ? ' · ' + x.anulado_motivo : ''}</Dato>}
            </div>
            {x.drive_url && <EnlaceDrive url={x.drive_url}>Ver en Drive</EnlaceDrive>}
          </div>
        ) : <div class="vacio">Elige un documento.</div>}</aside>
      </Dividido>
    </>
  );
}

// Lienzo de firma (mismo patrón que montarLienzo de la app): ratón, dedo o lápiz.
function LienzoFirma({ alFirmar, limpio }) {
  const ref = useRef();
  useEffect(() => {
    const c = ref.current; const ctx = c.getContext('2d');
    c.width = Math.round(c.getBoundingClientRect().width * 2); c.height = 380;
    ctx.lineWidth = 5; ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.strokeStyle = '#1A1A1A';
    let dib = false, movido = false;
    const pos = (e) => { const b = c.getBoundingClientRect(); return [(e.clientX - b.left) * (c.width / b.width), (e.clientY - b.top) * (c.height / b.height)]; };
    const ini = (e) => { e.preventDefault(); dib = true; c.setPointerCapture(e.pointerId); const [x, y] = pos(e); ctx.beginPath(); ctx.moveTo(x, y); };
    const mov = (e) => { if (!dib) return; e.preventDefault(); const [x, y] = pos(e); ctx.lineTo(x, y); ctx.stroke(); movido = true; };
    const fin = () => { if (!dib) return; dib = false; if (movido) alFirmar(c.toDataURL('image/png')); };
    c.addEventListener('pointerdown', ini); c.addEventListener('pointermove', mov);
    c.addEventListener('pointerup', fin); c.addEventListener('pointercancel', fin); c.addEventListener('pointerleave', fin);
    return () => { ['pointerdown', 'pointermove', 'pointerup', 'pointercancel', 'pointerleave'].forEach((t, i) => c.removeEventListener(t, [ini, mov, fin, fin, fin][i])); };
  }, [limpio]);
  return <div class="firma-caja"><canvas ref={ref} key={limpio} aria-label="Firma" /><div class="firma-linea" /></div>;
}

// «Pendientes de mi firma» (MEM-014): lo que ya firmó el trabajador y espera la contrafirma.
function PendientesFirma({ alCambiar }) {
  const [docs, setDocs] = useState(null);
  const [error, setError] = useState('');
  const [abierto, setAbierto] = useState(null);       // id del documento que se está firmando
  const [firma, setFirma] = useState('');
  const [limpio, setLimpio] = useState(0);
  const [busy, setBusy] = useState(false);
  const [hecho, setHecho] = useState(null);           // { titulo, drive_url }
  const cargarP = async () => {
    try { setDocs((await funcion('doc_pendientes', {})).docs || []); setError(''); } catch (e) { setDocs([]); setError('No se pudieron cargar: ' + e.message); }
  };
  useEffect(() => { cargarP(); }, []);
  const abrir = async (x) => {
    const w = window.open('', '_blank');               // antes del await: si no, el navegador lo bloquea
    try {
      const r = await funcion('doc_url', { id: x.id, cual: 'p1' });
      if (w) w.location.href = r.url; else window.open(r.url, '_blank', 'noopener');
      setAbierto(x.id); setFirma(''); setLimpio((n) => n + 1); setHecho(null); setError('');
    } catch (e) { if (w) w.close(); setError('No se pudo abrir: ' + e.message); }
  };
  const contrafirmar = async (x) => {
    if (!esAdmin()) return;   // P1: sin administración, solo lectura
    if (!firma) return;
    setBusy(true); setError('');
    try {
      const r = await funcion('doc_contrafirmar', { id: x.id, firma });
      setHecho({ titulo: x.titulo, empleado: x.empleado_nombre, drive_url: r.drive_url || null });
      setAbierto(null); setFirma('');
      await cargarP(); if (alCambiar) alCambiar();
    } catch (e) { setError('No se pudo contrafirmar: ' + e.message); }
    setBusy(false);
  };
  return (
    <section class="pend-firma" aria-label="Pendientes de mi firma">
      <h2>Pendientes de mi firma{docs && docs.length ? ` (${docs.length})` : ''}</h2>
      {hecho && <div class="aviso aviso-ok" role="status">Contrafirmado: {hecho.titulo} · {hecho.empleado}. {hecho.drive_url ? <EnlaceDrive url={hecho.drive_url}>Ver en Drive</EnlaceDrive> : 'La copia a Drive se hará en el próximo reintento automático.'}</div>}
      {error && <div class="aviso aviso-error" role="alert">{error}</div>}
      {docs == null ? <Esqueleto n={2} /> : !docs.length ? <div class="sub pend-vacio">No tienes documentos pendientes de firmar</div> : (
        <table class="mini pend-tabla"><tbody>{docs.map((x) => (
          <tr key={x.id}><td>
            <div class="pend-fila">
              <div class="pend-txt"><b>{x.empleado_nombre}</b> · {x.titulo}<div class="sub">{TIPOS[x.tipo] || x.tipo}{x.periodo ? ' · ' + x.periodo : ''} · firmado por el trabajador el {fechaHora(x.firmado_en)}</div></div>
              <button class="btn btn-sec btn-peq" onClick={() => abrir(x)}>Abrir</button>
            </div>
            {abierto === x.id && (
              <div class="pend-firmar">
                <span class="etq">Tu firma (contrafirma de la empresa)</span>
                <LienzoFirma limpio={limpio} alFirmar={setFirma} />
                <div class="acciones">
                  <button class="btn btn-pri escribe" disabled={!firma || busy} onClick={() => contrafirmar(x)}>{busy ? 'Firmando…' : 'Confirmar contrafirma'}</button>
                  <button class="btn btn-sec escribe" disabled={busy} onClick={() => { setFirma(''); setLimpio((n) => n + 1); }}>Repetir</button>
                  <button class="btn btn-sec" disabled={busy} onClick={() => setAbierto(null)}>Cancelar</button>
                </div>
                <p class="sub">Se genera el PDF final con las dos firmas y se guarda en Drive.</p>
              </div>
            )}
          </td></tr>))}</tbody></table>
      )}
    </section>
  );
}

function FichaPersonal({ emp, nombre, d }) {
  const docs = d.docs.filter((x) => x.empleado_id === emp);
  const epis = d.epis.filter((x) => x.empleado_id === emp);
  const cat = (id) => d.cat.find((c) => c.id === id) || {};
  return (
    <div class="ficha">
      <h2>{nombre}</h2>
      {esAdmin() && <span class="etq">Documentos</span>}
      {esAdmin() && <table class="mini"><tbody>{docs.length ? docs.map((x) => <tr><td>{x.titulo}</td><td class="num"><EstadoDoc x={x} /></td></tr>) : <tr><td class="sub">Sin documentos.</td></tr>}</tbody></table>}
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
  const [contra, setContra] = useState(null);         // null = según el tipo (contrato: sí)
  const [nombreArchivo, setNombreArchivo] = useState('');
  const conContra = contra != null ? contra : tipo === 'contrato';
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [hechos, setHechos] = useState([]);           // ya enviados: un reintento no los repite
  const subir = async () => {
    if (!esAdmin()) return;   // P1: sin administración, solo lectura
    if (!archivo || !titulo.trim()) { setError('Falta el PDF o el título.'); return; }
    if (archivo.type !== 'application/pdf') { setError('El archivo tiene que ser un PDF.'); return; }
    setBusy(true); setError('');
    const b64 = await aBase64(archivo); const mal = []; const ok2 = [...hechos];
    for (const id of para.filter((x) => !hechos.includes(x))) {
      try { await funcion('doc_subir', { empleado_id: id, tipo, titulo: titulo.trim(), periodo: periodo.trim() || null, pdf_base64: b64, avisar_correo: correo, requiere_contrafirma: conContra, nombre_archivo: (para.length === 1 && nombreArchivo.trim()) || null }); ok2.push(id); }
      catch (e) { mal.push(nombre(id) + ': ' + e.message); }
    }
    setHechos(ok2); setBusy(false);
    if (mal.length) setError(`Enviado a ${ok2.length}. No se pudo a ${mal.join(' · ')}. «Reintentar» solo vuelve a enviar a estos.`);
    else cerrar(`Documento enviado a ${para.length === 1 ? nombre(para[0]) : para.length + ' trabajadores'}. Lo verán en «Mis documentos» para firmar el acuse.`);
  };
  return (
    <div class="ficha">
      <h2>Subir PDF a {para.length === 1 ? nombre(para[0]) : para.length + ' trabajadores'}</h2>
      <Campo k="Tipo"><select value={tipo} onChange={(e) => { setTipo(e.target.value); setContra(null); }}>{Object.entries(TIPOS).map(([k, v]) => <option value={k}>{v}</option>)}</select></Campo>
      <Campo k="Título"><input value={titulo} onInput={(e) => setTitulo(e.target.value)} placeholder="Nómina de noviembre" /></Campo>
      <Campo k="Periodo (opcional)"><input value={periodo} onInput={(e) => setPeriodo(e.target.value)} placeholder="2026-11" /></Campo>
      <Campo k="PDF"><input type="file" accept="application/pdf" onChange={(e) => setArchivo(e.target.files[0] || null)} /></Campo>
      {para.length === 1 && <Campo k="Nombre del archivo en Drive (opcional)"><input value={nombreArchivo} onInput={(e) => setNombreArchivo(e.target.value)} placeholder="261211 Contrato Apellido, Nombre" /></Campo>}
      <label class="check"><input type="checkbox" checked={conContra} onChange={(e) => setContra(e.target.checked)} /> Requiere contrafirma de la empresa</label>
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
    if (!esAdmin()) return;   // P1: sin administración, solo lectura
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
      <button class="btn btn-sec escribe" onClick={() => setLineas([...lineas, { epi_id: (cat[0] || {}).id || '', talla: '', cantidad: 1, reponer_en: '' }])}>+ Otro equipo</button>
      {error && <div class="aviso aviso-error">{error}</div>}
      <div class="acciones"><button class="btn btn-pri" disabled={busy} onClick={guardar}>{busy ? 'Guardando…' : 'Entregar y enviar a firmar'}</button><button class="btn btn-sec" onClick={() => cerrar('')}>Cancelar</button></div>
      <p class="sub">Se genera el «Registro de entrega de EPI» en PDF y le llega a «Mis documentos» para firmar. Una vez firmado, la entrega no se cambia: si hay un error, registra una entrega nueva.</p>
    </div>
  );
}
