// Semana · planificación semanal (MEM-001). Filas = obras en marcha, columnas = lunes-sábado.
// Solo Administración escribe en `planificacion` (RLS etapa146). Escritorio: arrastrar a una
// casilla. Móvil: un día cada vez; tocar «+ Añadir» y elegir. «Copiar semana anterior» usa la RPC
// planificacion_copiar_semana (no duplica: on conflict do nothing).
import { useEffect, useMemo, useState } from 'preact/hooks';
import { supabase, esAdmin } from './datos.js';
import { codigoObra } from './util.js';
import { useTeclas, Kbd } from './comun.jsx';

const DIAS = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'];
const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const suma = (f, n) => { const d = new Date(f + 'T12:00'); d.setDate(d.getDate() + n); return iso(d); };
export const lunesDe = (f) => { const d = new Date(f + 'T12:00'); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return iso(d); };
export const hoy = () => iso(new Date());
const diaTxt = (f) => { const d = new Date(f + 'T12:00'); return `${d.getDate()}/${d.getMonth() + 1}`; };
const corto = (n) => { const p = String(n || '').split(' '); return p[0] + (p[1] ? ' ' + p[1][0] + '.' : ''); };

// Para el inicio del panel: ¿hay algo planificado esta semana?
export async function hayPlanSemana() {
  const l = lunesDe(hoy());
  const r = await supabase.from('planificacion').select('id', { count: 'exact', head: true }).gte('fecha', l).lte('fecha', suma(l, 5));
  return !r.error && (r.count || 0) > 0;
}

const estrecho = () => matchMedia('(max-width: 900px)').matches;

export function Semana({ base, lunesRuta }) {
  const [lunes, setLunes] = useState(lunesRuta && /^\d{4}-\d{2}-\d{2}$/.test(lunesRuta) ? lunesDe(lunesRuta) : lunesDe(hoy()));
  const [filas, setFilas] = useState(null);
  const [aviso, setAviso] = useState('');
  const [busy, setBusy] = useState(false);
  const [elegir, setElegir] = useState(null);          // { obra, fecha } casilla abierta para elegir
  const [diaMovil, setDiaMovil] = useState(0);
  const [movil, setMovil] = useState(estrecho());
  const dias = useMemo(() => DIAS.map((_, i) => suma(lunes, i)), [lunes]);
  const obras = useMemo(() => base.obras.filter((o) => ['planificada', 'en_curso'].includes(o.estado)), [base]);
  const gente = useMemo(() => base.empleados.filter((e) => e.activo !== false && ['operario', 'jefe'].includes(e.rol))
    .sort((a, b) => ((a.orden_plan ?? 1e9) - (b.orden_plan ?? 1e9)) || String(a.nombre).localeCompare(String(b.nombre), 'es')), [base]);
  const nombre = (id) => (gente.find((e) => e.id === id) || base.empleados.find((e) => e.id === id) || {}).nombre || '—';

  const cargar = async () => {
    const r = await supabase.from('planificacion').select('id,obra_id,empleado_id,fecha').gte('fecha', lunes).lte('fecha', suma(lunes, 5));
    if (r.error) { setAviso('No se pudo cargar: ' + r.error.message); setFilas([]); return; }
    setFilas(r.data);
  };
  useEffect(() => { setFilas(null); cargar(); if (location.hash.startsWith('#/semana')) history.replaceState(null, '', '#/semana/' + lunes); }, [lunes]);
  useEffect(() => { const m = matchMedia('(max-width: 900px)'); const h = () => setMovil(m.matches); m.addEventListener('change', h); return () => m.removeEventListener('change', h); }, []);
  useTeclas({ arrowleft: () => setLunes(suma(lunes, -7)), arrowright: () => setLunes(suma(lunes, 7)), h: () => setLunes(lunesDe(hoy())), c: () => copiar() }, [lunes, busy]);

  const en = (obra, fecha) => (filas || []).filter((f) => f.obra_id === obra && f.fecha === fecha);
  const ocupados = (fecha) => new Set((filas || []).filter((f) => f.fecha === fecha).map((f) => f.empleado_id));
  const sinObra = (fecha) => gente.filter((e) => !ocupados(fecha).has(e.id));
  const obrasSin = (fecha) => obras.filter((o) => !en(o.id, fecha).length);

  const poner = async (obra, fecha, emp, quitarId) => {
    if (!esAdmin()) return;   // P1: sin administración, solo lectura
    if (busy || !emp) return;
    if (en(obra, fecha).some((f) => f.empleado_id === emp)) return;
    setBusy(true); setAviso('');
    // Mover = un solo update de la fila (obra y día); asignar = insert. Nunca dos pasos.
    const q = quitarId
      ? supabase.from('planificacion').update({ obra_id: obra, fecha }).eq('id', quitarId)
      : supabase.from('planificacion').insert({ obra_id: obra, empleado_id: emp, fecha });
    const r = await q.select('id,obra_id,empleado_id,fecha').single();
    if (r.error) setAviso('No se pudo asignar: ' + r.error.message);
    else setFilas((filas || []).filter((f) => f.id !== quitarId).concat(r.data));
    setBusy(false);
  };
  const quitar = async (id) => {
    if (!esAdmin()) return;   // P1: sin administración, solo lectura
    if (busy) return;
    setBusy(true);
    const r = await supabase.from('planificacion').delete().eq('id', id);
    if (r.error) setAviso('No se pudo quitar: ' + r.error.message); else setFilas((filas || []).filter((f) => f.id !== id));
    setBusy(false);
  };
  const copiar = async () => {
    if (!esAdmin()) return;
    if (busy) return;
    setBusy(true); setAviso('');
    const r = await supabase.rpc('planificacion_copiar_semana', { p_lunes: suma(lunes, -7) });
    setBusy(false);
    if (r.error) { setAviso('No se pudo copiar: ' + r.error.message); return; }
    const x = r.data || {};
    setAviso(x.origen ? `Copiadas ${x.copiadas} de ${x.origen} asignaciones de la semana anterior (las repetidas no se duplican).` : 'La semana anterior no tiene nada planificado.');
    cargar();
  };

  // arrastrar: { emp, desde } en dataTransfer
  const arrastra = (emp, desde) => (e) => { e.dataTransfer.setData('text/plain', JSON.stringify({ emp, desde: desde || null })); e.dataTransfer.effectAllowed = 'move'; };
  const suelta = (obra, fecha) => (e) => {
    e.preventDefault(); e.currentTarget.classList.remove('sobre');
    try { const d = JSON.parse(e.dataTransfer.getData('text/plain')); poner(obra, fecha, d.emp, d.desde); } catch (er) { /* nada */ }
  };
  const encima = (e) => { e.preventDefault(); e.currentTarget.classList.add('sobre'); };
  const fuera = (e) => e.currentTarget.classList.remove('sobre');

  const Celda = ({ o, fecha }) => (
    <td class={'sem-celda' + (en(o.id, fecha).length ? '' : ' vacia')} onDragOver={encima} onDragLeave={fuera} onDrop={suelta(o.id, fecha)}>
      {en(o.id, fecha).map((f) => (
        <span class="sem-chip" draggable={!movil && esAdmin()} onDragStart={arrastra(f.empleado_id, f.id)} key={f.id}>
          {corto(nombre(f.empleado_id))}
          <button class="sem-x escribe" title="Quitar" aria-label={'Quitar a ' + nombre(f.empleado_id)} onClick={() => quitar(f.id)}>×</button>
        </span>
      ))}
      <button class="sem-mas escribe" onClick={() => setElegir({ obra: o.id, fecha })} aria-label={'Añadir a ' + codigoObra(o) + ' el ' + diaTxt(fecha)}>+ Añadir</button>
    </td>
  );
  const vista = movil ? [dias[diaMovil]] : dias;
  const sinPlan = dias.map((d) => obrasSin(d).length);

  return (
    <div class="semana">
      <div class="cab">
        <h1>Semana</h1>
        <div class="segmentos">
          <button onClick={() => setLunes(suma(lunes, -7))} aria-label="Semana anterior">‹</button>
          <button onClick={() => setLunes(lunesDe(hoy()))}>Esta semana</button>
          <button onClick={() => setLunes(suma(lunes, 7))} aria-label="Semana siguiente">›</button>
        </div>
        <span class="sub">Del {diaTxt(dias[0])} al {diaTxt(dias[5])}</span>
        <button class="btn btn-sec escribe" onClick={copiar} disabled={busy}>Copiar semana anterior <Kbd>C</Kbd></button>
      </div>
      {aviso && <div class="aviso sin-red" role="status">{aviso}</div>}
      <div class="sem-avisos" role="status">
        {sinPlan.some((n) => n) ? <span class="chip chip-aviso">Obras sin nadie: {dias.map((d, i) => sinPlan[i] ? `${DIAS[i]} ${sinPlan[i]}` : null).filter(Boolean).join(' · ')}</span>
          : filas && <span class="chip">Todas las obras tienen a alguien toda la semana</span>}
        {filas && dias.some((d) => sinObra(d).length) && <span class="chip chip-aviso">Trabajadores sin obra: {dias.map((d, i) => sinObra(d).length ? `${DIAS[i]} ${sinObra(d).length}` : null).filter(Boolean).join(' · ')}</span>}
      </div>
      {movil && (
        <div class="segmentos sem-dias">
          {dias.map((d, i) => <button class={i === diaMovil ? 'on' : ''} onClick={() => setDiaMovil(i)}>{DIAS[i]} {diaTxt(d)}{sinPlan[i] ? ' •' : ''}</button>)}
        </div>
      )}
      {!filas ? <div class="vacio">Cargando…</div> : !obras.length ? <div class="vacio">No hay obras en marcha.</div> : (
        <div class="tabla-caja sem-caja">
          <table class="tabla sem-tabla">
            <thead><tr><th class="sem-obra">Obra</th>{vista.map((d) => { const i = dias.indexOf(d); return <th class={d === hoy() ? 'sem-hoy' : ''}>{DIAS[i]} {diaTxt(d)}{sinPlan[i] ? <span class="chip chip-aviso sem-n" title="Obras sin nadie">{sinPlan[i]}</span> : null}</th>; })}</tr></thead>
            <tbody>
              {obras.map((o) => (
                <tr key={o.id}>
                  <td class="sem-obra"><b>{codigoObra(o)}</b><div class="sub trunc">{o.nombre || o.cliente}{o.poblacion ? ' · ' + o.poblacion : ''}</div></td>
                  {vista.map((d) => <Celda o={o} fecha={d} />)}
                </tr>
              ))}
              <tr class="sem-libres">
                <td class="sem-obra"><b>Sin obra</b><div class="sub">{movil ? 'Toca «+ Añadir» en una obra' : 'Arrastra a una casilla'}</div></td>
                {vista.map((d) => <td>{sinObra(d).map((e) => <span class="sem-chip libre" draggable={!movil} onDragStart={arrastra(e.id)} key={e.id}>{corto(e.nombre)}</span>)}</td>)}
              </tr>
            </tbody>
          </table>
        </div>
      )}
      {elegir && <Elegir gente={gente} ocupados={ocupados(elegir.fecha)} ya={en(elegir.obra, elegir.fecha).map((f) => f.empleado_id)}
        titulo={`${codigoObra(obras.find((o) => o.id === elegir.obra))} · ${DIAS[dias.indexOf(elegir.fecha)]} ${diaTxt(elegir.fecha)}`}
        elegir={async (emp) => { await poner(elegir.obra, elegir.fecha, emp); }} cerrar={() => setElegir(null)} />}
    </div>
  );
}

function Elegir({ gente, ocupados, ya, titulo, elegir, cerrar }) {
  useEffect(() => { const k = (e) => e.key === 'Escape' && cerrar(); addEventListener('keydown', k); return () => removeEventListener('keydown', k); }, []);
  return (
    <div class="paleta-fondo" onClick={cerrar}>
      <div class="paleta sem-elegir" role="dialog" aria-modal="true" aria-label={'Elegir trabajador · ' + titulo} onClick={(e) => e.stopPropagation()}>
        <h2>{titulo}</h2>
        <ul>
          {gente.map((e) => (
            <li class={ya.includes(e.id) ? 'sel' : ''}>
              <button class="sem-opcion" disabled={ya.includes(e.id)} onClick={() => elegir(e.id)}>
                <span>{e.nombre}</span>
                <span class="sub">{ya.includes(e.id) ? 'ya está' : ocupados.has(e.id) ? 'en otra obra ese día' : 'libre'}</span>
              </button>
            </li>
          ))}
        </ul>
        <div class="acciones"><button class="btn btn-pri" onClick={cerrar}>Hecho</button></div>
      </div>
    </div>
  );
}
