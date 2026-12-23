// Comercial · piezas comunes a las dos empresas (comercial.jsx y comercial-bensol.jsx). Todo filtra por la marca activa.
import { useEffect, useRef, useState } from 'preact/hooks';
import { supabase, leer, leerTodo, marcaActiva, puede } from './datos.js';
import { fecha } from './util.js';
import { Esqueleto } from './comun.jsx';

export const msg = (e) => (e && e.message) || String(e);
export const fechaHora = (t) => (t ? new Date(t).toLocaleString('es-ES', { day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit' }) : '—');
export const tel = (t) => (t ? <a href={`tel:${t.replace(/\s/g, '')}`}>{t}</a> : '—');

// Escritura con comprobación: si RLS no deja, no vuelve ninguna fila y es un error, no un «hecho».
export async function actualizar(tabla, id, cambios) {
  const r = await leer(supabase.from(tabla).update(cambios).eq('id', id).eq('marca', marcaActiva()).select('id'));
  if (!r.length) throw new Error('No se guardó: sin permiso o el registro ya no existe.');
}

// Bajas RGPD (A7): teléfonos y correos excluidos (crm_exclusiones, normalizados por la base). Quien está aquí no recibe
// comunicaciones comerciales: se marca «Baja» y se quitan los enlaces de llamar y escribir, salvo en una oportunidad
// abierta que pidió la propia persona (Ficha, «pidio»).
export const cargarExclusiones = () => leerTodo(() => supabase.from('crm_exclusiones').select('id,email_norm,telefono_norm,empresa,motivo,canal,at').eq('marca', marcaActiva()).order('at', { ascending: false }).order('id'));
export const juegoBajas = (exc) => new Set((exc || []).flatMap((x) => [x.email_norm && 'e:' + x.email_norm, x.telefono_norm && 't:' + x.telefono_norm]).filter(Boolean));
export const deBaja = (bajas, x) => !!x && ((!!x.email_norm && bajas.has('e:' + x.email_norm)) || (!!x.telefono_norm && bajas.has('t:' + x.telefono_norm)));
// Las bajas solo con nombre las pasa la base a la ficha de la empresa (oposicion = 'opuesto')
export const OPOSICION = { sin_verificar: 'Publicidad: sin comprobar', verificada: 'Comprobado: admite publicidad', opuesto: 'Se opone a la publicidad' };


// ---------- Diálogo (motivo de pérdida, fecha de visita, nueva oportunidad, confirmaciones) ----------
export function Dialogo({ titulo, cerrar, children }) {
  const ref = useRef();
  useEffect(() => { const c = ref.current && ref.current.querySelector('input,select,textarea,button'); if (c) c.focus(); }, []);
  return (
    <div class="paleta-fondo" onClick={cerrar}>
      <div ref={ref} class="paleta dialogo" role="dialog" aria-modal="true" aria-label={titulo} onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.key === 'Escape' && cerrar()}>
        <div class="visor-cab"><h2>{titulo}</h2></div>
        <div class="dialogo-cuerpo">{children}</div>
      </div>
    </div>
  );
}


// ---------- 7. Bajas RGPD (crm_exclusiones, A7) ----------
// Lista de teléfonos y correos excluidos de toda comunicación comercial de Marès y alta manual. La base normaliza el
// dato (mismo criterio que los contactos) y marca la baja en los contactos con ese teléfono o correo (también en los
// que se creen después). Regla única (S10, etapa215): si la propia persona vuelve a pedir (web, llamada IA o correo) se
// crea o actualiza la oportunidad con el aviso «ha vuelto a pedir»; el contacto sigue de baja para campañas.
export function Bajas({ motivos, elegibles = motivos, texto, quien }) {
  const vacio = { email: '', telefono: '', empresa: '', motivo: 'baja', canal: 'manual' };
  const [exc, setExc] = useState(null);
  const [f, setF] = useState(vacio);
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [aviso, setAviso] = useState('');
  const crea = puede('comercial', 'crear');
  const cargar = () => cargarExclusiones().then(setExc).catch((e) => setError(msg(e)));
  useEffect(() => { cargar(); }, []);
  const p = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const listo = !!(f.email.trim() || f.telefono.trim() || f.empresa.trim().length >= 4) && (!f.email.trim() || /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(f.email.trim()))
    && (!f.telefono.trim() || f.telefono.replace(/\D/g, '').length >= 6);
  const guardar = async (e) => {
    e.preventDefault();
    if (!listo || !crea) return;
    setBusy(true); setError(''); setAviso('');
    try {
      await leer(supabase.from('crm_exclusiones').insert({ marca: marcaActiva(), email_norm: f.email.trim() || null, telefono_norm: f.telefono.trim() || null,
        empresa: f.empresa.trim() || null, motivo: f.motivo, canal: f.canal.trim() || 'manual' }).select('id'));
      setAviso('Baja registrada: queda excluido de llamadas y correos comerciales.'); setF(vacio); await cargar();
    } catch (x) { setError(msg(x)); }
    setBusy(false);
  };
  const t = q.trim().toLowerCase();
  const filas = (exc || []).filter((x) => !t || `${x.email_norm || ''} ${x.telefono_norm || ''} ${x.empresa || ''}`.toLowerCase().includes(t));
  return (
    <>
      <header class="cab"><div><h1>Bajas RGPD</h1><span class="sub">{texto}</span></div></header>
      {crea && <form class="form-gasto" onSubmit={guardar} aria-label="Nueva baja">
        <label class="campo"><span class="etq">Correo</span><input type="email" value={f.email} onInput={p('email')} /></label>
        <label class="campo"><span class="etq">Teléfono</span><input type="tel" value={f.telefono} onInput={p('telefono')} /></label>
        <label class="campo"><span class="etq">{quien}</span><input value={f.empresa} maxLength={200} onInput={p('empresa')} /></label>
        <label class="campo"><span class="etq">Motivo</span><select value={f.motivo} onChange={p('motivo')}>{Object.entries(elegibles).map(([k, x]) => <option value={k}>{x}</option>)}</select></label>
        <label class="campo"><span class="etq">Canal</span><input value={f.canal} maxLength={40} onInput={p('canal')} placeholder="teléfono, correo, carta…" /></label>
        <div class="acciones"><button class="btn btn-pri" disabled={busy || !listo}>{busy ? 'Guardando…' : 'Dar de baja'}</button></div>
      </form>}
      {crea && <p class="sub">Basta con un dato. Si solo pones el nombre, tiene que ser el mismo que en la ficha.</p>}
      {error && <div class="aviso aviso-error" role="alert">{error}</div>}
      {aviso && <div class="aviso aviso-ok" role="status">{aviso}</div>}
      <div class="filtros"><input class="buscar" type="search" placeholder="Buscar correo, teléfono o nombre" aria-label="Buscar" value={q} onInput={(e) => setQ(e.target.value)} /></div>
      {exc === null ? <Esqueleto n={6} /> : filas.length ? <div class="tabla-scroll"><table class="mini tabla-gastos">
        <thead><tr><th>Fecha</th><th>Correo</th><th>Teléfono</th><th>{quien}</th><th>Motivo</th><th>Canal</th></tr></thead>
        <tbody>{filas.map((x) => <tr><td>{fecha(x.at)}</td><td>{x.email_norm || '—'}</td><td>{x.telefono_norm || '—'}</td><td>{x.empresa || '—'}</td>
          <td><span class="chip chip-ko">{(motivos[x.motivo] || x.motivo).split(' (')[0]}</span></td><td>{x.canal || '—'}</td></tr>)}</tbody>
      </table></div> : <p class="sub">{exc.length ? 'Ninguna baja con esa búsqueda.' : 'Sin bajas registradas.'}</p>}
      <p class="sub">{exc ? `${filas.length} de ${exc.length}` : ''}</p>
    </>
  );
}
