import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { supabase, teso, acceso, cargarBase } from './datos.js';
import { eur, fecha, porId, nombreObra, enCampo, conModificador, paletaAbierta } from './util.js';
import { Kbd, Esqueleto } from './comun.jsx';
import { Tesoreria } from './tesoreria.jsx';
import { Facturas } from './facturas.jsx';
import { ControlHorario, MOTIVOS, PestanasControl } from './control.jsx';
import { RegistroJornada } from './registro.jsx';
import { Semana, hayPlanSemana } from './semana.jsx';
import { Personal } from './personal.jsx';
import { Inicio, Campana } from './inicio.jsx';
import { Obras, Obra, TodasCertificaciones } from './obra.jsx';
import { Contabilidad } from './contabilidad.jsx';
import { Planificacion } from './planificacion.jsx';

// Rutas: #/modulo/vista/id  (p. ej. #/tesoreria/gastos/<id>, #/facturas/-/<id>)
const leerRuta = () => {
  const [mod, vista = '', foco = ''] = location.hash.replace(/^#\/?/, '').split('/');
  return { mod: mod || 'inicio', vista: vista === '-' ? '' : vista, foco };
};
const MENU = [
  { h: '#/inicio', t: 'Inicio', mod: 'inicio', g: 'i' },
  { h: '#/obra', t: 'Obras', mod: 'obra', g: 'o' },
  { h: '#/semana', t: 'Semana', mod: 'semana', k: 'Alt S', g: 's' },
  { h: '#/planificacion/gantt', t: 'Planificación', mod: 'planificacion', g: 'l' },
  { h: '#/tesoreria/movimientos', t: 'Tesorería', mod: 'tesoreria', g: 't' },
  { h: '#/contabilidad/prevision', t: 'Contabilidad', mod: 'contabilidad', g: 'n' },
  { h: '#/facturas', t: 'Facturas recibidas', mod: 'facturas', g: 'f' },
  { h: '#/control', t: 'Control horario', mod: 'control', g: 'c' },
  { h: '#/personal', t: 'Personal', mod: 'personal', g: 'p' },
];
// «G» y una letra: ir a un módulo (X2). En Movimientos la G guarda (como siempre): ahí, Ctrl K.
const IR = { ...Object.fromEntries(MENU.map((m) => [m.g, m.h])), g: '#/tesoreria/gastos', j: '#/control/registro' };
// Pantallas para la paleta («/»)
const PANTALLAS = [
  { t: 'Inicio · caja, vencidos, obras y bandeja', h: '#/inicio', k: 'G I' },
  { t: 'Obras · venta, coste y margen', h: '#/obra', k: 'G O' },
  { t: 'Certificaciones de todas las obras', h: '#/certificaciones' },
  { t: 'Planificación · Gantt con línea base', h: '#/planificacion/gantt', k: 'G L' },
  { t: 'Planificación · carga por persona', h: '#/planificacion/carga' },
  { t: 'Planificación · mano de obra prevista y real', h: '#/planificacion/mano-obra' },
  { t: 'Contabilidad · previsión de tesorería 30/60/90', h: '#/contabilidad/prevision', k: 'G N' },
  { t: 'Contabilidad · borradores 303, 111 y 115 (para la gestoría)', h: '#/contabilidad/impuestos' },
  { t: 'Semana · planificación de obras', h: '#/semana', k: 'G S' },
  { t: 'Tesorería · Movimientos', h: '#/tesoreria/movimientos', k: 'G T' },
  { t: 'Tesorería · Gastos', h: '#/tesoreria/gastos', k: 'G G' },
  { t: 'Facturas recibidas', h: '#/facturas', k: 'G F' },
  { t: 'Control horario · fichajes a revisar', h: '#/control', k: 'G C' },
  { t: 'Control horario · registro de jornada (exportar y firmar)', h: '#/control/registro', k: 'G J' },
  { t: 'Tesorería · Conciliación (gastos sin banco, facturas sin gasto)', h: '#/tesoreria/conciliacion' },
  { t: 'Tesorería · Gastos sin obra', h: '#/tesoreria/sin-obra' },
  { t: 'Tesorería · Proveedores (IBAN y BIC)', h: '#/tesoreria/proveedores' },
  { t: 'Personal · documentos, EPIs y aviso GPS', h: '#/personal', k: 'G P' },
];
// Atajos (pantalla «?»). Cada uno tiene también su botón o su enlace.
const ATAJOS = [
  ['Todo el panel', [['Ctrl K', 'Buscar: / pantallas · > acciones · # obras · @ personas'], ['G y letra', 'Ir a: I Inicio · O Obras · L Planificación · N Contabilidad · S Semana · T Tesorería · G Gastos · F Facturas · C Control · J Registro de jornada · P Personal'], ['Alt S', 'Semana'], ['?', 'Esta ayuda'], ['Esc', 'Cerrar (ayuda, búsqueda, PDF al lado)']]],
  ['Listas', [['↑ ↓ / J K', 'Moverse por la lista'], ['Clic en el título', 'Ordenar (otra vez: al revés; otra: sin orden)'], ['Asa entre lista y detalle', 'Arrastrar o ← → para el ancho; doble clic, ancho normal']]],
  ['Tesorería · Movimientos', [['Intro', 'Ir al tipo'], ['G / S / Ctrl S', 'Guardar'], ['P', 'Provisional'], ['D', 'Descartar'], ['Ctrl Intro', 'Guardar desde un campo'], ['Esc', 'Salir del campo']]],
  ['Control horario', [['Espacio', 'Marcar'], ['A', 'Aceptar'], ['R', 'Rechazar']]],
  ['Semana', [['← →', 'Semana anterior / siguiente'], ['H', 'Esta semana'], ['C', 'Copiar la semana anterior']]],
];

export function App() {
  const [acc, setAcc] = useState(null);
  const [base, setBase] = useState(null);
  const [error, setError] = useState('');
  const [ruta, setRuta] = useState(leerRuta());
  const [paleta, setPaleta] = useState(false);
  const [ayuda, setAyuda] = useState(false);
  const [enLinea, setEnLinea] = useState(navigator.onLine);

  const recargar = async () => { try { setBase(await cargarBase()); } catch (e) { setError(e.message); } };
  useEffect(() => {
    acceso().then((a) => {
      setAcc(a);
      if (a.estado !== 'ok') return;
      recargar();
      // Inicio: si esta semana no hay nada planificado, se abre «Semana».
      if (!location.hash) hayPlanSemana().then((hay) => { if (!hay && !location.hash) location.hash = '#/semana'; }).catch(() => {});
    }).catch((e) => setError(e.message));
    const { data } = supabase.auth.onAuthStateChange((ev) => { if (ev === 'SIGNED_OUT') setAcc({ estado: 'sin_sesion' }); });
    const h = () => setRuta(leerRuta());
    let g = 0;   // cuándo se pulsó la G (espera la letra 1,5 s)
    const k = (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); setPaleta(true); }
      if (e.altKey && e.code === 'KeyS') { e.preventDefault(); location.hash = '#/semana'; }   // atajo de «Semana»
      if (enCampo(e) || conModificador(e) || paletaAbierta()) return;
      const t = e.key.toLowerCase();
      if (Date.now() - g < 1500 && IR[t]) { g = 0; e.preventDefault(); e.stopImmediatePropagation(); location.hash = IR[t]; return; }
      g = 0;
      if (e.key === '?') { e.preventDefault(); setAyuda((a) => !a); }
      else if (e.key === 'Escape') setAyuda(false);
      else if (t === 'g' && !document.querySelector('[data-tecla-g]')) { g = Date.now(); e.preventDefault(); e.stopImmediatePropagation(); }
    };
    const red = () => setEnLinea(navigator.onLine);
    addEventListener('hashchange', h); addEventListener('keydown', k, true); addEventListener('online', red); addEventListener('offline', red);
    return () => { data.subscription.unsubscribe(); removeEventListener('hashchange', h); removeEventListener('keydown', k, true); removeEventListener('online', red); removeEventListener('offline', red); };
  }, []);

  if (error && !base) return <Aviso titulo="No se pudo cargar">{error}</Aviso>;
  if (!acc) return <Aviso titulo="Cargando…" />;
  if (acc.estado === 'sin_sesion') return <Aviso titulo="Entra primero en la app">El panel usa la misma sesión que la app. Entra con tu PIN en la app y vuelve a esta página.<a class="btn btn-pri" href="/">Ir a la app</a></Aviso>;
  if (acc.estado === 'sin_permiso') return <Aviso titulo="Solo Administración">Este panel es para el rol Administración.<a class="btn btn-sec" href="/">Volver a la app</a></Aviso>;

  return (
    <div class="marco">
      <nav class="lateral" aria-label="Módulos">
        <a class="logo" href="#/inicio"><img src="/logo-trans.png?v=5" alt="BENSOL" /></a>
        <div class="lateral-etq">Administración</div>
        {MENU.map((m) => <a href={m.h} title={`${m.t} (G ${m.g.toUpperCase()})`} class={'menu' + (ruta.mod === m.mod ? ' on' : '')} aria-current={ruta.mod === m.mod ? 'page' : undefined}>{m.t}{m.k && <Kbd>{m.k}</Kbd>}</a>)}
        <a class="menu menu-app" href="/">Volver a la app</a>
      </nav>
      <main class="principal">
        {acc.estado === 'ok' && <AlertaFichajes ruta={ruta} />}
        <div class="barra">
          <button class="buscador" onClick={() => setPaleta(true)} title="Buscar (Ctrl K)">Buscar facturas, gastos, obras, personas o acciones <Kbd>Ctrl K</Kbd></button>
          <button class="btn btn-sec btn-peq solo-escritorio" onClick={() => setAyuda(true)} title="Atajos de teclado (?)">Atajos <Kbd>?</Kbd></button>
          {acc.estado === 'ok' && <Campana ruta={ruta} />}
          <span class="usuario">{acc.emp.nombre}</span>
        </div>
        {!enLinea && <div class="aviso sin-red" role="status">Sin conexión: puedes consultar lo cargado; los cambios no se guardarán hasta que vuelva la red.</div>}
        {error && <div class="aviso aviso-error">{error}</div>}
        {!base ? <Esqueleto n={12} />
          : ruta.mod === 'inicio' ? <Inicio />
          : ruta.mod === 'obra' && ruta.vista ? <Obra key={ruta.vista} base={base} id={ruta.vista} pestana={ruta.foco} />
          : ruta.mod === 'obra' ? <Obras base={base} />
          : ruta.mod === 'certificaciones' ? <TodasCertificaciones base={base} />
          : ruta.mod === 'planificacion' ? <Planificacion base={base} vista={ruta.vista} />
          : ruta.mod === 'contabilidad' ? <Contabilidad vista={ruta.vista} />
          : ruta.mod === 'semana' ? <Semana base={base} lunesRuta={ruta.vista} />
          : ruta.mod === 'control' && ruta.vista === 'registro' ? <><header class="cab"><h1>Control horario</h1><PestanasControl vista="registro" /></header><RegistroJornada base={base} /></>
          : ruta.mod === 'control' ? <ControlHorario base={base} />
          : ruta.mod === 'personal' ? <Personal key={ruta.foco} foco={ruta.foco} />
          : ruta.mod === 'facturas' ? <Facturas key={ruta.foco} base={base} recargar={recargar} foco={ruta.foco} />
            : <Tesoreria base={base} recargar={recargar} vista={ruta.vista} foco={ruta.foco} />}
      </main>
      {paleta && base && <Paleta base={base} recargar={recargar} ayuda={() => setAyuda(true)} cerrar={() => setPaleta(false)} />}
      {ayuda && <Ayuda cerrar={() => setAyuda(false)} />}
    </div>
  );
}

// Banda roja fija arriba mientras haya fichajes pendientes de revisar (v_fichajes_revision).
// Se vuelve a mirar al cambiar de pantalla y cada minuto; con la cola a 0 desaparece.
export async function colaFichajes() {
  const r = await supabase.from('v_fichajes_revision').select('id,entrada,geo_motivo,salida_geo_motivo,estado').eq('estado', 'pendiente_validar').order('entrada').limit(500);
  if (r.error) throw r.error;
  const motivos = {};
  r.data.forEach((f) => [f.geo_motivo, f.salida_geo_motivo].filter(Boolean).forEach((m) => { motivos[m] = (motivos[m] || 0) + 1; }));
  return { n: r.data.length, antiguo: r.data[0] ? r.data[0].entrada : null, motivos };
}
function AlertaFichajes({ ruta }) {
  const [c, setC] = useState(null);
  useEffect(() => {
    let vivo = true;
    const mirar = () => colaFichajes().then((x) => vivo && setC(x)).catch(() => {});
    mirar();
    const t = setInterval(mirar, 60000);
    return () => { vivo = false; clearInterval(t); };
  }, [ruta.mod, ruta.foco]);
  if (!c || !c.n) return null;
  const antiguo = new Date(c.antiguo).toLocaleString('es-ES', { weekday: 'short', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
  return (
    <a class="alerta-roja" href="#/control" role="alert">
      <b>{c.n} {c.n === 1 ? 'fichaje fuera de sitio' : 'fichajes fuera de sitio'} por revisar</b>
      <span>El más antiguo: {antiguo} · {Object.entries(c.motivos).map(([m, n]) => `${MOTIVOS[m] || m} ${n}`).join(' · ')}</span>
      <span class="alerta-ir">Revisar en Control horario ›</span>
    </a>
  );
}

const Aviso = ({ titulo, children }) => (
  <div class="pantalla-aviso"><img src="/logo-trans.png?v=5" alt="BENSOL" /><h1>{titulo}</h1><p>{children}</p></div>
);

// Búsqueda global (Ctrl K). Prefijos (X2): «/» pantallas, «>» acciones, «#» obras, «@» personas.
// Sin prefijo, busca en todo (también facturas y gastos ya cargados).
const PREFIJOS = { '/': 'pantalla', '>': 'accion', '#': 'obra', '@': 'persona' };
function Paleta({ base, recargar, ayuda, cerrar }) {
  const [q, setQ] = useState('');
  const [i, setI] = useState(0);
  const ref = useRef();
  useEffect(() => { ref.current.focus(); }, []);
  const todo = useMemo(() => [
    ...PANTALLAS.map((p) => ({ ...p, tipo: 'pantalla' })),
    { tipo: 'accion', t: 'Exportar la lista a CSV (lo que se ve)', fn: () => { const b = document.querySelector('.tabla-barra [title^="Exportar"]'); if (b && !b.disabled) b.click(); } },
    { tipo: 'accion', t: 'Guardar la vista de la lista', fn: () => { const b = document.querySelector('.tabla-barra [title^="Guardar columnas"]'); if (b) b.click(); } },
    { tipo: 'accion', t: 'Recargar los datos', fn: recargar },
    { tipo: 'accion', t: 'Atajos de teclado', k: '?', fn: ayuda },
    { tipo: 'accion', t: 'Volver a la app', h: '/' },
    ...base.obras.map((o) => ({ tipo: 'obra', t: `Obra · ${nombreObra(o)}`, d: 'ficha: venta, coste, margen', s: `${o.cliente || ''} ${o.poblacion || ''}`, h: `#/obra/${o.id}` })),
    ...base.obras.map((o) => ({ tipo: 'obra', t: `Gastos · ${nombreObra(o)}`, d: 'en Tesorería', s: `${o.cliente || ''} ${o.poblacion || ''}`, h: `#/tesoreria/gastos/obra=${o.id}` })),
    ...base.empleados.filter((e) => e.activo !== false && ['operario', 'jefe'].includes(e.rol)).map((e) => ({ tipo: 'persona', t: `Persona · ${e.nombre}`, d: 'documentos y EPIs', s: e.nombre_completo || '', h: `#/personal/-/${e.id}` })),
    ...base.facturas.map((f) => ({ t: `Factura · ${f.proveedor || 'sin leer'} ${f.numero || ''}`, d: `${fecha(f.fecha)} · ${eur(f.total)}`, s: `${f.cif || ''} ${f.total}`, h: `#/facturas/-/${f.id}` })),
    ...base.gastos.map((g) => ({ t: `Gasto · ${(porId(base.terceros, g.tercero_id) || {}).nombre || g.concepto || g.nota || ''}`, d: `${fecha(g.fecha)} · ${eur(g.total)}`, s: `${g.numero || ''} ${g.total}`, h: `#/tesoreria/gastos/${g.id}` })),
  ], [base]);
  const tipo = PREFIJOS[q[0]];
  const res = useMemo(() => {
    const t = teso.norm(tipo ? q.slice(1) : q);
    const de = tipo ? todo.filter((r) => r.tipo === tipo) : todo;
    return (t ? de.filter((r) => teso.norm(`${r.t} ${r.d || ''} ${r.s || ''}`).includes(t)) : tipo ? de : todo.filter((r) => r.tipo === 'pantalla')).slice(0, 30);
  }, [q, todo]);
  const ir = (r) => { if (!r) return; cerrar(); if (r.fn) r.fn(); else if (r.h[0] === '#') location.hash = r.h; else location.href = r.h; };
  const tecla = (e) => {
    if (e.key === 'Escape') cerrar();
    else if (e.key === 'ArrowDown') { e.preventDefault(); setI(Math.min(res.length - 1, i + 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setI(Math.max(0, i - 1)); }
    else if (e.key === 'Enter') ir(res[i]);
  };
  return (
    <div class="paleta-fondo" onClick={cerrar}>
      <div class="paleta" role="dialog" aria-modal="true" aria-label="Buscar" onClick={(e) => e.stopPropagation()}>
        <input ref={ref} value={q} placeholder="Buscar… ( / pantallas · > acciones · # obras · @ personas )" onInput={(e) => { setQ(e.target.value); setI(0); }} onKeyDown={tecla} />
        <ul>
          {res.map((r, j) => <li class={j === i ? 'sel' : ''} onMouseEnter={() => setI(j)} onClick={() => ir(r)}><span>{r.t}</span>{(r.d || r.k) && <span class="sub">{r.d}{r.k && <Kbd>{r.k}</Kbd>}</span>}</li>)}
          {!res.length && <li class="sub">Sin resultados.</li>}
        </ul>
        <div class="paleta-pie sub"><Kbd>/</Kbd> pantallas · <Kbd>&gt;</Kbd> acciones · <Kbd>#</Kbd> obras · <Kbd>@</Kbd> personas · <Kbd>?</Kbd> atajos</div>
      </div>
    </div>
  );
}

// «?»: lista de atajos (X2).
function Ayuda({ cerrar }) {
  const ref = useRef();
  useEffect(() => { ref.current.focus(); }, []);
  return (
    <div class="paleta-fondo" onClick={cerrar}>
      <div class="paleta ayuda-atajos" role="dialog" aria-modal="true" aria-label="Atajos de teclado" onKeyDown={(e) => e.key === 'Escape' && cerrar()} onClick={(e) => e.stopPropagation()}>
        <div class="visor-cab"><h2>Atajos de teclado</h2><button ref={ref} class="btn btn-sec btn-peq" onClick={cerrar}>Cerrar <Kbd>Esc</Kbd></button></div>
        {ATAJOS.map(([grupo, ls]) => (
          <section><h3>{grupo}</h3><table class="mini">{ls.map(([t, d]) => <tr><td class="ayuda-k"><Kbd>{t}</Kbd></td><td>{d}</td></tr>)}</table></section>
        ))}
        <p class="sub">Los atajos de letra no actúan mientras escribes en un campo. Todo lo que hacen también tiene su botón.</p>
      </div>
    </div>
  );
}
