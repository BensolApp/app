// Comercial · CRM de Marès Fachadas (MAR-SIS-MEM-001 §2, iteraciones I2-I3): bandeja de entradas, embudo,
// ficha de oportunidad, administradores, agenda de visitas, indicadores y bajas RGPD (I4). Solo se abre con la marca activa MARES (app.jsx).
// Datos: tablas crm_* de etapa193. RLS manda (d11_marca + private.puede('comercial', acción, marca));
// aquí, además, toda lectura filtra por la marca activa y toda alta la lleva explícita.
// Lo que hace la base sola (no se repite aquí): código MAR-OP-AA-NNN, sellos por etapa, plazo de presupuesto
// (visita + 5 días laborables) y la actividad «cambio_etapa» al cambiar de etapa.
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { supabase, leer, leerTodo, marcaActiva, puede } from './datos.js';
import { eur, fecha, hoyIso, num, pct } from './util.js';
import { Dato, Dividido, Esqueleto, Estado, Kpi } from './comun.jsx';
import { TablaPro } from './tablapro.jsx';
import { EditorPresupuesto, PreciosAjustes } from './presupuesto-mares.jsx';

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
const cargarEmpresas = () => leerTodo(() => supabase.from('crm_empresas').select('id,nombre,segmento,telefono,email,telefono_norm,email_norm,web,municipio,n_comunidades,prioridad,estado,proximo_seguimiento,notas').eq('marca', marcaActiva()).order('nombre').order('id'));

// Bajas RGPD (A7): teléfonos y correos excluidos (crm_exclusiones, normalizados por la base). Quien está aquí no recibe
// comunicaciones comerciales: se marca «Baja» y se quitan los enlaces de llamar y escribir, salvo en una oportunidad
// abierta que pidió la propia persona (Ficha, «pidio»).
const cargarExclusiones = () => leerTodo(() => supabase.from('crm_exclusiones').select('id,email_norm,telefono_norm,empresa,motivo,canal,at').eq('marca', marcaActiva()).order('at', { ascending: false }).order('id'));
const juegoBajas = (exc) => new Set((exc || []).flatMap((x) => [x.email_norm && 'e:' + x.email_norm, x.telefono_norm && 't:' + x.telefono_norm]).filter(Boolean));
const deBaja = (bajas, x) => !!x && ((!!x.email_norm && bajas.has('e:' + x.email_norm)) || (!!x.telefono_norm && bajas.has('t:' + x.telefono_norm)));
const MOTIVOS_BAJA = { baja: 'Baja (no quiere comunicaciones)', queja: 'Queja', rebote: 'Rebote (correo no existe)' };

// Vencida: «nuevo» sin contactar más de 24 h, o presupuesto fuera de plazo tras agendar o hacer la visita.
export const vencida = (o, ahora = Date.now()) => (o.etapa === 'nuevo' && ahora - new Date(o.creado_en).getTime() > H24)
  || (['visita_agendada', 'visitado'].includes(o.etapa) && !!o.presupuesto_limite && o.presupuesto_limite < hoyIso());
// Avisos de seguimiento (S10, INF-007 D07/D08): respuesta nueva del mismo contacto (novedad_at, la pone la base y se borra
// al cambiar de etapa o con «Atendida»), próxima fecha cumplida, y contactado o presupuesto enviado hace más de
// DIAS_SIN_RESPUESTA días sin próxima fecha futura. Mismo criterio en la Edge crm-resumen.
export const DIAS_SIN_RESPUESTA = 7;
const abierta = (o) => !['ganado', 'perdido'].includes(o.etapa);
export const seguimiento = (o, hoy = hoyIso()) => abierta(o) && !!o.proxima_fecha && o.proxima_fecha <= hoy;
export const sinRespuesta = (o, ahora = Date.now()) => {
  const t = o.etapa === 'presupuesto_enviado' ? o.presupuesto_enviado_at : o.etapa === 'contactado' ? o.contactado_at : null;
  return !!t && !o.proxima_fecha && ahora - new Date(t).getTime() > DIAS_SIN_RESPUESTA * H24;
};
// Aviso principal de una oportunidad (orden de prioridad), '' si no necesita nada
export const avisoOp = (o) => (vencida(o) ? 'vencida' : abierta(o) && o.novedad_at ? 'novedad' : seguimiento(o) ? 'seguimiento'
  : abierta(o) && sinRespuesta(o) ? 'sin_respuesta' : o.etapa === 'nuevo' ? 'nueva' : '');
const AVISOS = { vencida: ['ko', 'Vencida'], novedad: ['in', 'Respuesta nueva'], seguimiento: ['av', 'Seguimiento'], sin_respuesta: ['av', `Sin respuesta +${DIAS_SIN_RESPUESTA} días`], nueva: ['in', 'Nueva'] };
const ORDEN_AVISO = Object.keys(AVISOS);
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
// Contacto recién creado que no se pudo enlazar: se borra (sin contactos sueltos). Devuelve un aviso si no se pudo.
async function deshacerContacto(id) {
  const r = await supabase.from('crm_contactos').delete().eq('id', id).eq('marca', marcaActiva()).select('id');
  return !r.error && r.data && r.data.length ? '' : ' El contacto quedó creado sin oportunidad: avisa a Administración para borrarlo.';
}
const moverEtapa = (o, etapa, extra = {}) => actualizar('crm_oportunidades', o.id, { etapa, ...extra });

export function Comercial({ vista, foco }) {
  return vista === 'embudo' ? <Embudo />
    : vista === 'oportunidad' ? <Ficha key={foco} id={foco} />
    : vista === 'administradores' ? <Administradores foco={foco} />
    : vista === 'agenda' ? <Agenda />
    : vista === 'indicadores' ? <Indicadores />
    : vista === 'bajas' ? <Bajas />
    : vista === 'presupuesto' ? <EditorPresupuesto key={foco} id={foco} />
    : vista === 'precios' ? <PreciosAjustes />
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
      setError(msg(x) + (contacto ? await deshacerContacto(contacto.id) : '')); setBusy(false);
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
  const filas = useMemo(() => ops && ops.filter((o) => avisoOp(o))
    .sort((a, b) => (ORDEN_AVISO.indexOf(avisoOp(a)) - ORDEN_AVISO.indexOf(avisoOp(b))) || String(a.creado_en).localeCompare(String(b.creado_en))), [ops]);
  const o = filas && filas.find((x) => x.id === sel);
  const edita = puede('comercial', 'editar');
  const contactado = async () => {
    setBusy(true); setError('');
    try { await moverEtapa(o, 'contactado'); setAviso(`${o.codigo} pasa a «contactado».`); await cargar(); } catch (e) { setError(msg(e)); }
    setBusy(false);
  };
  const atendida = async () => {
    setBusy(true); setError('');
    try { await actualizar('crm_oportunidades', o.id, { novedad_at: null }); setAviso(`${o.codigo}: respuesta atendida.`); await cargar(); } catch (e) { setError(msg(e)); }
    setBusy(false);
  };
  const nV = filas ? filas.filter((x) => vencida(x)).length : 0;
  const nS = filas ? filas.filter((x) => ['novedad', 'seguimiento', 'sin_respuesta'].includes(avisoOp(x))).length : 0;
  return (
    <>
      <header class="cab">
        <div><h1>Bandeja de entradas</h1><span class="sub">Nuevas, vencidas (sin contactar en 24 h o presupuesto fuera de plazo), respuestas nuevas del mismo contacto y seguimientos (próxima fecha cumplida o sin respuesta en {DIAS_SIN_RESPUESTA} días)</span></div>
        {puede('comercial', 'crear') && <button class="btn btn-pri" onClick={() => setDialogo('nueva')}>Nueva oportunidad</button>}
      </header>
      {filas && <div class="tarjetas tarjetas-com">
        <Kpi e="En la bandeja" v={filas.length} />
        <Kpi e="Vencidas" v={nV} aviso={nV > 0} nota={nV ? 'atender primero' : 'al día'} />
        <Kpi e="Seguimientos" v={nS} aviso={nS > 0} nota={nS ? 'respuestas y fechas' : 'al día'} />
        <Kpi e="Nuevas hoy" v={filas.filter((x) => String(x.creado_en).slice(0, 10) === hoyIso()).length} />
      </div>}
      {error && <div class="aviso aviso-error" role="alert">{error}</div>}
      {aviso && <div class="aviso aviso-ok" role="status">{aviso}</div>}
      <Dividido>
        <TablaPro id="crm-bandeja" filas={filas} sel={sel} onSel={setSel} vacio="Bandeja al día: no hay oportunidades nuevas, vencidas ni seguimientos pendientes."
          pie={filas && `${filas.length} ${filas.length === 1 ? 'oportunidad' : 'oportunidades'}`}
          cols={[
            { id: 'estado', t: 'Estado', f: (x) => { const [t, e] = AVISOS[avisoOp(x)]; return <Estado tono={t}>{e}</Estado>; }, v: (x) => AVISOS[avisoOp(x)][1], cls: 'c-ancha', agrupar: true },
            { id: 'codigo', t: 'Código', f: (x) => x.codigo, v: (x) => x.codigo, cls: 'c-cod' },
            { id: 'titulo', t: 'Edificio', f: (x) => <div class="trunc" title={nombreOp(x)}>{nombreOp(x)}</div>, v: nombreOp },
            { id: 'municipio', t: 'Municipio', f: (x) => x.municipio, v: (x) => x.municipio, cls: 'c-numero', agrupar: true, oculta: true },
            { id: 'origen', t: 'Origen', f: (x) => ORIGENES[x.origen], v: (x) => ORIGENES[x.origen], cls: 'c-numero', agrupar: true, oculta: true },
            { id: 'contacto', t: 'Contacto', f: (x) => <div class="trunc">{(x.contacto && x.contacto.nombre) || '—'}</div>, v: (x) => x.contacto && x.contacto.nombre, cls: 'c-media' },
            { id: 'telefono', t: 'Teléfono', f: (x) => x.contacto && x.contacto.telefono, v: (x) => x.contacto && x.contacto.telefono, cls: 'c-numero', oculta: true },
            { id: 'etapa', t: 'Etapa', f: (x) => ETAPA[x.etapa], v: (x) => ETAPA[x.etapa], cls: 'c-media', oculta: true },
            { id: 'proxima', t: 'Próxima', f: (x) => <span class={seguimiento(x) ? 'falta' : ''} title={x.proxima_accion || ''}>{fecha(x.proxima_fecha)}</span>, v: (x) => x.proxima_fecha, cls: 'c-fecha', oculta: true },
            { id: 'entrada', t: 'Entrada', f: (x) => <span title={fechaHora(x.creado_en)}>{hace(x.creado_en)}</span>, v: (x) => x.creado_en, cls: 'c-numero' },
          ]} />
        <aside class="detalle" aria-label="Oportunidad seleccionada">
          {!o ? <p class="sub">Elige una oportunidad de la lista (↑ ↓) para atenderla.</p> : <>
            <span class="etq">{o.codigo} · {ORIGENES[o.origen]}</span>
            <div class="concepto">{nombreOp(o)}</div>
            <div class="sub">{[o.direccion, o.municipio].filter(Boolean).join(', ')}</div>
            <div class="datos">
              <Dato k="Contacto">{o.contacto && o.contacto.nombre}</Dato>
              <Dato k="Teléfono">{o.contacto && o.contacto.baja_at ? o.contacto.telefono : tel(o.contacto && o.contacto.telefono)}</Dato>
              <Dato k="Correo">{o.contacto && o.contacto.email}</Dato>
              <Dato k="Administrador">{o.empresa && o.empresa.nombre}</Dato>
              <Dato k="Entrada">{fechaHora(o.creado_en)}</Dato>
              <Dato k="Etapa">{ETAPA[o.etapa]}{o.presupuesto_limite && o.etapa !== 'nuevo' ? ` · presupuesto antes del ${fecha(o.presupuesto_limite)}` : ''}</Dato>
              {(o.proxima_fecha || o.proxima_accion) && <Dato k="Próxima acción">{[fecha(o.proxima_fecha), o.proxima_accion].filter(Boolean).join(' · ')}</Dato>}
            </div>
            {o.novedad_at && <div class="aviso aviso-confirmar">Nueva entrada del mismo contacto ({hace(o.novedad_at)}): mira el historial de la ficha.</div>}
            {o.contacto && o.contacto.baja_at && <div class="aviso aviso-error">Contacto dado de baja (RGPD) el {fecha(o.contacto.baja_at)}: atender solo lo que ha pedido, sin comunicaciones comerciales.</div>}
            <div class="acciones">
              {edita && o.etapa === 'nuevo' && <button class="btn btn-pri" disabled={busy} onClick={contactado}>Pasar a contactado</button>}
              {edita && o.novedad_at && abierta(o) && <button class="btn btn-pri" disabled={busy} onClick={atendida}>Atendida</button>}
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
                    {vencida(o) ? <Estado tono="ko">{o.etapa === 'nuevo' ? 'Sin contactar +24 h' : 'Presupuesto fuera de plazo'}</Estado>
                      : ['novedad', 'seguimiento', 'sin_respuesta'].includes(avisoOp(o)) && <Estado tono={AVISOS[avisoOp(o)][0]}>{AVISOS[avisoOp(o)][1]}</Estado>}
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
  const previa = useRef(null);   // última oportunidad leída: al recargar se respeta lo que el usuario cambió y no guardó
  const cargar = async () => {
    try {
      const [op] = await leer(supabase.from('crm_oportunidades').select('*, empresa:crm_empresas(id,nombre,telefono,email,telefono_norm,email_norm), contacto:crm_contactos(id,nombre,cargo,telefono,email,telefono_norm,email_norm,baja_at), presupuesto:presupuestos(id,titulo,estado,created_at,total_venta,ajustes)')
        .eq('id', id).eq('marca', marcaActiva()));
      if (!op) { setError('Esta oportunidad no existe o no tienes permiso para verla.'); setO(false); return; }
      const vieja = previa.current; previa.current = op;
      setO(op);
      const baseF = (x) => Object.fromEntries(EDITABLES.map((k) => [k, (x && x[k]) ?? '']));
      const baseC = (x) => Object.fromEntries(['nombre', 'telefono', 'email'].map((k) => [k, (x && x.contacto && x.contacto[k]) || '']));
      // Campo sin tocar (igual que en la lectura anterior) → valor nuevo de la base; tocado y sin guardar → se queda.
      const mezclar = (base) => (prev) => { const nb = base(op); if (!vieja) return nb; const vb = base(vieja);
        return Object.fromEntries(Object.keys(nb).map((k) => [k, String(prev[k] ?? '') !== String(vb[k]) ? prev[k] : nb[k]])); };
      setF(mezclar(baseF));
      setC(mezclar(baseC));
      setActs(await leer(supabase.from('crm_actividades').select('id,tipo,texto,at,por').eq('oportunidad_id', id).eq('marca', marcaActiva()).order('at', { ascending: false })));
    } catch (e) { setError(msg(e)); }
  };
  const [bajas, setBajas] = useState(new Set());
  useEffect(() => { cargar(); cargarEmpresas().then(setEmpresas).catch(() => setEmpresas([])); cargarExclusiones().then((x) => setBajas(juegoBajas(x))).catch(() => {}); }, [id]);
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
    try { await actualizar('crm_oportunidades', o.id, { contacto_id: n.id }); }
    catch (x) { throw new Error(msg(x) + await deshacerContacto(n.id)); }
  }, 'Contacto guardado.');
  const bajaRgpd = () => hacer(async () => {
    await leer(supabase.from('crm_exclusiones').insert({ marca: marcaActiva(), email_norm: ct.email_norm || null, telefono_norm: ct.telefono_norm || null, empresa: o.empresa ? o.empresa.nombre : null, motivo: 'baja', canal: 'erp' }).select('id'));
    await actualizar('crm_contactos', ct.id, { baja_at: new Date().toISOString() });
    setDialogo(null);
  }, 'Baja registrada: el contacto queda excluido de comunicaciones.');
  const ctBaja = !!ct && (!!ct.baja_at || deBaja(bajas, ct));
  const empBaja = deBaja(bajas, o.empresa);
  // Regla única de bajas (S10): la baja impide comunicaciones comerciales, no atender lo que la persona pide después
  // de darse de baja (oportunidad abierta que entró por web, llamada IA o correo después de la baja, o actividad
  // «Ha vuelto a pedir» posterior). Entonces se puede llamar/escribir, con aviso.
  const tBaja = ct && ct.baja_at ? new Date(ct.baja_at).getTime() : null;
  const pidio = abierta(o) && tBaja != null && ((['web', 'email', 'llamada_ia'].includes(o.origen) && new Date(o.creado_en).getTime() >= tBaja)
    || acts.some((a) => a.tipo !== 'cambio_etapa' && (a.texto || '').startsWith('Ha vuelto a pedir') && new Date(a.at).getTime() >= tBaja));
  // A6: presupuesto Marès (fila en presupuestos, marca MARES, sin cliente) y su editor con PDF (MAR-SIS-MEM-002,
  // #/comercial/presupuesto/<id>). Precios provisionales hasta que Benjamín fije precios, coeficientes, IVA y mínimo.
  const crearPresupuesto = () => hacer(async () => { await leer(supabase.rpc('crm_crear_presupuesto', { p_oportunidad: o.id })); }, 'Presupuesto Marès creado y enlazado.');
  const antesDeEnviar = ['nuevo', 'contactado', 'visita_agendada', 'visitado'].includes(o.etapa);
  const UTM = [['utm_source', 'Fuente (utm_source)'], ['utm_medium', 'Medio (utm_medium)'], ['utm_campaign', 'Campaña (utm_campaign)'], ['utm_term', 'Término'], ['utm_content', 'Contenido'], ['campana', 'Campaña'], ['gclid', 'gclid (Google Ads)'], ['fbclid', 'fbclid (Meta)'], ['msclkid', 'msclkid (Bing)']];
  return (
    <>
      <div class="ficha-cab">
        <div class="cab"><div><span class="sub">{o.codigo} · {ORIGENES[o.origen]}</span><h1>{nombreOp(o)}</h1></div>
          <Estado tono={vencida(o) ? 'ko' : TONO[o.etapa]}>{ETAPA[o.etapa]}{vencida(o) ? ' · vencida' : ''}</Estado>
          {['novedad', 'seguimiento', 'sin_respuesta'].includes(avisoOp(o)) && <Estado tono={AVISOS[avisoOp(o)][0]}>{AVISOS[avisoOp(o)][1]}</Estado>}
          {edita && o.novedad_at && abierta(o) && <button class="btn btn-sec btn-peq" disabled={busy} onClick={() => hacer(() => actualizar('crm_oportunidades', o.id, { novedad_at: null }), 'Respuesta atendida.')}>Atendida</button>}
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
          {o.empresa && empBaja && <div class="aviso aviso-error">Administrador de baja (RGPD): no llamar ni escribir.</div>}
          {o.empresa && <div class="datos"><Dato k="Teléfono">{empBaja ? o.empresa.telefono : tel(o.empresa.telefono)}</Dato><Dato k="Correo">{o.empresa.email}</Dato></div>}

          <h2>Presupuesto</h2>
          {o.presupuesto ? <div class="presu-mares">
            {!(o.presupuesto.ajustes && o.presupuesto.ajustes.precios_provisionales === false) && <div class="banda-provisional" role="note">PRECIOS PROVISIONALES</div>}
            <div class="datos"><Dato k="Presupuesto">{o.presupuesto.titulo}</Dato><Dato k="Creado">{fecha(o.presupuesto.created_at)}</Dato>
              <Dato k="Total sin IVA (último PDF)">{o.presupuesto.total_venta == null ? 'sin PDF' : eur(o.presupuesto.total_venta)}</Dato>
              <Dato k="Importe presupuestado">{o.importe_presupuesto == null ? 'sin registrar' : `${eur(o.importe_presupuesto)} sin IVA`}</Dato></div>
            <p class="sub">Partidas del catálogo de Marès con medición, precio y coeficiente; PDF con la marca de Marès. Al generar el PDF se puede pasar la oportunidad a «Presupuesto enviado» con el importe sin IVA.</p>
            <div class="acciones"><a class="btn btn-pri" href={`#/comercial/presupuesto/${o.presupuesto.id}`}>Abrir presupuesto</a></div>
            {edita && antesDeEnviar && <div class="acciones"><button class="btn btn-sec" disabled={busy || o.importe_presupuesto == null} title={o.importe_presupuesto == null ? 'Registra antes el importe presupuestado' : ''}
              onClick={() => hacer(() => moverEtapa(o, 'presupuesto_enviado'), 'Etapa: presupuesto enviado.')}>Marcar presupuesto enviado</button></div>}
          </div> : o.presupuesto_id ? <p class="sub">Presupuesto enlazado (sin permiso para verlo).</p>
            : <>{crea && edita ? <div class="acciones"><button class="btn btn-sec" disabled={busy} onClick={crearPresupuesto}>Crear presupuesto Marès</button></div>
              : <p class="sub">Sin presupuesto.</p>}</>}

          <h2>Origen y campaña <span class="sub">(solo lectura)</span></h2>
          <div class="datos">{UTM.filter(([k]) => o[k]).map(([k, t]) => <Dato k={t}>{o[k]}</Dato>)}{!UTM.some(([k]) => o[k]) && <span class="sub">Sin datos de campaña.</span>}</div>
        </section>

        <section class="detalle">
          <h2>Contacto</h2>
          {ctBaja && <div class="aviso aviso-error">Baja RGPD{ct.baja_at ? ` el ${fecha(ct.baja_at)}` : ''}: {pidio ? 'ha pedido presupuesto él mismo; atender solo esta solicitud, sin comunicaciones comerciales.' : 'no llamar ni enviar comunicaciones comerciales.'}</div>}
          <fieldset disabled={busy || (ct ? !edita : !(crea && edita))} class="sin-borde">
            <label class="campo"><span class="etq">Nombre</span><input value={c.nombre} onInput={pc('nombre')} /></label>
            <div class="dos"><label class="campo"><span class="etq">Teléfono</span><input type="tel" value={c.telefono} onInput={pc('telefono')} /></label>
              <label class="campo"><span class="etq">Correo</span><input type="email" value={c.email} onInput={pc('email')} /></label></div>
            <div class="acciones">
              {(ct ? edita : crea && edita) && <button class="btn btn-sec" disabled={ct ? !Object.keys(cambiosC).length : !(c.nombre.trim() || c.telefono.trim() || c.email.trim())} onClick={guardarContacto}>{ct ? 'Guardar contacto' : 'Añadir contacto'}</button>}
              {ct && ct.telefono && (ctBaja && !pidio ? <button type="button" class="btn btn-sec" disabled title="Contacto de baja (RGPD)">Llamar</button>
                : <a class="btn btn-sec" href={`tel:${ct.telefono.replace(/\s/g, '')}`}>Llamar</a>)}
              {ct && ct.email && (ctBaja && !pidio ? <button type="button" class="btn btn-sec" disabled title="Contacto de baja (RGPD)">Escribir</button>
                : <a class="btn btn-sec" href={`mailto:${ct.email}`}>Escribir</a>)}
              {ct && !ctBaja && crea && edita && <button class="btn btn-ter" disabled={!ct.email_norm && !ct.telefono_norm} title={!ct.email_norm && !ct.telefono_norm ? 'Sin teléfono ni correo que excluir' : 'Excluir de comunicaciones (RGPD)'} onClick={() => setDialogo({ baja: true })}>Baja RGPD</button>}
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
  const [bajas, setBajas] = useState(new Set());
  const cargar = () => Promise.all([cargarEmpresas(), cargarOps(), cargarExclusiones()]).then(([e, o, x]) => { setEmps(e); setOps(o); setBajas(juegoBajas(x)); }).catch((e) => setError(msg(e)));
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
            { id: 'nombre', t: 'Nombre', f: (x) => <div class="trunc" title={x.nombre}>{deBaja(bajas, x) && <span class="chip chip-ko">Baja</span>} {x.nombre}</div>, v: (x) => x.nombre },
            { id: 'baja', t: 'Baja RGPD', f: (x) => (deBaja(bajas, x) ? 'Sí' : ''), v: (x) => (deBaja(bajas, x) ? 'Sí' : 'No'), cls: 'c-corta', agrupar: true },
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
            {deBaja(bajas, e) && <div class="aviso aviso-error">Baja RGPD: no llamar ni escribir (ver <a href="#/comercial/bajas">Bajas RGPD</a>).</div>}
            <div class="datos">
              <Dato k="Teléfono">{deBaja(bajas, e) ? e.telefono : tel(e.telefono)}</Dato>
              <Dato k="Correo">{e.email && (deBaja(bajas, e) ? e.email : <a href={`mailto:${e.email}`}>{e.email}</a>)}</Dato>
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

// ---------- 4. Agenda de visitas ----------
// Semana de lunes a viernes. Huecos de visita: martes y jueves de 9:00 a 17:00, franjas de 60 min (§2.4).
// Se puede agendar fuera de esos huecos, con aviso. Agendar = etapa «visita agendada» + visita_at (la base pone el
// plazo de presupuesto y la actividad). Google Calendar: enlace prellenado, como en la ficha.
const HORAS = [9, 10, 11, 12, 13, 14, 15, 16];
const DIAS_VISITA = [2, 4];   // martes y jueves (getDay)
export const enHorarioVisitas = (d) => DIAS_VISITA.includes(d.getDay()) && d.getHours() >= 9 && (d.getHours() < 16 || (d.getHours() === 16 && d.getMinutes() === 0));
const lunesDe = (d) => { const x = new Date(d); x.setHours(0, 0, 0, 0); x.setDate(x.getDate() - ((x.getDay() + 6) % 7)); return x; };
const masDias = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
const diaTxt = (d) => d.toLocaleDateString('es-ES', { weekday: 'short', day: 'numeric', month: 'short' }).replace(/\./g, '');

function Agenda() {
  const [ops, setOps] = useState(null);
  const [lunes, setLunes] = useState(() => lunesDe(new Date()));
  const [error, setError] = useState('');
  const [aviso, setAviso] = useState(null);   // { texto, op }
  const [dialogo, setDialogo] = useState(null);   // Date del hueco elegido
  const cargar = () => cargarOps().then(setOps).catch((e) => setError(msg(e)));
  useEffect(() => { cargar(); }, []);
  const edita = puede('comercial', 'editar');
  const dias = [0, 1, 2, 3, 4].map((i) => masDias(lunes, i));
  const finSemana = masDias(lunes, 7);
  const visitas = useMemo(() => (ops || []).filter((o) => o.visita_at && o.etapa !== 'perdido')
    .map((o) => ({ o, d: new Date(o.visita_at) })).filter(({ d }) => d >= lunes && d < finSemana).sort((a, b) => a.d - b.d), [ops, lunes]);
  const enHueco = (dia, h) => visitas.filter(({ d }) => d.toDateString() === dia.toDateString() && d.getHours() === h);
  const fuera = visitas.filter(({ d }) => d.getDay() === 0 || d.getDay() === 6 || !HORAS.includes(d.getHours()));
  const libres = dias.reduce((n, dia) => n + (DIAS_VISITA.includes(dia.getDay()) ? HORAS.filter((h) => !enHueco(dia, h).length && masDias(dia, 0).setHours(h) > Date.now()).length : 0), 0);
  const hoy = new Date().toDateString();
  if (!ops) return error ? <div class="aviso aviso-error" role="alert">{error}</div> : <Esqueleto n={10} />;
  return (
    <>
      <header class="cab"><div><h1>Agenda de visitas</h1><span class="sub">Huecos de visita: martes y jueves de 9:00 a 17:00 · {libres} libres esta semana</span></div></header>
      <div class="filtros">
        <button class="btn btn-sec btn-peq" onClick={() => setLunes(masDias(lunes, -7))} aria-label="Semana anterior">‹ Anterior</button>
        <button class="btn btn-sec btn-peq" onClick={() => setLunes(lunesDe(new Date()))}>Esta semana</button>
        <button class="btn btn-sec btn-peq" onClick={() => setLunes(masDias(lunes, 7))} aria-label="Semana siguiente">Siguiente ›</button>
        <b>{diaTxt(dias[0])} – {diaTxt(dias[4])}</b>
        <span class="ayuda"><i class="ag-muestra" aria-hidden="true" /> hueco disponible{edita ? ' · pulsa un hueco para agendar' : ''}</span>
      </div>
      {error && <div class="aviso aviso-error" role="alert">{error}</div>}
      {aviso && <div class="aviso aviso-ok" role="status">{aviso.texto} {aviso.op && <a href={urlCalendar(aviso.op)} target="_blank" rel="noopener">Añadir a Google Calendar</a>}</div>}
      <div class="agenda">
        {dias.map((dia) => {
          const deVisita = DIAS_VISITA.includes(dia.getDay());
          return (
            <section class={'ag-dia' + (deVisita ? ' ag-visita' : '') + (dia.toDateString() === hoy ? ' ag-hoy' : '')} aria-label={diaTxt(dia)}>
              <h2 class="ag-cab">{diaTxt(dia)}{deVisita && <span class="sub"> · visitas</span>}</h2>
              {HORAS.map((h) => {
                const vs = enHueco(dia, h);
                const cuando = new Date(dia); cuando.setHours(h, 0, 0, 0);
                const pasado = cuando.getTime() < Date.now();
                if (vs.length) return (
                  <div class="ag-hueco ocupado">
                    <span class="ag-hora">{h}:00</span>
                    {vs.map(({ o, d }) => <div class="ag-visita-op">
                      <a class="kanban-tit" href={`#/comercial/oportunidad/${o.id}`}>{nombreOp(o)}</a>
                      <span class="sub">{d.toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' })} · {o.codigo}{o.municipio ? ' · ' + o.municipio : ''}</span>
                      <span class="ag-pie"><Estado tono={TONO[o.etapa]}>{ETAPA[o.etapa]}</Estado><a class="sub" href={urlCalendar(o)} target="_blank" rel="noopener">Calendar</a></span>
                    </div>)}
                  </div>);
                const libre = deVisita && !pasado;
                return edita && !pasado
                  ? <button class={'ag-hueco libre' + (libre ? ' disponible' : '')} onClick={() => setDialogo(cuando)} aria-label={`${diaTxt(dia)} ${h}:00 · ${libre ? 'disponible' : 'fuera del horario de visitas'} · agendar`}>
                    <span class="ag-hora">{h}:00</span>{libre && <span class="sub">Disponible</span>}</button>
                  : <div class={'ag-hueco libre' + (libre ? ' disponible' : '') + (pasado ? ' pasado' : '')}><span class="ag-hora">{h}:00</span>{libre && <span class="sub">Disponible</span>}</div>;
              })}
            </section>);
        })}
      </div>
      {fuera.length > 0 && <>
        <h2>Otras visitas de la semana <span class="sub">(fuera de las franjas)</span></h2>
        <table class="mini"><tbody>{fuera.map(({ o, d }) => <tr><td>{diaTxt(d)} {d.toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' })}</td><td><a href={`#/comercial/oportunidad/${o.id}`}>{o.codigo} · {nombreOp(o)}</a></td><td class="num"><a href={urlCalendar(o)} target="_blank" rel="noopener">Calendar</a></td></tr>)}</tbody></table>
      </>}
      {dialogo && <DialogoAgendar cuando={dialogo} ops={ops} cerrar={() => setDialogo(null)}
        hecho={(op, texto) => { setDialogo(null); setAviso({ texto, op }); cargar(); }} />}
    </>
  );
}

// Elegir oportunidad (nuevo o contactado) para un hueco; la hora se puede retocar (con aviso si sale de mar/jue 9-17).
function DialogoAgendar({ cuando, ops, cerrar, hecho }) {
  const candidatas = useMemo(() => ops.filter((o) => o.etapa === 'nuevo' || o.etapa === 'contactado')
    .sort((a, b) => (a.etapa === b.etapa ? String(a.creado_en).localeCompare(String(b.creado_en)) : a.etapa === 'contactado' ? -1 : 1)), [ops]);
  const [id, setId] = useState('');
  const [hora, setHora] = useState(aLocal(cuando.toISOString()));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const d = hora ? new Date(hora) : null;
  const fueraHorario = d && !enHorarioVisitas(d);
  const op = candidatas.find((o) => o.id === id);
  const guardar = async (e) => {
    e.preventDefault();
    if (!op || !d) return;
    setBusy(true); setError('');
    try {
      const visita_at = deLocal(hora);
      await moverEtapa(op, 'visita_agendada', { visita_at });
      hecho({ ...op, visita_at }, `Visita agendada: ${nombreOp(op)}, ${fechaHora(visita_at)}.`);
    } catch (x) { setError(msg(x)); setBusy(false); }
  };
  return (
    <Dialogo titulo="Agendar visita" cerrar={cerrar}>
      <form onSubmit={guardar}>
        <label class="campo"><span class="etq">Oportunidad (nuevas y contactadas)</span>
          <select required value={id} onChange={(e) => setId(e.target.value)}><option value="">Elige la oportunidad…</option>
            {candidatas.map((o) => <option value={o.id}>{o.codigo} · {nombreOp(o)}{o.municipio ? ' (' + o.municipio + ')' : ''} · {ETAPA[o.etapa]}</option>)}</select></label>
        {!candidatas.length && <p class="sub">No hay oportunidades nuevas ni contactadas.</p>}
        <label class="campo"><span class="etq">Día y hora (visita de 60 min)</span><input type="datetime-local" required value={hora} onInput={(e) => setHora(e.target.value)} /></label>
        {fueraHorario && <div class="aviso aviso-error" role="status">Fuera del horario de visitas (martes y jueves de 9:00 a 17:00). Se puede agendar igualmente.</div>}
        {error && <div class="aviso aviso-error" role="alert">{error}</div>}
        <div class="acciones"><button class="btn btn-pri" disabled={busy || !op || !d}>{busy ? 'Guardando…' : 'Agendar visita'}</button>
          <button type="button" class="btn btn-sec" onClick={cerrar}>Cancelar</button></div>
      </form>
    </Dialogo>
  );
}

// ---------- 6. Indicadores ----------
// Desde v_crm_kpi y v_crm_embudo (security_invoker: RLS manda) y crm_gastos. Presupuesto de campaña: 1.500 €.
const CANALES = ['google', 'meta', 'instagram', 'carta', 'buzoneo', 'otro'];
const nivelGasto = (p) => (p >= 100 ? { tono: 'ko', t: 'Presupuesto agotado (100 %)' } : p >= 80 ? { tono: 'av', t: 'Aviso: más del 80 %' }
  : p >= 50 ? { tono: 'av', t: 'Aviso: más del 50 %' } : { tono: 'ok', t: 'Dentro de presupuesto' });

function Indicadores() {
  const [d, setD] = useState(null);
  const [error, setError] = useState('');
  const cargar = () => Promise.all([
    leer(supabase.from('v_crm_kpi').select('*').eq('marca', marcaActiva())),
    leer(supabase.from('v_crm_embudo').select('*').eq('marca', marcaActiva())),
    leerTodo(() => supabase.from('crm_gastos').select('id,fecha,canal,campana,importe,notas').eq('marca', marcaActiva()).order('fecha', { ascending: false }).order('id')),
  ]).then(([k, e, g]) => setD({ k: k[0] || {}, e, g })).catch((x) => setError(msg(x)));
  useEffect(() => { cargar(); }, []);
  if (!d) return error ? <div class="aviso aviso-error" role="alert">{error}</div> : <Esqueleto n={10} />;
  const { k, e } = d;
  const tope = Number(k.presupuesto_campana || 1500);
  const p = Number(k.pct_presupuesto || 0);
  const nv = nivelGasto(p);
  const suma = (c) => e.reduce((s, x) => s + Number(x[c] || 0), 0);
  const pasos = [['Entradas', suma('entradas')], ['Con visita', suma('con_visita')], ['Con presupuesto', suma('con_presupuesto')], ['Ganadas', suma('ganado')]];
  const maxPaso = Math.max(1, pasos[0][1]);
  const vencidos = Number(k.sin_contactar_24h || 0) + Number(k.presupuesto_vencido || 0);
  const origenes = [...e].sort((a, b) => b.entradas - a.entradas);
  return (
    <>
      <header class="cab"><div><h1>Indicadores</h1><span class="sub">Entradas, conversión y gasto de campañas frente al presupuesto de {eur(tope)}</span></div></header>
      {error && <div class="aviso aviso-error" role="alert">{error}</div>}
      <div class="tarjetas tarjetas-kpi">
        <Kpi e="Entradas" v={num(k.entradas || 0, 0)} nota={`${num(k.abiertas || 0, 0)} abiertas`} href="#/comercial/embudo" />
        <Kpi e="Visitas hechas" v={num(k.visitas || 0, 0)} href="#/comercial/agenda" />
        <Kpi e="Presupuestos enviados" v={num(k.presupuestos || 0, 0)} />
        <Kpi e="Ganadas" v={num(k.ganadas || 0, 0)} />
        <Kpi e="Vencidos" v={num(vencidos, 0)} falta={vencidos > 0} aviso={vencidos > 0} href="#/comercial/bandeja"
          nota={`${num(k.sin_contactar_24h || 0, 0)} sin contactar >24 h · ${num(k.presupuesto_vencido || 0, 0)} presupuestos`} />
        <Kpi e="Coste por visita" v={k.coste_por_visita == null ? '—' : eur(k.coste_por_visita)} nota={k.coste_por_visita == null ? 'Sin visitas todavía' : null} />
        <Kpi e="Coste por obra ganada" v={k.coste_por_obra_ganada == null ? '—' : eur(k.coste_por_obra_ganada)} nota={k.coste_por_obra_ganada == null ? 'Sin obras ganadas todavía' : null} />
        <Kpi e="Días medios a presupuesto" v={k.dias_medios_a_presupuesto == null ? '—' : num(k.dias_medios_a_presupuesto, 1)} nota="desde la visita" />
      </div>

      <section class="ind-bloque" aria-labelledby="ind-gasto">
        <h2 id="ind-gasto">Gasto en campañas</h2>
        <div class="gasto-cab"><b class="tarjeta-n">{eur(k.gasto_acumulado || 0)}</b><span class="sub">de {eur(tope)} · {pct(p)}</span><Estado tono={nv.tono}>{nv.t}</Estado></div>
        <div class="medidor" role="meter" aria-valuemin="0" aria-valuemax={tope} aria-valuenow={Number(k.gasto_acumulado || 0)} aria-label={`Gasto ${pct(p)} de ${eur(tope)}`}
          title={`${eur(k.gasto_acumulado || 0)} de ${eur(tope)} (${pct(p)})`}>
          <div class={'medidor-relleno m-' + nv.tono} style={{ width: Math.min(100, p) + '%' }} />
          {[50, 80, 100].map((u) => <i class="medidor-marca" style={{ left: `calc(${u}% - 1px)` }} />)}
        </div>
        <div class="medidor-eje" aria-hidden="true">{[50, 80].map((u) => <span style={{ left: u + "%" }}>{u} %</span>)}<span class="m-fin">100 %</span></div>
      </section>

      <div class="ind-dos">
        <section class="ind-bloque" aria-labelledby="ind-embudo">
          <h2 id="ind-embudo">Conversión por etapa</h2>
          <ol class="conversion">
            {pasos.map(([t, n], i) => <li title={`${t}: ${n}${i ? ` · ${pct(pasos[i - 1][1] ? (100 * n) / pasos[i - 1][1] : 0)} de la etapa anterior` : ''}`}>
              <span class="cv-t">{t}</span>
              <span class="cv-barra"><i style={{ width: (100 * n) / maxPaso + '%' }} /></span>
              <span class="cv-n"><b>{num(n, 0)}</b>{i > 0 && <span class="sub"> · {pct(pasos[i - 1][1] ? (100 * n) / pasos[i - 1][1] : 0)}</span>}</span>
            </li>)}
          </ol>
          <p class="sub">El porcentaje es sobre la etapa anterior. Ahora mismo: {ETAPAS.map(([et, t]) => `${t.toLowerCase()} ${suma(et)}`).join(' · ')}.</p>
        </section>

        <section class="ind-bloque" aria-labelledby="ind-origen">
          <h2 id="ind-origen">Por origen</h2>
          {origenes.length ? <div class="tabla-scroll"><table class="mini tabla-origen">
            <thead><tr><th>Origen</th><th class="num">Entradas</th><th class="num">Visitas</th><th class="num">Presup.</th><th class="num">Ganadas</th><th class="num">Perdidas</th><th class="num">Conv.</th></tr></thead>
            <tbody>{origenes.map((x) => <tr><td>{ORIGENES[x.origen] || x.origen}</td><td class="num">{x.entradas}</td><td class="num">{x.con_visita}</td><td class="num">{x.con_presupuesto}</td>
              <td class="num">{x.ganado}</td><td class="num">{x.perdido}</td><td class="num">{pct(x.entradas ? (100 * x.ganado) / x.entradas : 0)}</td></tr>)}</tbody>
          </table></div> : <p class="sub">Sin entradas todavía.</p>}
        </section>
      </div>

      <Gastos gastos={d.g} recargar={cargar} />
    </>
  );
}

// Alta y edición de crm_gastos (fecha, canal, campaña, importe, notas)
function Gastos({ gastos, recargar }) {
  const vacio = { id: null, fecha: hoyIso(), canal: '', campana: '', importe: '', notas: '' };
  const [f, setF] = useState(vacio);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [aviso, setAviso] = useState('');
  const crea = puede('comercial', 'crear');
  const edita = puede('comercial', 'editar');
  const puedeGuardar = f.id ? edita : crea;
  const p = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const listo = f.fecha && f.canal.trim() && f.importe !== '' && Number(f.importe) >= 0;
  const guardar = async (e) => {
    e.preventDefault();
    if (!listo || !puedeGuardar) return;
    setBusy(true); setError(''); setAviso('');
    const fila = { fecha: f.fecha, canal: f.canal.trim().toLowerCase(), campana: f.campana.trim() || null, importe: Number(f.importe), notas: f.notas.trim() || null };
    try {
      if (f.id) await actualizar('crm_gastos', f.id, fila);
      else await leer(supabase.from('crm_gastos').insert({ marca: marcaActiva(), ...fila }).select('id'));
      setAviso(f.id ? 'Gasto actualizado.' : 'Gasto añadido.'); setF(vacio); await recargar();
    } catch (x) { setError(msg(x)); }
    setBusy(false);
  };
  const total = gastos.reduce((s, g) => s + Number(g.importe || 0), 0);
  return (
    <section class="ind-bloque" aria-labelledby="ind-gastos">
      <h2 id="ind-gastos">Gastos de campañas <span class="sub">({gastos.length} · {eur(total)})</span></h2>
      {(crea || edita) && <form class="form-gasto" onSubmit={guardar}>
        <label class="campo"><span class="etq">Fecha</span><input type="date" required value={f.fecha} onInput={p('fecha')} /></label>
        <label class="campo"><span class="etq">Canal</span><input required list="canales-crm" value={f.canal} onInput={p('canal')} placeholder="google, meta…" /></label>
        <label class="campo"><span class="etq">Campaña</span><input value={f.campana} onInput={p('campana')} /></label>
        <label class="campo"><span class="etq">Importe (€)</span><input type="number" required min="0" step="0.01" value={f.importe} onInput={p('importe')} /></label>
        <label class="campo"><span class="etq">Notas</span><input value={f.notas} onInput={p('notas')} /></label>
        <div class="acciones"><button class="btn btn-pri" disabled={busy || !listo || !puedeGuardar}>{busy ? 'Guardando…' : f.id ? 'Guardar cambios' : 'Añadir gasto'}</button>
          {f.id && <button type="button" class="btn btn-sec" onClick={() => setF(vacio)}>Cancelar</button>}</div>
        <datalist id="canales-crm">{CANALES.map((c) => <option value={c} />)}</datalist>
      </form>}
      {error && <div class="aviso aviso-error" role="alert">{error}</div>}
      {aviso && <div class="aviso aviso-ok" role="status">{aviso}</div>}
      {gastos.length ? <div class="tabla-scroll"><table class="mini tabla-gastos">
        <thead><tr><th>Fecha</th><th>Canal</th><th>Campaña</th><th class="num">Importe</th><th>Notas</th>{edita && <th><span class="sr">Editar</span></th>}</tr></thead>
        <tbody>{gastos.map((g) => <tr class={f.id === g.id ? 'sel' : ''}><td>{fecha(g.fecha)}</td><td>{g.canal}</td><td>{g.campana}</td><td class="num">{eur(g.importe)}</td><td>{g.notas}</td>
          {edita && <td class="num"><button class="btn btn-ter btn-peq" onClick={() => { setAviso(''); setF({ id: g.id, fecha: g.fecha, canal: g.canal || '', campana: g.campana || '', importe: String(g.importe), notas: g.notas || '' }); }}>Editar</button></td>}</tr>)}</tbody>
      </table></div> : <p class="sub">Sin gastos registrados.</p>}
    </section>
  );
}

// ---------- 7. Bajas RGPD (crm_exclusiones, A7) ----------
// Lista de teléfonos y correos excluidos de toda comunicación comercial de Marès y alta manual. La base normaliza el
// dato (mismo criterio que los contactos) y marca la baja en los contactos con ese teléfono o correo (también en los
// que se creen después). Regla única (S10, etapa215): si la propia persona vuelve a pedir (web, llamada IA o correo) se
// crea o actualiza la oportunidad con el aviso «ha vuelto a pedir»; el contacto sigue de baja para campañas.
function Bajas() {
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
  const listo = !!(f.email.trim() || f.telefono.trim()) && (!f.email.trim() || /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(f.email.trim()))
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
      <header class="cab"><div><h1>Bajas RGPD</h1><span class="sub">Teléfonos y correos a los que no se envían comunicaciones comerciales. Si la propia persona vuelve a pedir presupuesto (web, llamada IA o correo), se crea la oportunidad con el aviso «ha vuelto a pedir» y se atiende solo esa solicitud.</span></div></header>
      {crea && <form class="form-gasto" onSubmit={guardar} aria-label="Nueva baja">
        <label class="campo"><span class="etq">Correo</span><input type="email" value={f.email} onInput={p('email')} /></label>
        <label class="campo"><span class="etq">Teléfono</span><input type="tel" value={f.telefono} onInput={p('telefono')} /></label>
        <label class="campo"><span class="etq">Administrador / nombre</span><input value={f.empresa} maxLength={200} onInput={p('empresa')} /></label>
        <label class="campo"><span class="etq">Motivo</span><select value={f.motivo} onChange={p('motivo')}>{Object.entries(MOTIVOS_BAJA).map(([k, x]) => <option value={k}>{x}</option>)}</select></label>
        <label class="campo"><span class="etq">Canal</span><input value={f.canal} maxLength={40} onInput={p('canal')} placeholder="teléfono, correo, carta…" /></label>
        <div class="acciones"><button class="btn btn-pri" disabled={busy || !listo}>{busy ? 'Guardando…' : 'Dar de baja'}</button></div>
      </form>}
      {error && <div class="aviso aviso-error" role="alert">{error}</div>}
      {aviso && <div class="aviso aviso-ok" role="status">{aviso}</div>}
      <div class="filtros"><input class="buscar" type="search" placeholder="Buscar correo, teléfono o nombre" aria-label="Buscar" value={q} onInput={(e) => setQ(e.target.value)} /></div>
      {exc === null ? <Esqueleto n={6} /> : filas.length ? <div class="tabla-scroll"><table class="mini tabla-gastos">
        <thead><tr><th>Fecha</th><th>Correo</th><th>Teléfono</th><th>Administrador / nombre</th><th>Motivo</th><th>Canal</th></tr></thead>
        <tbody>{filas.map((x) => <tr><td>{fecha(x.at)}</td><td>{x.email_norm || '—'}</td><td>{x.telefono_norm || '—'}</td><td>{x.empresa || '—'}</td>
          <td><span class="chip chip-ko">{(MOTIVOS_BAJA[x.motivo] || x.motivo).split(' (')[0]}</span></td><td>{x.canal || '—'}</td></tr>)}</tbody>
      </table></div> : <p class="sub">{exc.length ? 'Ninguna baja con esa búsqueda.' : 'Sin bajas registradas.'}</p>}
      <p class="sub">{exc ? `${filas.length} de ${exc.length}` : ''}</p>
    </>
  );
}
