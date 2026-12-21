// Control horario · Registro de jornada (D3.3, E18 · art. 34.9 ET, RD-ley 8/2019).
// Lee v_registro_jornada (etapa153): un tramo por fichaje con horas computables, obra y correcciones
// (motivo, autor y fecha). Exporta por trabajador y mes en CSV y PDF, y envía el PDF a «Mis documentos»
// para que el trabajador firme el acuse (Edge Function firmas-laborales, doc_subir; la misma que Personal).
import { useEffect, useMemo, useState } from 'preact/hooks';
import { supabase, leerTodo, esAdmin } from './datos.js';
import { Esqueleto } from './comun.jsx';
import { cargarJsPDF } from './personal.jsx';

const ZONA = 'Europe/Madrid';
const ok = ({ data, error }) => { if (error) throw error; return data; };
const hora = (t) => (t ? new Date(t).toLocaleTimeString('es-ES', { timeZone: ZONA, hour: '2-digit', minute: '2-digit' }) : '');
const diaTxt = (d) => (d ? d.split('-').reverse().join('/') : '');
const hhmm = (min) => (min == null ? '' : `${Math.floor(min / 60)}:${String(min % 60).padStart(2, '0')}`);
const mesActual = () => new Date().toLocaleDateString('sv-SE', { timeZone: ZONA }).slice(0, 7);
const finMes = (mes) => { const [y, m] = mes.split('-').map(Number); return new Date(Date.UTC(y, m, 1)).toISOString().slice(0, 10); };
const obraTxt = (f) => [f.obra_numero != null ? 'OB-' + String(f.obra_numero).padStart(3, '0') : '', f.obra_nombre].filter(Boolean).join(' · ');
const incidencias = (f) => [f.anulado && 'Anulado', f.diferido && 'Sin conexión', f.fichado_por_otro && 'Fichado por otro', f.correcciones].filter(Boolean).join(' · ');
export const tituloRegistro = (mes) => `Registro de jornada · ${mes}`;

// Agrupa las filas por trabajador con sus totales (minutos computables; lo anulado cuenta 0).
export function porTrabajador(filas) {
  const m = new Map();
  for (const f of filas) {
    const t = m.get(f.empleado_id) || { empleado_id: f.empleado_id, trabajador: f.trabajador, filas: [], minutos: 0, dias: new Set() };
    t.filas.push(f); t.minutos += f.minutos_computables || 0; t.dias.add(f.dia); m.set(f.empleado_id, t);
  }
  return [...m.values()].map((t) => ({ ...t, dias: t.dias.size })).sort((a, b) => String(a.trabajador).localeCompare(String(b.trabajador), 'es'));
}

export function csvRegistro(grupos, mes) {
  const c = (v) => { const s = String(v ?? ''); return /[;"\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
  const lineas = [['REGISTRO DE JORNADA', 'BENSOL INGENIERIA SL', 'Mes ' + mes], [],
    ['Trabajador', 'Día', 'Entrada', 'Salida', 'Horas reales', 'Horas computables', 'Obra', 'Estado', 'Incidencias y correcciones']];
  for (const t of grupos) {
    for (const f of t.filas) lineas.push([t.trabajador, diaTxt(f.dia), hora(f.entrada), hora(f.salida), hhmm(f.minutos_reales), hhmm(f.minutos_computables), obraTxt(f), f.estado, incidencias(f)]);
    lineas.push([t.trabajador, 'TOTAL', '', '', '', hhmm(t.minutos), `${t.dias} días`, '', '']);
  }
  return '﻿' + lineas.map((l) => l.map(c).join(';')).join('\r\n');
}

// PDF de un trabajador (plantilla BENSOL: línea amarilla, títulos en negrita, sin fondos negros).
export async function pdfRegistro(t, mes) {
  const JsPDF = await cargarJsPDF();
  const doc = new JsPDF({ unit: 'mm', format: 'a4' });
  const limpio = (s) => String(s ?? '').replace(/→/g, '->');
  const cab = () => {
    doc.setFillColor(250, 191, 16); doc.rect(15, 12, 180, 1.2, 'F');
    doc.setFont('helvetica', 'bold'); doc.setFontSize(9); doc.text('BENSOL INGENIERIA SL', 15, 20);
    doc.setFontSize(14); doc.text('REGISTRO DE JORNADA', 15, 29);
    doc.setFont('helvetica', 'normal'); doc.setFontSize(9);
    doc.text(`Trabajador: ${limpio(t.trabajador)}`, 15, 36); doc.text(`Mes: ${mes}`, 150, 36);
    doc.setFont('helvetica', 'bold'); doc.setFontSize(8);
    ['Día', 'Entrada', 'Salida', 'Horas', 'Obra', 'Incidencias y correcciones'].forEach((x, i) => doc.text(x, [15, 35, 52, 69, 84, 130][i], 45));
    doc.setLineWidth(0.3); doc.line(15, 46.5, 195, 46.5); doc.setFont('helvetica', 'normal');
    return 52;
  };
  let y = cab();
  for (const f of t.filas) {
    const inc = doc.splitTextToSize(limpio(incidencias(f)), 65);
    const obra = doc.splitTextToSize(limpio(obraTxt(f)), 44);
    const alto = Math.max(inc.length, obra.length, 1) * 3.6 + 1.6;
    if (y + alto > 270) { doc.addPage(); y = cab(); }
    doc.text(diaTxt(f.dia), 15, y); doc.text(hora(f.entrada), 35, y); doc.text(hora(f.salida) || 'abierta', 52, y);
    doc.text(hhmm(f.minutos_computables) || '—', 69, y); doc.text(obra, 84, y); doc.text(inc, 130, y);
    y += alto;
  }
  if (y > 250) { doc.addPage(); y = cab(); }
  doc.line(15, y - 2, 195, y - 2);
  doc.setFont('helvetica', 'bold'); doc.text(`TOTAL: ${hhmm(t.minutos)} h computables en ${t.dias} días`, 15, y + 3);
  doc.setFont('helvetica', 'normal'); doc.setFontSize(7.5);
  const pie = 'Registro diario de jornada con el horario concreto de inicio y fin de cada tramo (art. 34.9 del Estatuto de los Trabajadores, '
    + 'RD-ley 8/2019). Las horas computables descuentan lo anulado o ajustado por la empresa, siempre con motivo, autor y fecha. '
    + 'La empresa lo conserva cuatro años y está a disposición de la persona trabajadora, de su representación legal y de la '
    + 'Inspección de Trabajo. La persona trabajadora recibe este documento en la app de control de obra y firma allí el acuse de recibo, '
    + `que queda registrado con fecha, hora, IP y dispositivo. Generado el ${new Date().toLocaleString('es-ES', { timeZone: ZONA })}.`;
  doc.text(doc.splitTextToSize(pie, 180), 15, y + 10);
  return doc.output('blob');
}

const bajar = (blob, nombre) => { const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = nombre; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000); };
const aBase64 = (blob) => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(',')[1]); r.onerror = rej; r.readAsDataURL(blob); });
const slug = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '');

export function RegistroJornada({ base }) {
  const [mes, setMes] = useState(mesActual());
  const [emp, setEmp] = useState('');
  const [filas, setFilas] = useState(null);
  const [docs, setDocs] = useState([]);
  const [aviso, setAviso] = useState('');
  const [busy, setBusy] = useState(false);
  const cargar = async () => {
    setFilas(null); setAviso('');
    try {
      const q = () => {
        const c = supabase.from('v_registro_jornada').select('*').gte('dia', mes + '-01').lt('dia', finMes(mes));
        return (emp ? c.eq('empleado_id', emp) : c).order('entrada').order('fichaje_id');
      };
      const [f, d] = await Promise.all([leerTodo(q), supabase.from('documentos_laborales').select('id,empleado_id,titulo,firmado_en,visto_en').eq('titulo', tituloRegistro(mes)).then(ok)]);
      setFilas(f); setDocs(d);
    } catch (e) { setAviso('No se pudo cargar: ' + e.message); setFilas([]); }
  };
  useEffect(() => { cargar(); }, [mes, emp]);
  const grupos = useMemo(() => porTrabajador(filas || []), [filas]);
  const estadoDoc = (id) => { const d = docs.find((x) => x.empleado_id === id); return !d ? '' : d.firmado_en ? 'Acuse firmado' : d.visto_en ? 'Visto, sin firmar' : 'Enviado'; };
  const empleados = base.empleados.filter((e) => e.activo !== false).sort((a, b) => String(a.nombre).localeCompare(String(b.nombre), 'es'));

  const csv = () => bajar(new Blob([csvRegistro(grupos, mes)], { type: 'text/csv;charset=utf-8' }), `${mes} Registro de jornada${emp ? ' ' + slug(grupos[0] && grupos[0].trabajador) : ''}.csv`);
  const pdf = async () => {
    setBusy(true);
    try { for (const t of grupos) bajar(await pdfRegistro(t, mes), `${mes} Registro de jornada ${slug(t.trabajador)}.pdf`); }
    catch (e) { setAviso('No se pudo generar el PDF: ' + e.message); }
    setBusy(false);
  };
  // Envía a cada trabajador (sin repetir a quien ya lo tiene) su PDF para firmar el acuse.
  const enviar = async () => {
    if (!esAdmin()) return;   // P1: sin administración, solo lectura
    setBusy(true); setAviso('');
    const hechos = [], mal = [];
    for (const t of grupos.filter((x) => !estadoDoc(x.empleado_id))) {
      try {
        const { data, error } = await supabase.functions.invoke('firmas-laborales', { body: { accion: 'doc_subir', empleado_id: t.empleado_id, tipo: 'otro', titulo: tituloRegistro(mes), periodo: mes, pdf_base64: await aBase64(await pdfRegistro(t, mes)), avisar_correo: true } });
        if (error || (data && data.error)) throw new Error((data && data.error) || error.message);
        hechos.push(t.trabajador);
      } catch (e) { mal.push(`${t.trabajador}: ${e.message}`); }
    }
    await cargar();
    setBusy(false);
    setAviso(`${hechos.length} enviado${hechos.length === 1 ? '' : 's'} a «Mis documentos» para firmar.` + (mal.length ? ` Con error: ${mal.join(' · ')}` : ''));
  };
  const pendientes = grupos.filter((t) => !estadoDoc(t.empleado_id)).length;

  return (
    <>
      <div class="filtros">
        <label class="campo"><span class="etq">Mes</span><input type="month" value={mes} max={mesActual()} onInput={(e) => e.target.value && setMes(e.target.value)} /></label>
        <label class="campo"><span class="etq">Trabajador</span>
          <select value={emp} onChange={(e) => setEmp(e.target.value)}><option value="">Todos</option>{empleados.map((e) => <option value={e.id}>{e.nombre_completo || e.nombre}</option>)}</select></label>
        <div class="acciones">
          <button class="btn btn-sec exporta" disabled={busy || !grupos.length} onClick={csv}>CSV</button>
          <button class="btn btn-sec exporta" disabled={busy || !grupos.length} onClick={pdf}>PDF{grupos.length > 1 ? ` (${grupos.length})` : ''}</button>
          <button class="btn btn-pri escribe" disabled={busy || !pendientes} onClick={enviar}>{busy ? 'Trabajando…' : `Enviar a firmar${pendientes ? ` (${pendientes})` : ''}`}</button>
        </div>
      </div>
      {aviso && <div class="aviso" role="status">{aviso}</div>}
      {!filas ? <Esqueleto /> : !grupos.length ? <div class="vacio">No hay fichajes en {mes}.</div> : (
        <div class="tabla-caja">
          <table class="tabla">
            <thead><tr><th class="c-fecha">Día</th><th class="c-hora">Entrada</th><th class="c-hora">Salida</th><th class="num c-corta">Horas</th><th>Obra</th><th>Incidencias y correcciones</th></tr></thead>
            {grupos.map((t) => (
              <tbody key={t.empleado_id}>
                <tr class="grupo"><td colSpan="3"><b>{t.trabajador}</b></td><td class="num c-corta"><b>{hhmm(t.minutos)}</b></td><td>{t.dias} día{t.dias === 1 ? '' : 's'}</td><td>{estadoDoc(t.empleado_id) ? <span class="chip">{estadoDoc(t.empleado_id)}</span> : <span class="sub">Sin enviar</span>}</td></tr>
                {t.filas.map((f) => (
                  <tr key={f.fichaje_id}>
                    <td class="c-fecha">{diaTxt(f.dia)}</td><td class="c-hora">{hora(f.entrada)}</td><td class="c-hora">{hora(f.salida) || <span class="falta">abierta</span>}</td>
                    <td class="num c-corta">{hhmm(f.minutos_computables)}</td><td class="trunc">{obraTxt(f) || <span class="sub">—</span>}</td>
                    <td class={f.anulado ? 'falta' : 'sub'}>{incidencias(f)}</td>
                  </tr>
                ))}
              </tbody>
            ))}
          </table>
          <div class="pie">{grupos.length} trabajador{grupos.length === 1 ? '' : 'es'} · {hhmm(grupos.reduce((a, t) => a + t.minutos, 0))} h computables · el registro se conserva 4 años (no se puede borrar un fichaje, solo anularlo con motivo).</div>
        </div>
      )}
    </>
  );
}
