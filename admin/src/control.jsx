// Control horario · cola de revisión de fichajes (E17, G_fichajes_geovalla).
// Lo que está dentro del radio de la obra con buena precisión se valida solo en el
// servidor; aquí llega lo dudoso. Aceptar o rechazar usa la RPC validar_fichaje
// (solo Administración; rechazar exige comentario). En bloque: una llamada por fichaje.
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { supabase } from './datos.js';
import { nombreObra, porId } from './util.js';
import { Dato, Kbd, Esqueleto, useTeclas, Dividido } from './comun.jsx';

export const MOTIVOS = {
  fuera_radio: 'Fuera del radio', sin_gps: 'Sin GPS', sin_obra: 'Sin obra', sin_conexion: 'Sin conexión (diferido)',
  mala_precision: 'GPS impreciso', por_otro: 'Fichado por otro',
};
export const hora = (t) => (t ? new Date(t).toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' }) : '—');
export const dia = (t) => (t ? new Date(t).toLocaleDateString('es-ES', { weekday: 'short', day: '2-digit', month: '2-digit' }) : '');
const metros = (m) => (m == null ? '' : m >= 1000 ? (m / 1000).toLocaleString('es-ES', { maximumFractionDigits: 1 }) + ' km' : m + ' m');
export const motivosDe = (f) => [f.geo_motivo, f.salida_geo_motivo].filter(Boolean);

// v_fichajes_revision (migración G). Mientras no esté aplicada, se lee de fichajes
// con el mismo contrato para poder trabajar (estado pendiente_validar).
export async function cargarCola(base) {
  const v = await supabase.from('v_fichajes_revision').select('*').order('entrada', { ascending: false }).limit(500);
  // validar_fichaje solo admite estado 'pendiente_validar': lo demás no se puede decidir aquí.
  if (!v.error) return v.data.filter((f) => f.estado === 'pendiente_validar');
  const r = await supabase.from('fichajes').select('*').eq('estado', 'pendiente_validar').order('entrada', { ascending: false }).limit(500);
  if (r.error) throw r.error;
  return r.data.map((f) => ({ ...f, nombre: (porId(base.empleados, f.empleado_id) || {}).nombre || '', obra: nombreObra(porId(base.obras, f.obra_id || f.geo_obra_id)) }));
}

// Aceptar o rechazar en bloque (Control horario y Bandeja): una llamada por fichaje; devuelve el resumen.
export async function validarFichajes(ids, validar, comentario) {
  let ok = 0; const fallos = [];
  for (const id of ids) {
    const r = await supabase.rpc('validar_fichaje', { p_id: id, p_validar: validar, p_comentario: comentario || null });
    if (r.error) fallos.push(r.error.message); else ok++;
  }
  return `${ok} ${validar ? 'aceptado' : 'rechazado'}${ok === 1 ? '' : 's'}.` + (fallos.length ? ` ${fallos.length} con error: ${fallos[0]}` : '');
}

export function ControlHorario({ base }) {
  const [filas, setFilas] = useState(null);
  const [motivo, setMotivo] = useState('');
  const [sel, setSel] = useState(null);
  const [marcados, setMarcados] = useState(new Set());
  const [coment, setComent] = useState('');
  const [aviso, setAviso] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirmar, setConfirmar] = useState(false);   // aceptar varios: segundo toque
  const cargar = async () => {
    try { const d = await cargarCola(base); setFilas(d); setSel((s) => (d.some((x) => x.id === s) ? s : (d[0] || {}).id || null)); }
    catch (e) { setAviso('No se pudo cargar: ' + e.message); setFilas([]); }
  };
  useEffect(() => { cargar(); }, []);

  const lista = useMemo(() => (filas || []).filter((f) => !motivo || motivosDe(f).includes(motivo)), [filas, motivo]);
  const cuenta = useMemo(() => { const c = {}; (filas || []).forEach((f) => motivosDe(f).forEach((m) => { c[m] = (c[m] || 0) + 1; })); return c; }, [filas]);
  const f = porId(lista, sel);
  const objetivo = marcados.size ? [...marcados] : f ? [f.id] : [];

  useEffect(() => { setConfirmar(false); }, [marcados, sel]);
  const marcar = (id) => setMarcados((m) => { const n = new Set(m); n.has(id) ? n.delete(id) : n.add(id); return n; });
  const todos = () => setMarcados((m) => (m.size === lista.length ? new Set() : new Set(lista.map((x) => x.id))));
  const mover = (d) => { const i = lista.findIndex((x) => x.id === sel); const n = lista[Math.max(0, Math.min(lista.length - 1, i + d))]; if (n) setSel(n.id); };

  const decidir = async (validar) => {
    if (!objetivo.length || busy) return;
    if (validar && objetivo.length > 1 && !confirmar) { setConfirmar(true); setAviso(`¿Aceptar ${objetivo.length} fichajes? Pulsa otra vez «Aceptar» (o A) para confirmar.`); return; }
    setConfirmar(false);
    if (!validar && !coment.trim()) { setAviso('Para rechazar hay que escribir el motivo.'); document.getElementById('ch-coment')?.focus(); return; }
    setBusy(true); setAviso('');
    const txt = await validarFichajes(objetivo, validar, coment.trim());
    setBusy(false); setComent(''); setMarcados(new Set());
    setAviso(txt);
    await cargar();
  };
  useTeclas({ arrowdown: () => mover(1), j: () => mover(1), arrowup: () => mover(-1), k: () => mover(-1), ' ': () => sel && marcar(sel), a: () => decidir(true), r: () => decidir(false) }, [lista, sel, marcados, coment, busy, confirmar]);

  return (
    <>
      <header class="cab">
        <h1>Control horario</h1>
        <PestanasControl vista="" />
        <span class="sub">Fichajes a revisar. Lo de dentro del radio con buen GPS se valida solo.</span>
      </header>
      <div class="filtros">
        <div class="segmentos" role="group" aria-label="Motivo">
          <button class={!motivo ? 'on' : ''} onClick={() => setMotivo('')}>Todos · {(filas || []).length}</button>
          {Object.entries(MOTIVOS).filter(([k]) => cuenta[k]).map(([k, t]) => <button class={motivo === k ? 'on' : ''} onClick={() => setMotivo(k)}>{t} · {cuenta[k]}</button>)}
        </div>
        <span class="ayuda"><Kbd>↑</Kbd><Kbd>↓</Kbd> mover · <Kbd>Espacio</Kbd> marcar · <Kbd>A</Kbd> aceptar · <Kbd>R</Kbd> rechazar</span>
      </div>
      {aviso && <div class="aviso" role="status">{aviso}</div>}
      <Dividido>
        {!filas ? <Esqueleto /> : !lista.length ? <div class="vacio">Nada que revisar. Los fichajes dudosos aparecerán aquí.</div> : (
          <div class="tabla-caja">
            <table class="tabla">
              <thead><tr>
                <th class="c-check"><input type="checkbox" aria-label="Marcar todos" checked={marcados.size === lista.length} onChange={todos} /></th>
                <th>Persona</th><th class="c-fecha">Día</th><th class="c-hora">Entrada</th><th class="c-hora">Salida</th><th>Obra</th><th class="c-media">Motivo</th>
              </tr></thead>
              <tbody>
                {lista.map((x) => (
                  <tr key={x.id} class={x.id === sel ? 'sel' : ''} onClick={() => setSel(x.id)}>
                    <td class="c-check" onClick={(e) => e.stopPropagation()}><input type="checkbox" aria-label={'Marcar ' + x.nombre} checked={marcados.has(x.id)} onChange={() => marcar(x.id)} /></td>
                    <td class="trunc">{x.nombre}</td><td class="c-fecha">{dia(x.entrada)}</td><td class="c-hora">{hora(x.entrada)}</td><td class="c-hora">{hora(x.salida)}</td>
                    <td class="trunc">{x.obra || <span class="falta">Sin obra</span>}</td>
                    <td class="c-media">{motivosDe(x).map((m) => <span class="chip chip-aviso">{MOTIVOS[m] || m}</span>)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div class="pie">{marcados.size ? `${marcados.size} marcados: las acciones se aplican a todos` : 'Marca varios para decidir en bloque'}</div>
          </div>
        )}
        <aside class="detalle">
          {f ? <Ficha key={f.id} f={f} base={base}>{objetivo.length > 0 && (
            <div class="acciones-bloque">
              <label class="campo"><span class="etq">Comentario {objetivo.length > 1 ? `(para los ${objetivo.length})` : ''} · obligatorio para rechazar</span>
                <input id="ch-coment" value={coment} onInput={(e) => setComent(e.target.value)} placeholder="P. ej. «estaba en el almacén, confirmado por el encargado»" /></label>
              <div class="acciones">
                <button class="btn btn-pri" disabled={busy} onClick={() => decidir(true)}>{confirmar ? `Confirmar: aceptar ${objetivo.length}` : `Aceptar${objetivo.length > 1 ? ' ' + objetivo.length : ''}`} <Kbd>A</Kbd></button>
                <button class="btn btn-sec" disabled={busy} onClick={() => decidir(false)}>Rechazar{objetivo.length > 1 ? ` ${objetivo.length}` : ''} <Kbd>R</Kbd></button>
              </div>
            </div>
          )}</Ficha> : <div class="vacio">Elige un fichaje.</div>}
        </aside>
      </Dividido>
    </>
  );
}

export const PestanasControl = ({ vista }) => (
  <nav class="pestanas">
    <a href="#/control" class={vista !== 'registro' ? 'on' : ''}>Fichajes a revisar</a>
    <a href="#/control/registro" class={vista === 'registro' ? 'on' : ''}>Registro de jornada</a>
  </nav>
);

function Ficha({ f, base, children }) {
  const o = porId(base.obras, f.obra_id || f.geo_obra_id);
  return (
    <div class="ficha">
      <span class="etq">{dia(f.entrada)}</span>
      <div class="importe-grande">{hora(f.entrada)} – {hora(f.salida)}</div>
      <div class="concepto">{f.nombre}</div>
      <div class="datos">
        <Dato k="Obra">{f.obra || nombreObra(o) || 'Sin obra'}</Dato>
        <Dato k="Motivo">{motivosDe(f).map((m) => MOTIVOS[m] || m).join(' · ')}</Dato>
        <Dato k="Distancia entrada">{metros(f.distancia_m) || '—'}</Dato>
        <Dato k="Distancia salida">{metros(f.salida_distancia_m) || '—'}</Dato>
        <Dato k="Precisión GPS">{f.precision_m != null ? '±' + f.precision_m + ' m' : '—'}</Dato>
        <Dato k="Sin conexión">{f.diferido || f.salida_diferida ? 'Sí (enviado después)' : 'No'}</Dato>
      </div>
      {children}
      <Mapa f={f} o={o} />
    </div>
  );
}

// Mapa: el mismo Leaflet autoalojado de la app (/vendor/leaflet), cargado al abrir.
let leaflet = null;
const cargarLeaflet = () => (window.L ? Promise.resolve(window.L) : leaflet || (leaflet = new Promise((ok, mal) => {
  const css = document.createElement('link'); css.rel = 'stylesheet'; css.href = '/vendor/leaflet/leaflet.css'; document.head.appendChild(css);
  const s = document.createElement('script'); s.src = '/vendor/leaflet/leaflet.js'; s.onload = () => ok(window.L); s.onerror = () => { leaflet = null; mal(new Error('sin mapa')); };
  document.head.appendChild(s);
})));

function Mapa({ f, o }) {
  const ref = useRef();
  const [txt, setTxt] = useState('');
  useEffect(() => {
    let mapa = null, vivo = true;
    (async () => {
      const r = await supabase.from('fichajes').select('lat,lng,salida_lat,salida_lng').eq('id', f.id).maybeSingle();
      const p = r.data || {};
      const pts = [];
      if (o && o.lat != null) pts.push(['obra', o.lat, o.lng]);
      if (p.lat != null) pts.push(['entrada', p.lat, p.lng]);
      if (p.salida_lat != null) pts.push(['salida', p.salida_lat, p.salida_lng]);
      if (!pts.some((x) => x[0] !== 'obra')) { setTxt(o && o.lat != null ? 'El fichaje no tiene posición (sin GPS).' : 'Ni el fichaje ni la obra tienen posición.'); if (!pts.length) return; }
      let L; try { L = await cargarLeaflet(); } catch (e) { setTxt('No se pudo cargar el mapa.'); return; }
      if (!vivo || !ref.current) return;
      L.Icon.Default.imagePath = '/vendor/leaflet/images/';
      mapa = L.map(ref.current);
      // Satélite (ortofoto PNOA del IGN) por defecto: se ve si el fichaje cae en la obra; callejero para orientarse.
      const capas = {
        'Satélite': L.tileLayer('https://www.ign.es/wmts/pnoa-ma?service=WMTS&request=GetTile&version=1.0.0&format=image/jpeg&layer=OI.OrthoimageCoverage&style=default&tilematrixset=GoogleMapsCompatible&tilematrix={z}&tilerow={y}&tilecol={x}', { maxZoom: 20, maxNativeZoom: 19, attribution: 'PNOA © IGN' }),
        Mapa: L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© OpenStreetMap' }),
      };
      capas['Satélite'].addTo(mapa);
      L.control.layers(capas, null, { position: 'topright', collapsed: false }).addTo(mapa);
      if (o && o.lat != null) L.circle([o.lat, o.lng], { radius: o.radio_m || 100, color: '#1A1A1A', weight: 1, fillColor: '#FABF10', fillOpacity: 0.18 }).addTo(mapa).bindTooltip(nombreObra(o) + ' · radio ' + (o.radio_m || 100) + ' m');
      pts.filter((x) => x[0] !== 'obra').forEach(([t, la, ln]) => L.circleMarker([la, ln], { radius: 8, color: '#fff', weight: 2, fillColor: t === 'entrada' ? '#1A1A1A' : '#7D5410', fillOpacity: 1 }).addTo(mapa).bindTooltip(t));
      const b = pts.map((x) => [x[1], x[2]]);
      b.length > 1 ? mapa.fitBounds(b, { padding: [30, 30], maxZoom: 17 }) : mapa.setView(b[0], 16);
    })();
    return () => { vivo = false; if (mapa) mapa.remove(); };
  }, [f.id]);
  return <>{txt && <div class="sub">{txt}</div>}<div class="mapa" ref={ref} role="img" aria-label="Mapa del fichaje frente al radio de la obra" /></>;
}
