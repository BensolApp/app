// Comercial de BENSOL (BEN-SIS-MEM-026): contactos objetivo, ficha con sus avisos, registro de llamadas, filtro previo a
// presupuesto (BEN-COM-FI-001), bajas y etiquetas. Solo se abre con la marca activa BENSOL (app.jsx).
// Las etiquetas salen de crm_listas y se cambian desde la pestaña Etiquetas. Quién y cuándo se verificó un teléfono o la
// oposición a publicidad lo pone la base. No envía nada ni llama solo.
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { supabase, leer, leerTodo, marcaActiva, puede } from './datos.js';
import { fecha, hoyIso } from './util.js';
import { Campo, Dato, Dividido, Esqueleto, Estado, TextoConEnlaces } from './comun.jsx';
import { TablaPro } from './tablapro.jsx';
import { Bajas, Dialogo, actualizar, cargarExclusiones, deBaja, fechaHora, juegoBajas, msg } from './comercial-comun.jsx';
import { PREGUNTAS, codigoEtiqueta, propuesta } from './filtro-obra.js';

const cargarContactos = () => leerTodo(() => supabase.from('crm_empresas').select('*').eq('marca', marcaActiva()).order('nombre').order('id'));
const cargarListas = () => leer(supabase.from('crm_listas').select('lista,codigo,etiqueta,orden,activo,fijo').eq('marca', marcaActiva()).order('orden').order('codigo'));
const cargarGente = () => leer(supabase.from('empleados').select('user_id,nombre').eq('marca', marcaActiva()));

const TONO_EMP = { contactado: 'av', interesado: 'in', colaborador: 'ok' };
const ETAPAS = { nuevo: 'Abierta', presupuesto_enviado: 'Oferta enviada', ganado: 'Ganada', perdido: 'Perdida' };
const TIPOS = { llamada: 'Llamada', nota: 'Nota', cambio_etapa: 'Situación', sistema: 'Sistema', email: 'Correo', whatsapp: 'WhatsApp', visita: 'Visita' };
const PASO = { oferta: 'Acordar antes la fecha en que el cliente contestará.', estimacion: 'Con horquilla por m² y sin mediciones. La oferta completa, cuando resuelva lo que falta.', volver: 'No se presupuesta: se apunta y se le vuelve a llamar.' };
const DIAS_VOLVER = 75;   // «2-3 meses»
const enDias = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const norm = (t) => (t || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
const dia = (t) => new Date(t).toLocaleDateString('es-ES', { day: '2-digit', month: '2-digit', year: 'numeric' });
const web = (u) => (/^https?:\/\//.test(u || '') ? <a href={u} target="_blank" rel="noopener">{u.replace(/^https?:\/\//, '')}</a> : u);

// Etiquetas de una lista: todas (para leer lo antiguo) o solo las activas, más la que ya tenga el registro
const etiquetas = (filas) => ({
  de: (lista) => filas.filter((x) => x.lista === lista),
  activas: (lista, actual) => filas.filter((x) => x.lista === lista && (x.activo || x.codigo === actual)),
  t: (lista, codigo) => { const x = filas.find((y) => y.lista === lista && y.codigo === codigo); return x ? x.etiqueta : codigo || ''; },
  orden: (lista, codigo) => { const i = filas.filter((y) => y.lista === lista).findIndex((y) => y.codigo === codigo); return i < 0 ? 999 : i; },
});
const Opciones = ({ L, lista, actual }) => L.activas(lista, actual).map((x) => <option value={x.codigo}>{x.etiqueta}</option>);

const sinVerificar = (e) => !e.oposicion || e.oposicion === 'sin_verificar';
const noLlamar = (e, bajas) => e.oposicion === 'opuesto' || deBaja(bajas, e);
const paraHoy = (e, bajas) => !!e.proximo_seguimiento && e.proximo_seguimiento <= hoyIso() && !noLlamar(e, bajas);

// Avisos del módulo (lista «aviso»): recuerdan algo antes de llamar; no impiden nada
const AvisosModulo = ({ L }) => L.activas('aviso').map((x) => <div class="aviso aviso-confirmar aviso-modulo" role="note">{x.etiqueta}</div>);

const usarMovil = () => {
  const [movil, setMovil] = useState(() => matchMedia('(max-width: 900px)').matches);
  useEffect(() => { const m = matchMedia('(max-width: 900px)'); const h = () => setMovil(m.matches); m.addEventListener('change', h); return () => m.removeEventListener('change', h); }, []);
  return movil;
};

export function ComercialBensol({ vista, foco }) {
  const [d, setD] = useState(null);   // { contactos, listas, bajas, gente }
  const [error, setError] = useState('');
  const [fl, setFl] = useState({ hoy: false, segmento: '', estado: '', prioridad: '', q: '' });
  const [nuevo, setNuevo] = useState(false);
  const movil = usarMovil();
  const cargar = () => Promise.all([cargarContactos(), cargarListas(), cargarExclusiones(), cargarGente()])
    .then(([contactos, listas, exc, gente]) => { setD({ contactos, listas, bajas: juegoBajas(exc), gente: new Map(gente.map((g) => [g.user_id, g.nombre])) }); setError(''); })
    .catch((e) => setError('No se pudo cargar Comercial: ' + msg(e)));
  useEffect(() => { cargar(); }, [vista === 'contacto' ? 'contactos' : vista]);
  const L = useMemo(() => etiquetas(d ? d.listas : []), [d]);
  const fallo = error && <div class="aviso aviso-error" role="alert">{error} <button class="btn btn-sec btn-peq" onClick={cargar}>Reintentar</button></div>;
  if (!d) return error ? <><header class="cab"><h1>Comercial</h1></header>{fallo}</> : <Esqueleto n={12} />;
  const v = ['bajas', 'etiquetas'].includes(vista) ? vista : 'contactos';
  const id = vista === 'contacto' ? foco : '';
  const poner = (e) => setD((x) => ({ ...x, contactos: x.contactos.map((c) => (c.id === e.id ? e : c)) }));
  const ficha = id && <Ficha key={id} id={id} e={d.contactos.find((c) => c.id === id)} L={L} bajas={d.bajas} gente={d.gente} poner={poner} recargar={cargar} movil={movil} />;
  if (movil && ficha) return <>{fallo}{ficha}</>;
  const motivos = Object.fromEntries(L.de('motivo_baja').map((x) => [x.codigo, x.etiqueta]));
  return (
    <div class="com-bensol">
      {fallo}
      <AvisosModulo L={L} />
      <nav class="pestanas" aria-label="Comercial">
        {[['contactos', 'Contactos'], ['bajas', 'Bajas'], ['etiquetas', 'Etiquetas']].map(([k, t]) => <a href={`#/comercial/${k}`} class={v === k ? 'on' : ''} aria-current={v === k ? 'page' : undefined}>{t}</a>)}
      </nav>
      {v === 'bajas' ? <Bajas motivos={motivos} elegibles={Object.fromEntries(L.activas('motivo_baja').map((x) => [x.codigo, x.etiqueta]))} quien="Empresa / nombre"
        texto="Teléfonos y correos a los que BENSOL no llama ni escribe con fines comerciales." />
        : v === 'etiquetas' ? <Etiquetas filas={d.listas} recargar={cargar} />
        : <Contactos d={d} L={L} fl={fl} setFl={setFl} id={id} ficha={ficha} movil={movil} alta={() => setNuevo(true)} />}
      {nuevo && <FormContacto L={L} cerrar={() => setNuevo(false)} hecho={async (nid) => { setNuevo(false); await cargar(); location.hash = `#/comercial/contacto/${nid}`; }} />}
    </div>
  );
}

// ---------- Lista ----------
function ChipsAviso({ e, L, bajas }) {
  if (noLlamar(e, bajas)) return <span class="chip chip-ko">No llamar</span>;
  return <span class="avisos">{!e.tel_verificado && <span class="chip chip-aviso">Teléfono sin verificar</span>}{sinVerificar(e) && <span class="chip chip-aviso" title={L.t('oposicion', 'sin_verificar')}>Oposición sin verificar</span>}</span>;
}
function Contactos({ d, L, fl, setFl, id, ficha, movil, alta }) {
  const { contactos, bajas } = d;
  const poner = (k, v) => setFl({ ...fl, [k]: v });
  const nHoy = contactos.filter((e) => paraHoy(e, bajas)).length;
  const filas = useMemo(() => contactos.filter((e) => (!fl.hoy || paraHoy(e, bajas)) && ['segmento', 'estado', 'prioridad'].every((k) => !fl[k] || e[k] === fl[k])
    && (!fl.q || norm(`${e.nombre} ${e.municipio || ''} ${e.telefono || ''} ${e.email || ''} ${e.senal_obra || ''}`).includes(norm(fl.q))))
    .sort((a, b) => L.orden('prioridad', a.prioridad) - L.orden('prioridad', b.prioridad) || a.nombre.localeCompare(b.nombre, 'es')), [contactos, fl, L]);
  const LISTAS = [['segmento', 'Segmento', 'Todos los segmentos'], ['estado', 'Estado', 'Todos los estados'], ['prioridad', 'Prioridad', 'Todas las prioridades']];
  const seguimiento = (x) => <span class={paraHoy(x, bajas) ? 'falta' : ''}>{fecha(x.proximo_seguimiento) || '—'}</span>;
  return (
    <>
      <header class="cab"><div><h1>Contactos</h1><span class="sub">Empresas a las que llamar, con su señal de obra y el próximo seguimiento</span></div>
        {puede('comercial', 'crear') && <button class="btn btn-pri" onClick={alta}>Nuevo contacto</button>}</header>
      <div class="filtros">
        <button class={'btn btn-sec' + (fl.hoy ? ' on' : '')} aria-pressed={fl.hoy} onClick={() => poner('hoy', !fl.hoy)}>Para hoy ({nHoy})</button>
        <input class="buscar" type="search" placeholder="Buscar empresa, municipio, señal, teléfono" aria-label="Buscar" value={fl.q} onInput={(e) => poner('q', e.target.value)} />
        {LISTAS.map(([k, t, todos]) => <select value={fl[k]} aria-label={t} onChange={(e) => poner(k, e.target.value)}><option value="">{todos}</option><Opciones L={L} lista={k} actual={fl[k]} /></select>)}
      </div>
      {movil ? <div class="com-tarjetas">
        {filas.map((x) => <a class="tarjeta" key={x.id} href={`#/comercial/contacto/${x.id}`}>
          <span class="com-linea"><b>{x.nombre}</b><Estado tono={TONO_EMP[x.estado]}>{L.t('estado', x.estado)}</Estado></span>
          <span class="sub">{[L.t('segmento', x.segmento), x.municipio, `Prioridad ${L.t('prioridad', x.prioridad).toLowerCase() || '—'}`].filter(Boolean).join(' · ')}</span>
          {x.senal_obra && <span class="com-senal">{x.senal_fecha && <b>{fecha(x.senal_fecha)} </b>}{x.senal_obra}</span>}
          <span class="com-linea"><span class="sub">Seguimiento {seguimiento(x)}</span><ChipsAviso e={x} L={L} bajas={bajas} /></span>
        </a>)}
        {!filas.length && <p class="sub">Ningún contacto con estos filtros.</p>}
        <p class="sub">{filas.length} de {contactos.length}</p>
      </div> : <Dividido>
        <TablaPro id="crm-contactos-bensol" filas={filas} sel={id} onSel={(x) => location.replace(`#/comercial/contacto/${x}`)} vacio="Ningún contacto con estos filtros."
          filtros={fl} ponFiltros={(x) => setFl({ ...fl, ...x })} pie={`${filas.length} de ${contactos.length}`}
          chips={[fl.hoy && { t: 'Para hoy', quitar: () => poner('hoy', false) }, ...LISTAS.map(([k, t]) => fl[k] && { t: `${t}: ${L.t(k, fl[k])}`, quitar: () => poner(k, '') })].filter(Boolean)}
          cols={[
            { id: 'nombre', t: 'Empresa', f: (x) => <div class="trunc" title={x.nombre}>{x.nombre}</div>, v: (x) => x.nombre },
            { id: 'prioridad', t: 'Prior.', f: (x) => L.t('prioridad', x.prioridad) || '—', v: (x) => L.orden('prioridad', x.prioridad) + 1, cls: 'c-corta' },
            { id: 'seguimiento', t: 'Seguimiento', f: seguimiento, v: (x) => x.proximo_seguimiento, cls: 'c-fecha' },
            { id: 'estado', t: 'Estado', f: (x) => <Estado tono={TONO_EMP[x.estado]}>{L.t('estado', x.estado)}</Estado>, v: (x) => L.t('estado', x.estado), cls: 'c-numero', agrupar: true },
            { id: 'senal', t: 'Señal de obra', f: (x) => <div class="trunc" title={x.senal_obra || ''}>{x.senal_fecha && <b>{fecha(x.senal_fecha)} </b>}{x.senal_obra || '—'}</div>, v: (x) => x.senal_obra },
            { id: 'segmento', t: 'Segmento', f: (x) => L.t('segmento', x.segmento), v: (x) => L.t('segmento', x.segmento), cls: 'c-numero', agrupar: true },
            { id: 'senal_fecha', t: 'Fecha señal', f: (x) => fecha(x.senal_fecha) || '—', v: (x) => x.senal_fecha, cls: 'c-fecha', oculta: true },
            { id: 'avisos', t: 'Avisos', f: (x) => <ChipsAviso e={x} L={L} bajas={bajas} />, v: (x) => (noLlamar(x, bajas) ? 'No llamar' : [!x.tel_verificado && 'Teléfono sin verificar', sinVerificar(x) && 'Oposición sin verificar'].filter(Boolean).join(' · ')), cls: 'c-ancha c-avisos', oculta: true },
            { id: 'municipio', t: 'Municipio', f: (x) => x.municipio, v: (x) => x.municipio, cls: 'c-numero', agrupar: true, oculta: true },
            { id: 'telefono', t: 'Teléfono', f: (x) => x.telefono, v: (x) => x.telefono, cls: 'c-numero', oculta: true },
            { id: 'email', t: 'Correo', f: (x) => x.email, v: (x) => x.email, cls: 'c-ancha', oculta: true },
          ]} />
        <aside class="detalle" aria-label="Contacto seleccionado">{ficha || <p class="sub">Elige un contacto de la lista (↑ ↓).</p>}</aside>
      </Dividido>}
    </>
  );
}

// ---------- Ficha ----------
function Ficha({ id, e, L, bajas, gente, poner, recargar, movil }) {
  const [ops, setOps] = useState([]);
  const [acts, setActs] = useState(null);
  const [error, setError] = useState('');
  const [aviso, setAviso] = useState('');
  const [busy, setBusy] = useState(false);
  const [dialogo, setDialogo] = useState('');   // 'llamada' | 'editar' | 'comprobar'
  const [nota, setNota] = useState('');
  const [obra, setObra] = useState(null);       // título de la obra que se añade
  const edita = puede('comercial', 'editar'), crea = puede('comercial', 'crear');
  // Al abrir se vuelve a leer el contacto: el seguimiento que propone «Registrar llamada» es el que hay ahora
  const cargar = async () => {
    try {
      const [[c], o] = await Promise.all([
        leer(supabase.from('crm_empresas').select('*').eq('id', id).eq('marca', marcaActiva())),
        leer(supabase.from('crm_oportunidades').select('*').eq('empresa_id', id).eq('marca', marcaActiva()).order('creado_en', { ascending: false })),
      ]);
      const donde = [`empresa_id.eq.${id}`, o.length && `oportunidad_id.in.(${o.map((x) => x.id).join(',')})`].filter(Boolean).join(',');
      const a = await leer(supabase.from('crm_actividades').select('id,tipo,resultado,texto,at,por').eq('marca', marcaActiva()).or(donde).order('at', { ascending: false }).limit(200));
      setOps(o); setActs(a); if (c) poner(c);
    } catch (x) { setError(msg(x)); setActs((a) => a || []); }
  };
  useEffect(() => { cargar(); if (movil) scrollTo(0, 0); }, []);
  // Mensajes fijos abajo: la ficha es larga y no debe moverse al contestar; el de «hecho» se quita solo
  useEffect(() => { if (!aviso) return; const t = setTimeout(() => setAviso(''), 5000); return () => clearTimeout(t); }, [aviso]);
  const hacer = async (fn, ok) => {
    setBusy(true); setError(''); setAviso('');
    try { await fn(); setAviso(ok); await cargar(); } catch (x) { setError(msg(x)); }
    setBusy(false);
  };
  const volver = movil && <a class="btn btn-sec btn-peq com-volver" href="#/comercial/contactos">‹ Contactos</a>;
  if (!e) return <div class="vacio" role="alert"><h1>Contacto no encontrado</h1><p class="sub">No existe o no tienes permiso para verlo.</p>{volver}</div>;
  const cambia = (cambios, ok) => hacer(() => actualizar('crm_empresas', id, cambios), ok);
  const baja = deBaja(bajas, e), no = noLlamar(e, bajas), pide = !no && sinVerificar(e);
  const firma = (por, en) => (en ? ` · ${gente.get(por) || 'Usuario'}, ${dia(en)}` : '');
  const enlaceTel = e.telefono && 'tel:' + e.telefono.replace(/[^\d+]/g, '');
  const Titulo = movil ? 'h1' : 'h2';
  return (
    <div class="com-ficha">
      {volver}
      <span class="etq">{[L.t('segmento', e.segmento), e.municipio, e.prioridad && `Prioridad ${L.t('prioridad', e.prioridad).toLowerCase()}`].filter(Boolean).join(' · ')}</span>
      <Titulo class="com-nombre">{e.nombre}</Titulo>
      <Estado tono={TONO_EMP[e.estado]}>{L.t('estado', e.estado)}</Estado>
      {(error || aviso) && <div class={'com-toast aviso ' + (error ? 'aviso-error' : 'aviso-ok')} role={error ? 'alert' : 'status'}>{error || aviso} <button class="btn btn-ter btn-peq" onClick={() => { setError(''); setAviso(''); }}>Cerrar</button></div>}

      <section aria-label="Antes de llamar">
        <AvisosModulo L={L} />
        {baja && <div class="aviso aviso-error">Baja: no llamar ni escribir (ver <a href="#/comercial/bajas">Bajas</a>).</div>}
        <div class={'com-marca' + (e.tel_verificado ? '' : ' aviso-ambar')}>
          <span>{e.tel_verificado ? <>Teléfono verificado<span class="sub">{firma(e.tel_verificado_por, e.tel_verificado_en)}</span></> : <b>Teléfono sin verificar</b>}</span>
          {edita && (e.tel_verificado ? <button class="btn btn-ter btn-peq" disabled={busy} onClick={() => cambia({ tel_verificado: false }, 'Teléfono: sin verificar.')}>Quitar</button>
            : e.telefono && <button class="btn btn-sec btn-peq" disabled={busy} onClick={() => cambia({ tel_verificado: true }, 'Teléfono verificado.')}>Marcar verificado</button>)}
        </div>
        <div class={'com-marca' + (e.oposicion === 'opuesto' ? ' aviso-error' : sinVerificar(e) ? ' aviso-ambar' : '')}>
          <span>{sinVerificar(e) || e.oposicion === 'opuesto' ? <b>{L.t('oposicion', e.oposicion || 'sin_verificar')}</b> : L.t('oposicion', e.oposicion)}<span class="sub">{firma(e.oposicion_por, e.oposicion_en)}</span></span>
          {edita && <select aria-label="Oposición a publicidad" disabled={busy} value={e.oposicion || 'sin_verificar'} onChange={(x) => cambia({ oposicion: x.target.value }, 'Oposición a publicidad: guardado.')}><Opciones L={L} lista="oposicion" actual={e.oposicion} /></select>}
        </div>
        <div class="acciones com-llamar">
          {!e.telefono ? <button class="btn btn-pri" disabled={!edita} onClick={() => setDialogo('editar')}>Añadir teléfono</button>
            : no ? <button class="btn btn-pri" disabled title="No quiere llamadas comerciales">Llamar</button>
            : pide ? <button class="btn btn-pri" onClick={() => setDialogo('comprobar')}>Llamar</button>
            : <a class="btn btn-pri" href={enlaceTel}>Llamar</a>}
          {crea && edita && <button class="btn btn-sec" onClick={() => setDialogo('llamada')}>Registrar llamada</button>}
          {edita && <button class="btn btn-ter" onClick={() => setDialogo('editar')}>Editar</button>}
        </div>
      </section>

      <div class="datos">
        <Dato k="Preguntar por">{e.preguntar_por || '—'}</Dato>
        <Dato k="Próximo seguimiento"><span class={paraHoy(e, bajas) ? 'falta' : ''}>{fecha(e.proximo_seguimiento) || '—'}</span></Dato>
        <Dato k="Teléfono">{e.telefono || 'Sin teléfono'}</Dato>
        <Dato k="Correo">{e.email && !no && !pide ? <a href={`mailto:${e.email}`}>{e.email}</a> : e.email || '—'}</Dato>
      </div>
      <div class="com-textos">
        <Dato k="Objetivo de la llamada">{e.objetivo || '—'}</Dato>
        <Dato k={`Señal de obra${e.senal_fecha ? ' · ' + fecha(e.senal_fecha) : ''}`}>{e.senal_obra || '—'}</Dato>
        {e.notas && <Dato k="Notas">{e.notas}</Dato>}
        {e.fuente_url && <Dato k="Fuente"><TextoConEnlaces texto={e.fuente_url} /></Dato>}
        {e.web && <Dato k="Web">{web(e.web)}</Dato>}
      </div>

      <h2>Obra posible</h2>
      {ops.map((o) => <Filtro key={o.id} o={o} e={e} L={L} edita={edita} busy={busy} hacer={hacer} />)}
      {crea && edita && (obra === null ? <button class="btn btn-sec" onClick={() => setObra('')}>{ops.length ? 'Otra obra' : 'Añadir obra'}</button>
        : <form class="com-alta" onSubmit={(x) => { x.preventDefault(); if (obra.trim()) hacer(async () => { await leer(supabase.from('crm_oportunidades').insert({ marca: marcaActiva(), empresa_id: id, titulo: obra.trim(), municipio: e.municipio || null, origen: 'crm', etapa: 'nuevo' }).select('id')); setObra(null); }, 'Obra añadida.'); }}>
          <input value={obra} maxLength={200} aria-label="Obra y municipio" placeholder="Obra y municipio" ref={(x) => x && !x.value && x.focus()} onInput={(x) => setObra(x.target.value)} />
          <button class="btn btn-pri" disabled={busy || !obra.trim()}>Añadir</button><button type="button" class="btn btn-ter" onClick={() => setObra(null)}>Cancelar</button>
        </form>)}

      <h2>Historial</h2>
      {crea && <form class="com-alta" onSubmit={(x) => { x.preventDefault(); if (nota.trim()) hacer(async () => { await leer(supabase.from('crm_actividades').insert({ marca: marcaActiva(), empresa_id: id, tipo: 'nota', texto: nota.trim() }).select('id')); setNota(''); }, 'Nota añadida.'); }}>
        <input value={nota} maxLength={4000} aria-label="Nota" placeholder="Añadir una nota" onInput={(x) => setNota(x.target.value)} />
        <button class="btn btn-sec" disabled={busy || !nota.trim()}>Añadir</button>
      </form>}
      {!acts ? <Esqueleto n={3} /> : <ol class="historial">
        {acts.map((a) => <li key={a.id}><span class="chip">{TIPOS[a.tipo] || a.tipo}</span> <span class="sub">{fechaHora(a.at)}{gente.get(a.por) ? ' · ' + gente.get(a.por) : ''}</span>
          {a.resultado && <div><b>{L.t('resultado_llamada', a.resultado)}</b></div>}
          {a.texto && <div>{a.tipo === 'cambio_etapa' ? a.texto.replace(/^(\w+) → (\w+)/, (m, x, y) => `${ETAPAS[x] || x} → ${ETAPAS[y] || y}`) : a.texto}</div>}</li>)}
        {!acts.length && <li class="sub">Sin llamadas ni notas todavía.</li>}
      </ol>}

      {dialogo === 'comprobar' && <Dialogo titulo="Antes de llamar" cerrar={() => setDialogo('')}>
        <p><b>{L.t('oposicion', 'sin_verificar')}.</b> ¿Has comprobado que {e.nombre} no se opone a recibir publicidad?</p>
        <div class="acciones">
          {edita && <button class="btn btn-pri" disabled={busy} onClick={() => { setDialogo(''); cambia({ oposicion: 'verificada' }, 'Comprobado: ya puedes llamar.'); }}>Sí, marcar como comprobado</button>}
          <a class="btn btn-sec" href={enlaceTel} onClick={() => setDialogo('')}>Llamar sin comprobar</a>
          <button class="btn btn-ter" onClick={() => setDialogo('')}>Cancelar</button>
        </div>
      </Dialogo>}
      {dialogo === 'llamada' && <Llamada e={e} L={L} cerrar={() => setDialogo('')} hecho={async (t) => { setDialogo(''); setError(''); setAviso(t); await recargar(); await cargar(); }} />}
      {dialogo === 'editar' && <FormContacto e={e} L={L} cerrar={() => setDialogo('')} hecho={async () => { setDialogo(''); setError(''); setAviso('Datos guardados.'); await cargar(); }} />}
    </div>
  );
}

// ---------- Filtro previo a presupuesto, por obra ----------
function Filtro({ o, e, L, edita, busy, hacer }) {
  const [perdida, setPerdida] = useState(false);
  const [volver, setVolver] = useState(() => enDias(DIAS_VOLVER));
  const guardar = (cambios, ok = 'Obra guardada.') => hacer(() => actualizar('crm_oportunidades', o.id, cambios), ok);
  const auto = propuesta(o), res = o.filtro_resultado || auto;
  const faltan = PREGUNTAS.filter(([k]) => o[k] == null).length, si = PREGUNTAS.filter(([k]) => o[k]).length;
  return (
    <section class="com-filtro" aria-label={o.titulo || o.codigo}>
      <div class="com-linea"><b>{o.titulo || o.codigo}</b><span class="sub">{o.codigo}</span></div>
      <fieldset class="sin-borde" disabled={!edita || busy}>
        {PREGUNTAS.map(([k, t, pregunta, bien, mal]) => (
          <div class="com-pregunta" key={k}>
            <div><b>{t}</b><div>{pregunta}</div><div class="sub">Sí: {bien}. No: {mal}.</div></div>
            <div class="segmentos" role="group" aria-label={t}>
              {[[true, 'Sí'], [false, 'No']].map(([v, x]) => <button type="button" class={o[k] === v ? 'on' : ''} aria-pressed={o[k] === v} onClick={() => guardar({ [k]: o[k] === v ? null : v }, '')}>{x}</button>)}
            </div>
          </div>))}
        <p class="sub">Marcar «Sí» solo si la respuesta es concreta. Una duda cuenta como «No».</p>
        <div class="com-resultado" role="status"><span class="etq">Qué se entrega · {si} de 5 «Sí»</span>
          <b>{res ? L.t('resultado_filtro', res) : `Faltan ${faltan} preguntas`}</b>{PASO[res] && <div class="sub">{PASO[res]}</div>}</div>
        {res === 'volver' && <div class="com-alta"><input type="date" aria-label="Volver a llamar el" value={volver} min={hoyIso()} onInput={(x) => setVolver(x.target.value)} />
          <button type="button" class="btn btn-sec" disabled={!volver || volver === e.proximo_seguimiento} onClick={() => hacer(() => actualizar('crm_empresas', e.id, { proximo_seguimiento: volver }), `Volver a llamar el ${fecha(volver)}.`)}>Poner seguimiento</button></div>}
        <div class="dos">
          <Campo k="Cambiar lo que se entrega"><select value={o.filtro_resultado || ''} onChange={(x) => guardar({ filtro_resultado: x.target.value || null })}><option value="">Según las respuestas</option><Opciones L={L} lista="resultado_filtro" actual={o.filtro_resultado} /></select></Campo>
          <Campo k="Situación"><select value={o.etapa} onChange={(x) => { const v = x.target.value; if (v === 'perdido') { x.target.value = o.etapa; setPerdida(true); } else guardar({ etapa: v, motivo_perdida: null }, `Situación: ${ETAPAS[v].toLowerCase()}.`); }}>
            {!ETAPAS[o.etapa] && <option value={o.etapa}>{o.etapa}</option>}{Object.entries(ETAPAS).map(([k, t]) => <option value={k}>{t}</option>)}</select></Campo>
        </div>
      </fieldset>
      {o.motivo_perdida && <p class="sub">Motivo: {o.motivo_perdida}</p>}
      {perdida && <Perdida L={L} cerrar={() => setPerdida(false)} guardar={(motivo) => { setPerdida(false); guardar({ etapa: 'perdido', motivo_perdida: motivo }, 'Obra perdida: motivo guardado.'); }} />}
    </section>
  );
}
function Perdida({ L, cerrar, guardar }) {
  const [m, setM] = useState('');
  const [otro, setOtro] = useState('');
  const texto = m === 'otro' ? otro.trim() : L.t('motivo_perdida', m);   // se guarda el texto: renombrar la etiqueta no cambia lo ya escrito
  return (
    <Dialogo titulo="Obra perdida" cerrar={cerrar}>
      <form onSubmit={(x) => { x.preventDefault(); if (texto) guardar(texto); }}>
        <Campo k="Motivo (obligatorio)"><select required value={m} onChange={(x) => setM(x.target.value)}><option value="">Elige el motivo…</option><Opciones L={L} lista="motivo_perdida" /></select></Campo>
        {m === 'otro' && <Campo k="¿Cuál?"><input required maxLength={200} value={otro} onInput={(x) => setOtro(x.target.value)} /></Campo>}
        <div class="acciones"><button class="btn btn-pri" disabled={!texto}>Guardar</button><button type="button" class="btn btn-sec" onClick={cerrar}>Cancelar</button></div>
      </form>
    </Dialogo>
  );
}

// ---------- Registrar llamada ----------
// crm_registrar_llamada lo guarda todo de una vez y escribe siempre el próximo seguimiento (también vacío): por eso se
// parte del que ya hay. La clave es la misma si se reintenta: no se duplica la llamada.
function Llamada({ e, L, cerrar, hecho }) {
  const clave = useRef(crypto.randomUUID());
  const [f, setF] = useState({ resultado: '', texto: '', estado: e.estado, proximo: e.proximo_seguimiento || '', no: false });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const p = (k) => (x) => setF({ ...f, [k]: x.target.value });
  const salir = () => { if (!(f.resultado || f.texto || f.no) || confirm('¿Cerrar sin guardar la llamada?')) cerrar(); };
  const guardar = async (x) => {
    x.preventDefault();
    if (!f.resultado || busy) return;
    setBusy(true); setError('');
    try {
      await leer(supabase.rpc('crm_registrar_llamada', { p_empresa: e.id, p_clave: clave.current, p_resultado: f.resultado, p_texto: f.texto.trim() || null, p_estado: f.estado, p_proximo: f.proximo || null, p_no_llamar: f.no }));
      hecho(f.no ? 'Llamada guardada y baja registrada: no se le vuelve a llamar.' : 'Llamada guardada.');
    } catch (y) { setError('No se guardó: ' + msg(y) + '. Lo escrito sigue aquí; vuelve a intentarlo.'); setBusy(false); }
  };
  return (
    <Dialogo titulo={`Registrar llamada · ${e.nombre}`} cerrar={salir}>
      <form onSubmit={guardar}>
        <Campo k="Resultado"><select required value={f.resultado} onChange={p('resultado')}><option value="">Elige el resultado…</option><Opciones L={L} lista="resultado_llamada" /></select></Campo>
        <Campo k="Qué se habló"><textarea rows="3" maxLength={4000} value={f.texto} onInput={p('texto')} /></Campo>
        <label class="check com-no"><input type="checkbox" checked={f.no} onChange={(x) => setF({ ...f, no: x.target.checked })} /> Pide que no le llamemos más</label>
        {f.no ? <div class="aviso aviso-error">Al guardar queda de baja en BENSOL: se quita el seguimiento, pasa a «{L.t('estado', 'descartado')}» y no se le puede volver a llamar.</div> : <>
          <Campo k="Estado"><select value={f.estado} onChange={p('estado')}><Opciones L={L} lista="estado" actual={f.estado} /></select></Campo>
          {f.estado === 'sin_contactar' && <p class="sub">Si has hablado con alguien, cambia el estado.</p>}
          <Campo k="Próximo seguimiento"><input type="date" value={f.proximo} onInput={p('proximo')} /></Campo>
          <div class="acciones com-fechas">{[['+7 días', 7], ['+21 días', 21], ['2-3 meses', DIAS_VOLVER]].map(([t, n]) => <button type="button" class="btn btn-sec btn-peq" onClick={() => setF({ ...f, proximo: enDias(n) })}>{t}</button>)}
            {f.proximo && <button type="button" class="btn btn-ter btn-peq" onClick={() => setF({ ...f, proximo: '' })}>Quitar fecha</button>}</div>
          {(!f.proximo || f.proximo <= hoyIso()) && <p class="sub">{f.proximo ? 'Esa fecha es de hoy o ya ha pasado: elige la siguiente.' : 'Se guarda sin próximo seguimiento.'}</p>}
        </>}
        {error && <div class="aviso aviso-error" role="alert">{error}</div>}
        <div class="acciones"><button class="btn btn-pri" disabled={busy || !f.resultado}>{busy ? 'Guardando…' : f.no ? 'Guardar y dar de baja' : 'Guardar llamada'}</button><button type="button" class="btn btn-sec" onClick={salir}>Cancelar</button></div>
      </form>
    </Dialogo>
  );
}

// ---------- Alta y edición ----------
const CAMPOS = ['nombre', 'segmento', 'prioridad', 'estado', 'proximo_seguimiento', 'municipio', 'telefono', 'email', 'web', 'preguntar_por', 'objetivo', 'senal_obra', 'senal_fecha', 'fuente_url', 'notas'];
function FormContacto({ e, L, cerrar, hecho }) {
  const ini = useMemo(() => Object.fromEntries(CAMPOS.map((k) => [k, (e && e[k]) || (!e && k === 'estado' ? 'sin_contactar' : '')])), []);
  const [f, setF] = useState(ini);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const cambios = Object.fromEntries(CAMPOS.filter((k) => f[k].trim() !== ini[k]).map((k) => [k, f[k].trim() || null]));
  const hay = Object.keys(cambios).length > 0, listo = f.nombre.trim() && f.segmento && hay;
  const salir = () => { if (!hay || confirm('¿Cerrar sin guardar?')) cerrar(); };
  const campo = (k, t, mas = {}) => <Campo k={t}><input value={f[k]} onInput={(x) => setF({ ...f, [k]: x.target.value })} {...mas} /></Campo>;
  const area = (k, t) => <Campo k={t}><textarea rows="3" value={f[k]} onInput={(x) => setF({ ...f, [k]: x.target.value })} /></Campo>;
  const lista = (k, t, vacio) => <Campo k={t}><select value={f[k]} onChange={(x) => setF({ ...f, [k]: x.target.value })}>{vacio && <option value="">{vacio}</option>}<Opciones L={L} lista={k} actual={ini[k]} /></select></Campo>;
  const guardar = async (x) => {
    x.preventDefault();
    if (!listo || busy) return;
    setBusy(true); setError('');
    try {
      if (e) { await actualizar('crm_empresas', e.id, cambios); hecho(e.id); }
      else { const [n] = await leer(supabase.from('crm_empresas').insert({ marca: marcaActiva(), ...cambios, segmento: f.segmento, estado: f.estado, oposicion: 'sin_verificar', origen: 'manual' }).select('id')); hecho(n.id); }
    } catch (y) { setError(msg(y)); setBusy(false); }
  };
  return (
    <Dialogo titulo={e ? 'Editar contacto' : 'Nuevo contacto'} cerrar={salir}>
      <form onSubmit={guardar}>
        {campo('nombre', 'Empresa', { required: true, maxLength: 200 })}
        <div class="dos">{lista('segmento', 'Segmento', !ini.segmento && 'Elige el segmento…')}{lista('prioridad', 'Prioridad', 'Sin prioridad')}</div>
        <div class="dos">{campo('telefono', 'Teléfono', { type: 'tel' })}{campo('email', 'Correo', { type: 'email' })}</div>
        {e && f.telefono.trim() !== ini.telefono && e.tel_verificado && <p class="sub">Al cambiar el teléfono vuelve a quedar «sin verificar».</p>}
        <div class="dos">{campo('preguntar_por', 'Preguntar por')}{campo('municipio', 'Municipio')}</div>
        {campo('objetivo', 'Objetivo de la llamada')}
        {area('senal_obra', 'Señal de obra')}
        <div class="dos">{campo('senal_fecha', 'Fecha de la señal', { type: 'date' })}{campo('proximo_seguimiento', 'Próximo seguimiento', { type: 'date' })}</div>
        <div class="dos">{lista('estado', 'Estado')}{campo('web', 'Web', { type: 'url', placeholder: 'https://' })}</div>
        {campo('fuente_url', 'Fuente (enlaces)')}
        {area('notas', 'Notas')}
        {error && <div class="aviso aviso-error" role="alert">{error}</div>}
        <div class="acciones"><button class="btn btn-pri" disabled={busy || !listo}>{busy ? 'Guardando…' : 'Guardar'}</button><button type="button" class="btn btn-sec" onClick={salir}>Cancelar</button></div>
      </form>
    </Dialogo>
  );
}

// ---------- Etiquetas (crm_listas) ----------
// Añadir, renombrar, ordenar y desactivar. No se borran: lo ya apuntado conserva su etiqueta. Las «fijas» las usa el
// programa: se renombran, no se desactivan. Oposición no admite nuevas porque decide si se puede llamar.
const LISTAS = [['aviso', 'Avisos', 'Salen arriba del módulo y junto a «Llamar». No impiden llamar.'], ['segmento', 'Segmentos'], ['estado', 'Estados'], ['prioridad', 'Prioridades'], ['resultado_llamada', 'Resultados de la llamada'],
  ['resultado_filtro', 'Qué se entrega (filtro)'], ['motivo_perdida', 'Motivos de obra perdida'], ['motivo_baja', 'Motivos de baja'], ['oposicion', 'Oposición a publicidad', 'Se pueden renombrar.']];
function Etiquetas({ filas, recargar }) {
  const [error, setError] = useState('');
  const [aviso, setAviso] = useState('');
  const [busy, setBusy] = useState(false);
  const [nuevas, setNuevas] = useState({});
  const edita = puede('comercial', 'editar'), crea = puede('comercial', 'crear');
  const hacer = async (fn, ok) => {
    setBusy(true); setError(''); setAviso('');
    try { await fn(); setAviso(ok); } catch (x) { setError(x && x.code === '23505' ? 'Ya hay una etiqueta con ese nombre en la lista (puede estar desactivada).' : msg(x)); }
    await recargar(); setBusy(false);
  };
  const cambiar = async (x, cambios) => {
    const r = await leer(supabase.from('crm_listas').update(cambios).eq('marca', marcaActiva()).eq('lista', x.lista).eq('codigo', x.codigo).select('codigo'));
    if (!r.length) throw new Error('No se guardó: sin permiso.');
  };
  const mover = (ls, i, d) => hacer(async () => {
    const n = [...ls]; [n[i], n[i + d]] = [n[i + d], n[i]];
    for (const [j, x] of n.entries()) if (x.orden !== j + 1) await cambiar(x, { orden: j + 1 });
  }, 'Orden guardado.');
  const renombrar = (x, campo) => { const t = campo.value.trim(); if (!t) campo.value = x.etiqueta; else if (t !== x.etiqueta) hacer(() => cambiar(x, { etiqueta: t }), `«${t}» guardada.`); };
  const anadir = (lista, ls) => hacer(async () => {
    const t = (nuevas[lista] || '').trim();
    await leer(supabase.from('crm_listas').insert({ marca: marcaActiva(), lista, codigo: codigoEtiqueta(t, ls.map((x) => x.codigo)), etiqueta: t, orden: Math.max(0, ...ls.map((x) => x.orden)) + 1 }).select('codigo'));
    setNuevas({ ...nuevas, [lista]: '' });
  }, 'Etiqueta añadida.');
  return (
    <>
      <header class="cab"><div><h1>Etiquetas</h1><span class="sub">Cambia el texto y sal del campo para guardarlo. Al desactivar una, deja de ofrecerse; lo ya apuntado no cambia.</span></div></header>
      {error && <div class="aviso aviso-error" role="alert">{error}</div>}
      {aviso && <div class="aviso aviso-ok" role="status">{aviso}</div>}
      <div class="com-etiquetas">
        {LISTAS.map(([lista, t, ayuda]) => { const ls = filas.filter((x) => x.lista === lista); return (
          <section class="detalle" key={lista} aria-label={t}>
            <h2>{t}</h2>{ayuda && <p class="sub">{ayuda}</p>}
            {ls.map((x, i) => <div class="com-etiqueta" key={x.codigo + x.etiqueta}>
              <input defaultValue={x.etiqueta} maxLength={80} aria-label={`Etiqueta ${x.etiqueta}`} disabled={!edita || busy} onBlur={(y) => renombrar(x, y.target)} onKeyDown={(y) => y.key === 'Enter' && y.target.blur()} />
              <button class="btn btn-sec btn-peq" disabled={!edita || busy || !i} aria-label={`Subir ${x.etiqueta}`} onClick={() => mover(ls, i, -1)}>↑</button>
              <button class="btn btn-sec btn-peq" disabled={!edita || busy || i === ls.length - 1} aria-label={`Bajar ${x.etiqueta}`} onClick={() => mover(ls, i, 1)}>↓</button>
              <label class="check" title={x.fijo ? 'La usa el programa: se puede renombrar, no desactivar' : ''}><input type="checkbox" aria-label={`Activa ${x.etiqueta}`} checked={x.activo} disabled={!edita || busy || x.fijo} onChange={() => hacer(() => cambiar(x, { activo: !x.activo }), `«${x.etiqueta}» ${x.activo ? 'desactivada' : 'activada'}.`)} /> {x.fijo ? 'Fija' : 'Activa'}</label>
            </div>)}
            {crea && lista !== 'oposicion' && <form class="com-alta" onSubmit={(y) => { y.preventDefault(); if ((nuevas[lista] || '').trim()) anadir(lista, ls); }}>
              <input value={nuevas[lista] || ''} maxLength={80} aria-label={`Nueva en ${t}`} placeholder="Añadir…" onInput={(y) => setNuevas({ ...nuevas, [lista]: y.target.value })} />
              <button class="btn btn-sec" disabled={busy || !(nuevas[lista] || '').trim()}>Añadir</button></form>}
          </section>); })}
      </div>
    </>
  );
}
