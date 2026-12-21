// Comercial · CRM de Marès Fachadas (MAR-SIS-MEM-001 §2, iteración I2): bandeja de entradas, embudo,
// ficha de oportunidad y administradores. Solo se abre con la marca activa MARES (app.jsx).
// Datos: tablas crm_* de etapa193. RLS manda (d11_marca + private.puede('comercial', acción, marca));
// aquí, además, toda lectura filtra por la marca activa y toda alta la lleva explícita.
// Lo que hace la base sola (no se repite aquí): código MAR-OP-AA-NNN, sellos por etapa, plazo de presupuesto
// (visita + 5 días laborables) y la actividad «cambio_etapa» al cambiar de etapa.
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { supabase, leer, leerTodo, marcaActiva, puede } from './datos.js';
import { eur, fecha, hoyIso } from './util.js';
import { Dato, Dividido, Esqueleto, Estado, Kpi } from './comun.jsx';
import { TablaPro } from './tablapro.jsx';

export const ETAPAS = [['nuevo', 'Nuevo'], ['contactado', 'Contactado'], ['visita_agendada', 'Visita agendada'], ['visitado', 'Visitado'],
  ['presupuesto_enviado', 'Presupuesto enviado'], ['ganado', 'Ganado'], ['perdido', 'Perdido']];
const ETAPA = Object.fromEntries(ETAPAS);
const TONO = { nuevo: 'in', contactado: 'av', visita_agendada: 'av', visitado: 'av', presupuesto_enviado: 'av', ganado: 'ok', perdido: 'gr' };
const ORIGENES = { web: 'Web', email: 'Correo', llamada_ia: 'Llamada IA', instagram: 'Instagram', carta: 'Carta', crm: 'CRM', referido: 'Referido', otro: 'Otro' };
const SEGMENTOS = { administrador: 'Administrador', gestora: 'Gestora', inmueble: 'Inmueble', tecnico: 'Técnico IEE', otro: 'Otro' };
const ESTADOS_EMP = { sin_contactar: 'Sin contactar', contactado: 'Contactado', interesado: 'Interesado', colaborador: 'Colaborador', descartado: 'Descartado' };
const TONO_EMP = { sin_contactar: 'gr', contactado: 'av', interesado: 'in', colaborador: 'ok', descartado: 'gr' };
const PRIORIDADES = { alta: 'Alta', media: 'Media', baja: 'Baja' };
const ACTIVIDADES = { nota: 'Nota', llamada: 'Llamada', email: 'Correo', whatsapp: 'WhatsApp', visita: 'Visita', cambio_etapa: 'Cambio de etapa', sistema: 'Sistema' };
const MOTIVOS = ['Precio', 'No le interesa', 'Ya tiene empresa', 'No contesta', 'Fuera de zona', 'Duplicada', 'Otro'];
const msg = (e) => (e && e.message) || String(e);
const H24 = 24 * 3600 * 1000;

const SEL_OP = '*, empresa:crm_empresas(id,nombre), contacto:crm_contactos(id,nombre,telefono,email,baja_at)';
const cargarOps = () => leerTodo(() => supabase.from('crm_oportunidades').select(SEL_OP).eq('marca', marcaActiva()).order('creado_en', { ascending: false }).order('id'));
const cargarEmpresas = () => leerTodo(() => supabase.from('crm_empresas').select('id,nombre,segmento,telefono,email,web,municipio,n_comunidades,prioridad,estado,proximo_seguimiento,notas').eq('marca', marcaActiva()).order('nombre').order('id'));

// Vencida: «nuevo» sin contactar más de 24 h, o presupuesto fuera de plazo tras agendar o hacer la visita.
export const vencida = (o, ahora = Date.now()) => (o.etapa === 'nuevo' && ahora - new Date(o.creado_en).getTime() > H24)
  || (['visita_agendada', 'visitado'].includes(o.etapa) && !!o.presupuesto_limite && o.presupuesto_limite < hoyIso());
const fechaHora = (t) => (t ? new Date(t).toLocaleString('es-ES', { day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit' }) : '—');
const aLocal = (t) => { if (!t) return ''; const d = new Date(t); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 16); };
const deLocal = (v) => (v ? new Date(v).toISOString() : null);
const hace = (t) => { const h = Math.floor((Date.now() - new Date(t).getTime()) / 3600000); return h < 1 ? 'hace menos de 1 h' : h < 48 ? `hace ${h} h` : `hace ${Math.floor(h / 24)} días`; };
const nombreOp = (o) => o.titulo || o.direccion || 'Sin título';
const tel = (t) => (t ? <a href={`tel:${t.replace(/\s/g, '')}`}>{t}</a> : '—');

// Enlace prellenado de Google Calendar (I2; la API llega en I3). Visita de 60 min.
export const urlCalendar = (o) => {
  const ini = new Date(o.visita_at), fin = new Date(ini.getTime() + 3600000);
  const f = (d) => d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  const p = new URLSearchParams({ action: 'TEMPLATE', text: `Visita Marès · ${nombreOp(o)}`, dates: `${f(ini)}/${f(fin)}`,
    details: [o.codigo, o.contacto && o.contacto.nombre, o.contacto && o.contacto.telefono, `${location.origin}/admin/#/comercial/oportunidad/${o.id}`].filter(Boolean).join('\n'),
    location: [o.direccion, o.municipio].filter(Boolean).join(', ') });
  return `https://calendar.google.com/calendar/render?${p}`;
};

// Escritura con comprobación: si RLS no deja, no vuelve ninguna fila y es un error, no un «hecho».
async function actualizar(tabla, id, cambios) {
  const r = await leer(supabase.from(tabla).update(cambios).eq('id', id).eq('marca', marcaActiva()).select('id'));
  if (!r.length) throw new Error('No se guardó: sin permiso o el registro ya no existe.');
}
const moverEtapa = (o, etapa, extra = {}) => actualizar('crm_oportunidades', o.id, { etapa, ...extra });

export function Comercial({ vista, foco }) {
  return vista === 'embudo' ? <Embudo />
    : vista === 'oportunidad' ? <Ficha key={foco} id={foco} />
    : vista === 'administradores' ? <Administradores foco={foco} />
    : <Bandeja />;
}

// ---------- Diálogo (motivo de pérdida, fecha de visita, nueva oportunidad, confirmaciones) ----------
function Dialogo({ titulo, cerrar, children }) {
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

// Cambio de etapa: «perdido» pide motivo (obligatorio) y «visita agendada», fecha y hora. El resto, directo.
export const pideDatos = (etapa) => etapa === 'perdido' || etapa === 'visita_agendada';
function DialogoEtapa({ op, etapa, hecho, cerrar }) {
  const [motivo, setMotivo] = useState('');
  const [otro, setOtro] = useState('');
  const [cuando, setCuando] = useState(aLocal(op.visita_at));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const texto = motivo === 'Otro' ? otro.trim() : motivo;
  const listo = etapa === 'perdido' ? !!texto : !!cuando;
  const guardar = async (e) => {
    e.preventDefault();
    if (!listo) return;
    setBusy(true); setError('');
    try { await moverEtapa(op, etapa, etapa === 'perdido' ? { motivo_perdida: texto } : { visita_at: deLocal(cuando) }); hecho(); }
    catch (x) { setError(msg(x)); setBusy(false); }
  };
  return (
    <Dialogo titulo={`${op.codigo || ''} → ${ETAPA[etapa]}`} cerrar={cerrar}>
      <form onSubmit={guardar}>
        <p class="sub">{nombreOp(op)}</p>
        {etapa === 'perdido' ? <>
          <label class="campo"><span class="etq">Motivo (obligatorio)</span>
            <select value={motivo} required onChange={(e) => setMotivo(e.target.value)}><option value="">Elige el motivo…</option>{MOTIVOS.map((m) => <option>{m}</option>)}</select></label>
          {motivo === 'Otro' && <label class="campo"><span class="etq">¿Cuál?</span><input value={otro} required maxLength={200} onInput={(e) => setOtro(e.target.value)} /></label>}
        </> : <label class="campo"><span class="etq">Día y hora de la visita</span><input type="datetime-local" required value={cuando} onInput={(e) => setCuando(e.target.value)} /></label>}
        {error && <div class="aviso aviso-error" role="alert">{error}</div>}
        <div class="acciones"><button class="btn btn-pri" disabled={busy || !listo}>{busy ? 'Guardando…' : etapa === 'perdido' ? 'Descartar' : 'Agendar visita'}</button>
          <button type="button" class="btn btn-sec" onClick={cerrar}>Cancelar</button></div>
      </form>
    </Dialogo>
  );
}

// Selector de administrador con búsqueda (crm_empresas de la marca activa)
function BuscarEmpresa({ empresas, valor, poner, disabled }) {
  const [q, setQ] = useState('');
  const [abierto, setAbierto] = useState(false);
  const actual = (empresas || []).find((e) => e.id === valor);
  const norm = (t) => (t || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  const res = useMemo(() => { const t = norm(q); return (empresas || []).filter((e) => !t || norm(`${e.nombre} ${e.municipio || ''}`).includes(t)).slice(0, 12); }, [q, empresas]);
  return (
    <div class="buscar-emp">
      <input type="search" role="combobox" aria-expanded={abierto} aria-label="Administrador" disabled={disabled} placeholder={actual ? actual.nombre : 'Buscar administrador…'}
        value={q} onFocus={() => setAbierto(true)} onBlur={() => setTimeout(() => setAbierto(false), 150)} onInput={(e) => { setQ(e.target.value); setAbierto(true); }} />
      {abierto && <ul role="listbox">
        {valor && <li role="option" onMouseDown={() => { poner(null); setQ(''); }}><i>Quitar administrador</i></li>}
        {res.map((e) => <li role="option" aria-selected={e.id === valor} onMouseDown={() => { poner(e.id); setQ(''); }}>{e.nombre}<span class="sub"> {[SEGMENTOS[e.segmento], e.municipio].filter(Boolean).join(' · ')}</span></li>)}
        {!res.length && <li class="sub">Sin resultados.</li>}
      </ul>}
      {actual && <div class="sub">Elegido: <a href={`#/comercial/administradores/${actual.id}`}>{actual.nombre}</a></div>}
    </div>
  );
}

// ---------- Nueva oportunidad ----------
function NuevaOportunidad({ cerrar }) {
  const [f, setF] = useState({ origen: '', titulo: '', direccion: '', municipio: '', nombre: '', telefono: '', email: '', empresa_id: null, importe_estimado: '' });
  const [empresas, setEmpresas] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => { cargarEmpresas().then(setEmpresas).catch(() => setEmpresas([])); }, []);
  const p = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const listo = f.origen && f.direccion.trim();
  const crear = async (e) => {
    e.preventDefault();
    if (!listo) return;
    setBusy(true); setError('');
    const marca = marcaActiva();
    let contacto = null;
    try {
      if (f.nombre.trim() || f.telefono.trim() || f.email.trim()) {
        [contacto] = await leer(supabase.from('crm_contactos').insert({ marca, empresa_id: f.empresa_id, nombre: f.nombre.trim() || null, telefono: f.telefono.trim() || null, email: f.email.trim() || null }).select('id'));
      }
      const [op] = await leer(supabase.from('crm_oportunidades').insert({
        marca, origen: f.origen, titulo: f.titulo.trim() || null, direccion: f.direccion.trim(), municipio: f.municipio.trim() || null,
        empresa_id: f.empresa_id, contacto_id: contacto ? contacto.id : null, importe_estimado: f.importe_estimado === '' ? null : Number(f.importe_estimado),
      }).select('id'));
      location.hash = `#/comercial/oportunidad/${op.id}`;
      cerrar();
    } catch (x) {
      if (contacto) await supabase.from('crm_contactos').delete().eq('id', contacto.id).eq('marca', marca);   // sin contactos sueltos
      setError(msg(x)); setBusy(false);
    }
  };
  return (
    <Dialogo titulo="Nueva oportunidad" cerrar={cerrar}>
      <form onSubmit={crear} class="form-op">
        <label class="campo"><span class="etq">Origen</span><select required value={f.origen} onChange={p('origen')}><option value="">Elige el origen…</option>{Object.entries(ORIGENES).map(([k, t]) => <option value={k}>{t}</option>)}</select></label>
        <label class="campo"><span class="etq">Dirección del edificio</span><input required value={f.direccion} onInput={p('direccion')} placeholder="Calle, número" /></label>
        <div class="dos"><label class="campo"><span class="etq">Municipio</span><input value={f.municipio} onInput={p('municipio')} /></label>
          <label class="campo"><span class="etq">Importe estimado (€)</span><input type="number" min="0" step="100" value={f.importe_estimado} onInput={p('importe_estimado')} /></label></div>
        <label class="campo"><span class="etq">Título (opcional)</span><input value={f.titulo} onInput={p('titulo')} placeholder="p. ej. Fachada CP Calle Mayor 3" /></label>
        <fieldset class="grupo-campos"><legend>Contacto</legend>
          <label class="campo"><span class="etq">Nombre</span><input value={f.nombre} onInput={p('nombre')} /></label>
          <div class="dos"><label class="campo"><span class="etq">Teléfono</span><input type="tel" value={f.telefono} onInput={p('telefono')} /></label>
            <label class="campo"><span class="etq">Correo</span><input type="email" value={f.email} onInput={p('email')} /></label></div>
        </fieldset>
        <div class="campo"><span class="etq">Administrador (opcional)</span><BuscarEmpresa empresas={empresas} valor={f.empresa_id} poner={(id) => setF({ ...f, empresa_id: id })} /></div>
        {error && <div class="aviso aviso-error" role="alert">{error}</div>}
        <div class="acciones"><button class="btn btn-pri" disabled={busy || !listo}>{busy ? 'Creando…' : 'Crear y abrir la ficha'}</button><button type="button" class="btn btn-sec" onClick={cerrar}>Cancelar</button></div>
      </form>
    </Dialogo>
  );
}

// ---------- 1. Bandeja de entradas ----------
function Bandeja() {
  const [ops, setOps] = useState(null);
  const [sel, setSel] = useState(null);
  const [error, setError] = useState('');
  const [aviso, setAviso] = useState('');
  const [dialogo, setDialogo] = useState(null);   // { op, etapa } | 'nueva'
  const [busy, setBusy] = useState(false);
  const cargar = () => cargarOps().then(setOps).catch((e) => setError(msg(e)));
  useEffect(() => { cargar(); }, []);
  const filas = useMemo(() => ops && ops.filter((o) => o.etapa === 'nuevo' || vencida(o))
    .sort((a, b) => (vencida(b) - vencida(a)) || String(a.creado_en).localeCompare(String(b.creado_en))), [ops]);
  const o = filas && filas.find((x) => x.id === sel);
  const edita = puede('comercial', 'editar');
  const contactado = async () => {
    setBusy(true); setError('');
    try { await moverEtapa(o, 'contactado'); setAviso(`${o.codigo} pasa a «contactado».`); await cargar(); } catch (e) { setError(msg(e)); }
    setBusy(false);
  };
  const nV = filas ? filas.filter((x) => vencida(x)).length : 0;
  return (
    <>
      <header class="cab">
        <div><h1>Bandeja de entradas</h1><span class="sub">Oportunidades nuevas y vencidas (sin contactar en 24 h o presupuesto fuera de plazo)</span></div>
        {puede('comercial', 'crear') && <button class="btn btn-pri" onClick={() => setDialogo('nueva')}>Nueva oportunidad</button>}
      </header>
      {filas && <div class="tarjetas tarjetas-com">
        <Kpi e="En la bandeja" v={filas.length} />
        <Kpi e="Vencidas" v={nV} aviso={nV > 0} nota={nV ? 'atender primero' : 'al día'} />
        <Kpi e="Nuevas hoy" v={filas.filter((x) => String(x.creado_en).slice(0, 10) === hoyIso()).length} />
      </div>}
      {error && <div class="aviso aviso-error" role="alert">{error}</div>}
      {aviso && <div class="aviso aviso-ok" role="status">{aviso}</div>}
      <Dividido>
        <TablaPro id="crm-bandeja" filas={filas} sel={sel} onSel={setSel} vacio="Bandeja al día: no hay oportunidades nuevas ni vencidas."
          pie={filas && `${filas.length} ${filas.length === 1 ? 'oportunidad' : 'oportunidades'}`}
          cols={[
            { id: 'estado', t: 'Estado', f: (x) => (vencida(x) ? <Estado tono="ko">Vencida</Estado> : <Estado tono="in">Nueva</Estado>), v: (x) => (vencida(x) ? 'Vencida' : 'Nueva'), cls: 'c-gasto', agrupar: true },
            { id: 'codigo', t: 'Código', f: (x) => x.codigo, v: (x) => x.codigo, cls: 'c-cod' },
            { id: 'titulo', t: 'Edificio', f: (x) => <div class="trunc" title={nombreOp(x)}>{nombreOp(x)}</div>, v: nombreOp },
            { id: 'municipio', t: 'Municipio', f: (x) => x.municipio, v: (x) => x.municipio, cls: 'c-numero', agrupar: true, oculta: true },
            { id: 'origen', t: 'Origen', f: (x) => ORIGENES[x.origen], v: (x) => ORIGENES[x.origen], cls: 'c-numero', agrupar: true, oculta: true },
            { id: 'contacto', t: 'Contacto', f: (x) => <div class="trunc">{(x.contacto && x.contacto.nombre) || '—'}</div>, v: (x) => x.contacto && x.contacto.nombre, cls: 'c-media' },
            { id: 'telefono', t: 'Teléfono', f: (x) => x.contacto && x.contacto.telefono, v: (x) => x.contacto && x.contacto.telefono, cls: 'c-numero', oculta: true },
            { id: 'etapa', t: 'Etapa', f: (x) => ETAPA[x.etapa], v: (x) => ETAPA[x.etapa], cls: 'c-media', oculta: true },
            { id: 'entrada', t: 'Entrada', f: (x) => <span title={fechaHora(x.creado_en)}>{hace(x.creado_en)}</span>, v: (x) => x.creado_en, cls: 'c-numero' },
          ]} />
        <aside class="detalle" aria-label="Oportunidad seleccionada">
          {!o ? <p class="sub">Elige una oportunidad de la lista (↑ ↓) para atenderla.</p> : <>
            <span class="etq">{o.codigo} · {ORIGENES[o.origen]}</span>
            <div class="concepto">{nombreOp(o)}</div>
            <div class="sub">{[o.direccion, o.municipio].filter(Boolean).join(', ')}</div>
            <div class="datos">
              <Dato k="Contacto">{o.contacto && o.contacto.nombre}</Dato>
              <Dato k="Teléfono">{tel(o.contacto && o.contacto.telefono)}</Dato>
              <Dato k="Correo">{o.contacto && o.contacto.email}</Dato>
              <Dato k="Administrador">{o.empresa && o.empresa.nombre}</Dato>
              <Dato k="Entrada">{fechaHora(o.creado_en)}</Dato>
              <Dato k="Etapa">{ETAPA[o.etapa]}{o.presupuesto_limite && o.etapa !== 'nuevo' ? ` · presupuesto antes del ${fecha(o.presupuesto_limite)}` : ''}</Dato>
            </div>
            {o.contacto && o.contacto.baja_at && <div class="aviso aviso-error">Contacto dado de baja (RGPD) el {fecha(o.contacto.baja_at)}: no enviar comunicaciones.</div>}
            <div class="acciones">
              {edita && o.etapa === 'nuevo' && <button class="btn btn-pri" disabled={busy} onClick={contactado}>Pasar a contactado</button>}
              {edita && <button class="btn btn-sec" disabled={busy} onClick={() => setDialogo({ op: o, etapa: 'visita_agendada' })}>Agendar visita</button>}
              {edita && <button class="btn btn-sec" disabled={busy} onClick={() => setDialogo({ op: o, etapa: 'perdido' })}>Descartar…</button>}
              <a class="btn btn-sec" href={`#/comercial/oportunidad/${o.id}`}>Abrir ficha</a>
            </div>
          </>}
        </aside>
      </Dividido>
      {dialogo === 'nueva' && <NuevaOportunidad cerrar={() => setDialogo(null)} />}
      {dialogo && dialogo.op && <DialogoEtapa op={dialogo.op} etapa={dialogo.etapa} cerrar={() => setDialogo(null)}
        hecho={() => { setAviso(`${dialogo.op.codigo} pasa a «${ETAPA[dialogo.etapa].toLowerCase()}».`); setDialogo(null); cargar(); }} />}
    </>
  );
}

// ---------- 2. Embudo (kanban) ----------
function Embudo() {
  const [ops, setOps] = useState(null);
  const [error, setError] = useState('');
  const [origen, setOrigen] = useState('');
  const [campana, setCampana] = useState('');
  const [encima, setEncima] = useState('');
  const [dialogo, setDialogo] = useState(null);
  const cargar = () => cargarOps().then(setOps).catch((e) => setError(msg(e)));
  useEffect(() => { cargar(); }, []);
  const campanaDe = (o) => o.campana || o.utm_campaign || '';
  const campanas = useMemo(() => [...new Set((ops || []).map(campanaDe).filter(Boolean))].sort(), [ops]);
  const filas = useMemo(() => (ops || []).filter((o) => (!origen || o.origen === origen) && (!campana || campanaDe(o) === campana)), [ops, origen, campana]);
  const edita = puede('comercial', 'editar');
  const mover = async (o, etapa) => {
    if (!o || o.etapa === etapa || !edita) return;
    if (pideDatos(etapa)) { setDialogo({ op: o, etapa }); return; }
    setError('');
    setOps((l) => l.map((x) => (x.id === o.id ? { ...x, etapa } : x)));   // se ve al momento; si falla, se recarga
    try { await moverEtapa(o, etapa); } catch (e) { setError(msg(e)); }
    cargar();
  };
  if (!ops) return error ? <div class="aviso aviso-error" role="alert">{error}</div> : <Esqueleto n={10} />;
  return (
    <>
      <header class="cab"><div><h1>Embudo</h1><span class="sub">Arrastra una tarjeta a otra columna para cambiar su etapa (o usa «Mover a…»)</span></div></header>
      <div class="filtros">
        <select value={origen} onChange={(e) => setOrigen(e.target.value)} aria-label="Origen"><option value="">Todos los orígenes</option>{Object.entries(ORIGENES).map(([k, t]) => <option value={k}>{t}</option>)}</select>
        <select value={campana} onChange={(e) => setCampana(e.target.value)} aria-label="Campaña"><option value="">Todas las campañas</option>{campanas.map((c) => <option>{c}</option>)}</select>
        <span class="ayuda">{filas.length} oportunidades · {eur(filas.reduce((s, o) => s + Number(o.importe_estimado || 0), 0))} estimado</span>
      </div>
      {error && <div class="aviso aviso-error" role="alert">{error}</div>}
      <div class="kanban">
        {ETAPAS.map(([k, t]) => {
          const col = filas.filter((o) => o.etapa === k);
          return (
            <section class={'kanban-col' + (encima === k ? ' encima' : '')} aria-label={t}
              onDragOver={(e) => { if (edita) { e.preventDefault(); setEncima(k); } }} onDragLeave={() => setEncima('')}
              onDrop={(e) => { e.preventDefault(); setEncima(''); mover(ops.find((o) => o.id === e.dataTransfer.getData('text/plain')), k); }}>
              <header class="kanban-cab"><b>{t}</b><span class="sub">{col.length} · {eur(col.reduce((s, o) => s + Number(o.importe_estimado || 0), 0))}</span></header>
              <div class="kanban-lista">
                {col.map((o) => (
                  <article class={'kanban-tarjeta' + (vencida(o) ? ' vencida' : '')} draggable={edita} onDragStart={(e) => { e.dataTransfer.setData('text/plain', o.id); e.dataTransfer.effectAllowed = 'move'; }}>
                    <a href={`#/comercial/oportunidad/${o.id}`} class="kanban-tit">{nombreOp(o)}</a>
                    <div class="sub">{o.codigo}{o.municipio ? ' · ' + o.municipio : ''}</div>
                    <div class="kanban-pie">
                      <span class="chip">{ORIGENES[o.origen]}</span>
                      {o.importe_estimado != null && <b class="num">{eur(o.importe_estimado)}</b>}
                    </div>
                    {vencida(o) && <Estado tono="ko">{o.etapa === 'nuevo' ? 'Sin contactar +24 h' : 'Presupuesto fuera de plazo'}</Estado>}
                    {o.visita_at && o.etapa === 'visita_agendada' && <div class="sub">Visita: {fechaHora(o.visita_at)}</div>}
                    {edita && <select class="kanban-mover" aria-label={`Mover ${o.codigo} a otra etapa`} value="" onChange={(e) => mover(o, e.target.value)}>
                      <option value="">Mover a…</option>{ETAPAS.filter(([e]) => e !== o.etapa).map(([e, et]) => <option value={e}>{et}</option>)}</select>}
                  </article>
                ))}
                {!col.length && <p class="sub kanban-vacio">Sin oportunidades</p>}
              </div>
            </section>
          );
        })}
      </div>
      {dialogo && <DialogoEtapa op={dialogo.op} etapa={dialogo.etapa} cerrar={() => setDialogo(null)} hecho={() => { setDialogo(null); cargar(); }} />}
    </>
  );
}

// ---------- 3. Ficha de oportunidad ----------
const EDITABLES = ['titulo', 'direccion', 'municipio', 'origen', 'importe_estimado', 'importe_presupuesto', 'proxima_accion', 'proxima_fecha'];
function Ficha({ id }) {
  const [o, setO] = useState(null);
  const [acts, setActs] = useState([]);
  const [empresas, setEmpresas] = useState(null);
  const [f, setF] = useState({});
  const [c, setC] = useState({ nombre: '', telefono: '', email: '' });
  const [nueva, setNueva] = useState({ tipo: 'nota', texto: '' });
  const [error, setError] = useState('');
  const [aviso, setAviso] = useState('');
  const [busy, setBusy] = useState(false);
  const [dialogo, setDialogo] = useState(null);
  const cargar = async () => {
    try {
      const [op] = await leer(supabase.from('crm_oportunidades').select('*, empresa:crm_empresas(id,nombre,telefono,email), contacto:crm_contactos(id,nombre,cargo,telefono,email,telefono_norm,email_norm,baja_at)')
        .eq('id', id).eq('marca', marcaActiva()));
      if (!op) { setError('Esta oportunidad no existe o no tienes permiso para verla.'); setO(false); return; }
      setO(op);
      setF(Object.fromEntries(EDITABLES.map((k) => [k, op[k] ?? ''])));
      setC({ nombre: (op.contacto && op.contacto.nombre) || '', telefono: (op.contacto && op.contacto.telefono) || '', email: (op.contacto && op.contacto.email) || '' });
      setActs(await leer(supabase.from('crm_actividades').select('id,tipo,texto,at,por').eq('oportunidad_id', id).eq('marca', marcaActiva()).order('at', { ascending: false })));
    } catch (e) { setError(msg(e)); }
  };
  useEffect(() => { cargar(); cargarEmpresas().then(setEmpresas).catch(() => setEmpresas([])); }, [id]);
  const edita = puede('comercial', 'editar');
  const crea = puede('comercial', 'crear');
  const hacer = async (fn, ok) => {
    setBusy(true); setError(''); setAviso('');
    try { await fn(); setAviso(ok); await cargar(); } catch (e) { setError(msg(e)); }
    setBusy(false);
  };
  if (o === null) return error ? <div class="aviso aviso-error" role="alert">{error}</div> : <Esqueleto n={12} />;
  if (o === false) return <div class="vacio" role="alert"><h1>Oportunidad no encontrada</h1><p class="sub">{error}</p><a class="btn btn-sec" href="#/comercial/embudo">Ir al embudo</a></div>;
  const cambios = Object.fromEntries(EDITABLES.filter((k) => String(f[k] ?? '') !== String(o[k] ?? ''))
    .map((k) => [k, f[k] === '' ? null : ['importe_estimado', 'importe_presupuesto'].includes(k) ? Number(f[k]) : f[k]]));
  const p = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const pc = (k) => (e) => setC({ ...c, [k]: e.target.value });
  const ct = o.contacto;
  const cambiosC = ct ? Object.fromEntries(['nombre', 'telefono', 'email'].filter((k) => c[k].trim() !== (ct[k] || '')).map((k) => [k, c[k].trim() || null])) : {};
  const guardarContacto = () => hacer(async () => {
    if (ct) return actualizar('crm_contactos', ct.id, cambiosC);
    const [n] = await leer(supabase.from('crm_contactos').insert({ marca: marcaActiva(), empresa_id: o.empresa_id, nombre: c.nombre.trim() || null, telefono: c.telefono.trim() || null, email: c.email.trim() || null }).select('id'));
    await actualizar('crm_oportunidades', o.id, { contacto_id: n.id });
  }, 'Contacto guardado.');
  const bajaRgpd = () => hacer(async () => {
    await leer(supabase.from('crm_exclusiones').insert({ marca: marcaActiva(), email_norm: ct.email_norm || null, telefono_norm: ct.telefono_norm || null, empresa: o.empresa ? o.empresa.nombre : null, motivo: 'baja', canal: 'erp' }).select('id'));
    await actualizar('crm_contactos', ct.id, { baja_at: new Date().toISOString() });
    setDialogo(null);
  }, 'Baja registrada: el contacto queda excluido de comunicaciones.');
  const UTM = [['utm_source', 'Fuente (utm_source)'], ['utm_medium', 'Medio (utm_medium)'], ['utm_campaign', 'Campaña (utm_campaign)'], ['utm_term', 'Término'], ['utm_content', 'Contenido'], ['campana', 'Campaña'], ['gclid', 'gclid (Google Ads)'], ['fbclid', 'fbclid (Meta)'], ['msclkid', 'msclkid (Bing)']];
  return (
    <>
      <div class="ficha-cab">
        <div class="cab"><div><span class="sub">{o.codigo} · {ORIGENES[o.origen]}</span><h1>{nombreOp(o)}</h1></div>
          <Estado tono={vencida(o) ? 'ko' : TONO[o.etapa]}>{ETAPA[o.etapa]}{vencida(o) ? ' · vencida' : ''}</Estado>
          {edita && <select class="ficha-etapa" aria-label="Cambiar etapa" value="" onChange={(e) => { const et = e.target.value; if (!et) return; if (pideDatos(et)) setDialogo({ etapa: et }); else hacer(() => moverEtapa(o, et), `Etapa: ${ETAPA[et].toLowerCase()}.`); }}>
            <option value="">Cambiar etapa…</option>{ETAPAS.filter(([e]) => e !== o.etapa).map(([e, t]) => <option value={e}>{t}</option>)}</select>}
        </div>
        <div class="meta">
          <span>Entrada <b>{fechaHora(o.creado_en)}</b></span>
          {o.visita_at && <span>Visita <b>{fechaHora(o.visita_at)}</b></span>}
          {o.presupuesto_limite && <span>Presupuesto antes del <b class={o.presupuesto_limite < hoyIso() && ['visita_agendada', 'visitado'].includes(o.etapa) ? 'falta' : ''}>{fecha(o.presupuesto_limite)}</b></span>}
          {o.motivo_perdida && <span>Motivo de pérdida <b>{o.motivo_perdida}</b></span>}
          {o.visita_at && <a class="btn btn-sec btn-peq" href={urlCalendar(o)} target="_blank" rel="noopener">Añadir a Google Calendar</a>}
        </div>
      </div>
      {error && <div class="aviso aviso-error" role="alert">{error}</div>}
      {aviso && <div class="aviso aviso-ok" role="status">{aviso}</div>}
      <div class="ficha-com">
        <section class="detalle">
          <h2>Datos</h2>
          <form onSubmit={(e) => { e.preventDefault(); hacer(() => actualizar('crm_oportunidades', o.id, cambios), 'Datos guardados.'); }}>
            <fieldset disabled={!edita || busy} class="sin-borde">
              <label class="campo"><span class="etq">Título</span><input value={f.titulo} onInput={p('titulo')} /></label>
              <div class="dos"><label class="campo"><span class="etq">Dirección</span><input value={f.direccion} onInput={p('direccion')} /></label>
                <label class="campo"><span class="etq">Municipio</span><input value={f.municipio} onInput={p('municipio')} /></label></div>
              <div class="dos"><label class="campo"><span class="etq">Origen</span><select value={f.origen} onChange={p('origen')}>{Object.entries(ORIGENES).map(([k, t]) => <option value={k}>{t}</option>)}</select></label>
                <label class="campo"><span class="etq">Próxima fecha</span><input type="date" value={f.proxima_fecha} onInput={p('proxima_fecha')} /></label></div>
              <label class="campo"><span class="etq">Próxima acción</span><input value={f.proxima_accion} onInput={p('proxima_accion')} /></label>
              <div class="dos"><label class="campo"><span class="etq">Importe estimado (€)</span><input type="number" min="0" step="0.01" value={f.importe_estimado} onInput={p('importe_estimado')} /></label>
                <label class="campo"><span class="etq">Importe presupuestado (€)</span><input type="number" min="0" step="0.01" value={f.importe_presupuesto} onInput={p('importe_presupuesto')} /></label></div>
              {edita && <div class="acciones"><button class="btn btn-pri" disabled={!Object.keys(cambios).length}>Guardar datos{Object.keys(cambios).length ? ` · ${Object.keys(cambios).length}` : ''}</button></div>}
            </fieldset>
          </form>

          <h2>Administrador</h2>
          <BuscarEmpresa empresas={empresas} valor={o.empresa_id} disabled={!edita || busy}
            poner={(eid) => hacer(() => actualizar('crm_oportunidades', o.id, { empresa_id: eid }), eid ? 'Administrador asignado.' : 'Administrador quitado.')} />
          {o.empresa && <div class="datos"><Dato k="Teléfono">{tel(o.empresa.telefono)}</Dato><Dato k="Correo">{o.empresa.email}</Dato></div>}

          <h2>Origen y campaña <span class="sub">(solo lectura)</span></h2>
          <div class="datos">{UTM.filter(([k]) => o[k]).map(([k, t]) => <Dato k={t}>{o[k]}</Dato>)}{!UTM.some(([k]) => o[k]) && <span class="sub">Sin datos de campaña.</span>}</div>
        </section>

        <section class="detalle">
          <h2>Contacto</h2>
          {ct && ct.baja_at && <div class="aviso aviso-error">Baja RGPD el {fecha(ct.baja_at)}: no enviar comunicaciones comerciales.</div>}
          <fieldset disabled={busy || (ct ? !edita : !crea)} class="sin-borde">
            <label class="campo"><span class="etq">Nombre</span><input value={c.nombre} onInput={pc('nombre')} /></label>
            <div class="dos"><label class="campo"><span class="etq">Teléfono</span><input type="tel" value={c.telefono} onInput={pc('telefono')} /></label>
              <label class="campo"><span class="etq">Correo</span><input type="email" value={c.email} onInput={pc('email')} /></label></div>
            <div class="acciones">
              {(ct ? edita : crea) && <button class="btn btn-sec" disabled={ct ? !Object.keys(cambiosC).length : !(c.nombre.trim() || c.telefono.trim() || c.email.trim())} onClick={guardarContacto}>{ct ? 'Guardar contacto' : 'Añadir contacto'}</button>}
              {ct && ct.telefono && <a class="btn btn-sec" href={`tel:${ct.telefono.replace(/\s/g, '')}`}>Llamar</a>}
              {ct && !ct.baja_at && crea && edita && <button class="btn btn-ter" disabled={!ct.email_norm && !ct.telefono_norm} title={!ct.email_norm && !ct.telefono_norm ? 'Sin teléfono ni correo que excluir' : 'Excluir de comunicaciones (RGPD)'} onClick={() => setDialogo({ baja: true })}>Baja RGPD</button>}
            </div>
          </fieldset>

          <h2>Historial</h2>
          {crea && <form class="nueva-act" onSubmit={(e) => { e.preventDefault(); if (!nueva.texto.trim()) return; hacer(async () => { await leer(supabase.from('crm_actividades').insert({ marca: marcaActiva(), oportunidad_id: o.id, tipo: nueva.tipo, texto: nueva.texto.trim() }).select('id')); setNueva({ ...nueva, texto: '' }); }, 'Actividad añadida.'); }}>
            <select aria-label="Tipo de actividad" value={nueva.tipo} onChange={(e) => setNueva({ ...nueva, tipo: e.target.value })}>{['nota', 'llamada', 'email', 'whatsapp'].map((k) => <option value={k}>{ACTIVIDADES[k]}</option>)}</select>
            <textarea aria-label="Texto de la actividad" rows="2" maxLength={4000} placeholder="Qué se habló, qué se acordó…" value={nueva.texto} onInput={(e) => setNueva({ ...nueva, texto: e.target.value })} />
            <button class="btn btn-sec" disabled={busy || !nueva.texto.trim()}>Añadir</button>
          </form>}
          <ol class="historial">
            {acts.map((a) => <li><span class={'chip' + (a.tipo === 'cambio_etapa' ? ' chip-aviso' : '')}>{ACTIVIDADES[a.tipo] || a.tipo}</span> <span class="sub">{fechaHora(a.at)}</span><div>{a.tipo === 'cambio_etapa' ? (a.texto || '').replace(/^(\w+) → (\w+)/, (m, x, y) => `${ETAPA[x] || x} → ${ETAPA[y] || y}`) : a.texto}</div></li>)}
            {!acts.length && <li class="sub">Sin actividad todavía.</li>}
          </ol>
        </section>
      </div>
      {dialogo && dialogo.etapa && <DialogoEtapa op={o} etapa={dialogo.etapa} cerrar={() => setDialogo(null)} hecho={() => { setDialogo(null); setAviso(`Etapa: ${ETAPA[dialogo.etapa].toLowerCase()}.`); cargar(); }} />}
      {dialogo && dialogo.baja && <Dialogo titulo="Baja RGPD" cerrar={() => setDialogo(null)}>
        <p>Se excluye a <b>{ct.nombre || ct.email || ct.telefono}</b> de toda comunicación comercial de Marès ({[ct.email_norm, ct.telefono_norm].filter(Boolean).join(' · ')}) y se marca la baja en el contacto. No se puede deshacer desde aquí.</p>
        <div class="acciones"><button class="btn btn-pri" disabled={busy} onClick={bajaRgpd}>{busy ? 'Guardando…' : 'Confirmar la baja'}</button><button class="btn btn-sec" onClick={() => setDialogo(null)}>Cancelar</button></div>
      </Dialogo>}
    </>
  );
}

// ---------- 5. Administradores (crm_empresas) ----------
function Administradores({ foco }) {
  const [emps, setEmps] = useState(null);
  const [ops, setOps] = useState([]);
  const [sel, setSel] = useState(foco || null);
  const [fl, setFl] = useState({ segmento: '', estado: '', prioridad: '', q: '' });
  const [ed, setEd] = useState({ estado: '', proximo_seguimiento: '' });
  const [error, setError] = useState('');
  const [aviso, setAviso] = useState('');
  const [busy, setBusy] = useState(false);
  const cargar = () => Promise.all([cargarEmpresas(), cargarOps()]).then(([e, o]) => { setEmps(e); setOps(o); }).catch((e) => setError(msg(e)));
  useEffect(() => { cargar(); }, []);
  const norm = (t) => (t || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  const filas = useMemo(() => emps && emps.filter((e) => (!fl.segmento || e.segmento === fl.segmento) && (!fl.estado || e.estado === fl.estado)
    && (!fl.prioridad || e.prioridad === fl.prioridad) && (!fl.q || norm(`${e.nombre} ${e.municipio || ''} ${e.email || ''} ${e.telefono || ''}`).includes(norm(fl.q)))), [emps, fl]);
  const e = emps && emps.find((x) => x.id === sel);
  useEffect(() => { if (e) setEd({ estado: e.estado || 'sin_contactar', proximo_seguimiento: e.proximo_seguimiento || '' }); }, [sel, emps]);
  const suyas = e ? ops.filter((o) => o.empresa_id === e.id) : [];
  const nOps = useMemo(() => ops.reduce((m, o) => (o.empresa_id ? m.set(o.empresa_id, (m.get(o.empresa_id) || 0) + 1) : m), new Map()), [ops]);
  const poner = (k, v) => setFl({ ...fl, [k]: v });
  const edita = puede('comercial', 'editar');
  const cambios = e ? Object.fromEntries([['estado', ed.estado], ['proximo_seguimiento', ed.proximo_seguimiento || null]].filter(([k, v]) => (v || null) !== (e[k] || null))) : {};
  const guardar = async () => {
    setBusy(true); setError(''); setAviso('');
    try { await actualizar('crm_empresas', e.id, cambios); setAviso(`${e.nombre}: guardado.`); await cargar(); } catch (x) { setError(msg(x)); }
    setBusy(false);
  };
  const vence = (x) => x.proximo_seguimiento && x.proximo_seguimiento <= hoyIso();
  return (
    <>
      <header class="cab"><div><h1>Administradores</h1><span class="sub">Administradores de fincas, gestoras, inmuebles y técnicos IEE · estado y próximo seguimiento</span></div></header>
      <div class="filtros">
        <input class="buscar" type="search" placeholder="Buscar nombre, municipio, correo o teléfono" aria-label="Buscar" value={fl.q} onInput={(ev) => poner('q', ev.target.value)} />
        <select value={fl.segmento} onChange={(ev) => poner('segmento', ev.target.value)} aria-label="Segmento"><option value="">Todos los segmentos</option>{Object.entries(SEGMENTOS).map(([k, t]) => <option value={k}>{t}</option>)}</select>
        <select value={fl.estado} onChange={(ev) => poner('estado', ev.target.value)} aria-label="Estado"><option value="">Todos los estados</option>{Object.entries(ESTADOS_EMP).map(([k, t]) => <option value={k}>{t}</option>)}</select>
        <select value={fl.prioridad} onChange={(ev) => poner('prioridad', ev.target.value)} aria-label="Prioridad"><option value="">Todas las prioridades</option>{Object.entries(PRIORIDADES).map(([k, t]) => <option value={k}>{t}</option>)}</select>
      </div>
      {error && <div class="aviso aviso-error" role="alert">{error}</div>}
      {aviso && <div class="aviso aviso-ok" role="status">{aviso}</div>}
      <Dividido>
        <TablaPro id="crm-administradores" filas={filas} sel={sel} onSel={setSel} vacio="Ningún administrador con estos filtros."
          filtros={fl} ponFiltros={(x) => setFl({ ...fl, ...x })}
          chips={[fl.segmento && { t: `Segmento: ${SEGMENTOS[fl.segmento]}`, quitar: () => poner('segmento', '') }, fl.estado && { t: `Estado: ${ESTADOS_EMP[fl.estado]}`, quitar: () => poner('estado', '') },
            fl.prioridad && { t: `Prioridad: ${PRIORIDADES[fl.prioridad]}`, quitar: () => poner('prioridad', '') }].filter(Boolean)}
          pie={filas && `${filas.length} de ${emps.length}`}
          cols={[
            { id: 'nombre', t: 'Nombre', f: (x) => <div class="trunc" title={x.nombre}>{x.nombre}</div>, v: (x) => x.nombre },
            { id: 'segmento', t: 'Segmento', f: (x) => SEGMENTOS[x.segmento], v: (x) => SEGMENTOS[x.segmento], cls: 'c-numero', agrupar: true, oculta: true },
            { id: 'municipio', t: 'Municipio', f: (x) => x.municipio, v: (x) => x.municipio, cls: 'c-numero', agrupar: true },
            { id: 'prioridad', t: 'Prior.', f: (x) => PRIORIDADES[x.prioridad] || '—', v: (x) => ({ alta: 1, media: 2, baja: 3 }[x.prioridad] || 9), cls: 'c-corta', agrupar: true },
            { id: 'estado', t: 'Estado', f: (x) => <Estado tono={TONO_EMP[x.estado]}>{ESTADOS_EMP[x.estado] || x.estado}</Estado>, v: (x) => ESTADOS_EMP[x.estado], cls: 'c-numero', agrupar: true },
            { id: 'seguimiento', t: 'Seguimiento', f: (x) => <span class={vence(x) ? 'falta' : ''}>{fecha(x.proximo_seguimiento)}</span>, v: (x) => x.proximo_seguimiento, cls: 'c-fecha' },
            { id: 'ops', t: 'Oport.', f: (x) => nOps.get(x.id) || '', v: (x) => nOps.get(x.id) || 0, cls: 'c-corta num', oculta: true },
            { id: 'telefono', t: 'Teléfono', f: (x) => x.telefono, v: (x) => x.telefono, cls: 'c-numero', oculta: true },
            { id: 'email', t: 'Correo', f: (x) => x.email, v: (x) => x.email, cls: 'c-ancha', oculta: true },
            { id: 'comunidades', t: 'Comunidades', f: (x) => x.n_comunidades, v: (x) => x.n_comunidades, cls: 'c-corta num', oculta: true },
          ]} />
        <aside class="detalle" aria-label="Administrador seleccionado">
          {!e ? <p class="sub">Elige un administrador de la lista (↑ ↓).</p> : <>
            <span class="etq">{SEGMENTOS[e.segmento]}{e.municipio ? ' · ' + e.municipio : ''}</span>
            <div class="concepto">{e.nombre}</div>
            <div class="datos">
              <Dato k="Teléfono">{tel(e.telefono)}</Dato>
              <Dato k="Correo">{e.email && <a href={`mailto:${e.email}`}>{e.email}</a>}</Dato>
              <Dato k="Web">{e.web && /^https?:\/\//.test(e.web) ? <a href={e.web} target="_blank" rel="noopener">{e.web.replace(/^https?:\/\//, '')}</a> : e.web}</Dato>
              <Dato k="Comunidades">{e.n_comunidades}</Dato>
              <Dato k="Prioridad">{PRIORIDADES[e.prioridad]}</Dato>
            </div>
            {e.notas && <p class="nota">{e.notas}</p>}
            <div class="dos">
              <label class="campo"><span class="etq">Estado</span><select disabled={!edita || busy} value={ed.estado} onChange={(ev) => setEd({ ...ed, estado: ev.target.value })}>{Object.entries(ESTADOS_EMP).map(([k, t]) => <option value={k}>{t}</option>)}</select></label>
              <label class="campo"><span class="etq">Próximo seguimiento</span><input type="date" disabled={!edita || busy} value={ed.proximo_seguimiento} onInput={(ev) => setEd({ ...ed, proximo_seguimiento: ev.target.value })} /></label>
            </div>
            {edita && <div class="acciones"><button class="btn btn-pri" disabled={busy || !Object.keys(cambios).length} onClick={guardar}>Guardar</button></div>}
            <h2>Oportunidades ({suyas.length})</h2>
            {suyas.length ? <table class="mini"><tbody>{suyas.map((o) => <tr><td><a href={`#/comercial/oportunidad/${o.id}`}>{o.codigo} · {nombreOp(o)}</a></td><td class="num"><Estado tono={TONO[o.etapa]}>{ETAPA[o.etapa]}</Estado></td></tr>)}</tbody></table>
              : <p class="sub">Sin oportunidades con este administrador.</p>}
          </>}
        </aside>
      </Dividido>
    </>
  );
}
