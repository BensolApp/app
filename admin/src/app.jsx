import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { supabase, teso, acceso, cargarBase } from './datos.js';
import { eur, fecha, porId } from './util.js';
import { Kbd, Esqueleto } from './comun.jsx';
import { Tesoreria } from './tesoreria.jsx';
import { Facturas } from './facturas.jsx';
import { ControlHorario, MOTIVOS, PestanasControl } from './control.jsx';
import { RegistroJornada } from './registro.jsx';
import { Semana, hayPlanSemana } from './semana.jsx';
import { Personal } from './personal.jsx';

// Rutas: #/modulo/vista/id  (p. ej. #/tesoreria/gastos/<id>, #/facturas/-/<id>)
const leerRuta = () => {
  const [mod, vista = '', foco = ''] = location.hash.replace(/^#\/?/, '').split('/');
  return { mod: mod || 'tesoreria', vista: vista === '-' ? '' : vista, foco };
};
const MENU = [
  { h: '#/semana', t: 'Semana', mod: 'semana', k: 'Alt S' },
  { h: '#/tesoreria/movimientos', t: 'Tesorería', mod: 'tesoreria' },
  { h: '#/facturas', t: 'Facturas recibidas', mod: 'facturas' },
  { h: '#/control', t: 'Control horario', mod: 'control' },
  { h: '#/personal', t: 'Personal', mod: 'personal' },
];

export function App() {
  const [acc, setAcc] = useState(null);
  const [base, setBase] = useState(null);
  const [error, setError] = useState('');
  const [ruta, setRuta] = useState(leerRuta());
  const [paleta, setPaleta] = useState(false);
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
    const k = (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); setPaleta(true); }
      if (e.altKey && e.code === 'KeyS') { e.preventDefault(); location.hash = '#/semana'; }   // atajo de «Semana»
    };
    const red = () => setEnLinea(navigator.onLine);
    addEventListener('hashchange', h); addEventListener('keydown', k); addEventListener('online', red); addEventListener('offline', red);
    return () => { data.subscription.unsubscribe(); removeEventListener('hashchange', h); removeEventListener('keydown', k); removeEventListener('online', red); removeEventListener('offline', red); };
  }, []);

  if (error && !base) return <Aviso titulo="No se pudo cargar">{error}</Aviso>;
  if (!acc) return <Aviso titulo="Cargando…" />;
  if (acc.estado === 'sin_sesion') return <Aviso titulo="Entra primero en la app">El panel usa la misma sesión que la app. Entra con tu PIN en la app y vuelve a esta página.<a class="btn btn-pri" href="/">Ir a la app</a></Aviso>;
  if (acc.estado === 'sin_permiso') return <Aviso titulo="Solo Administración">Este panel es para el rol Administración.<a class="btn btn-sec" href="/">Volver a la app</a></Aviso>;

  return (
    <div class="marco">
      <nav class="lateral" aria-label="Módulos">
        <a class="logo" href="#/tesoreria/movimientos"><img src="/logo-trans.png?v=5" alt="BENSOL" /></a>
        <div class="lateral-etq">Administración</div>
        {MENU.map((m) => <a href={m.h} class={'menu' + (ruta.mod === m.mod ? ' on' : '')} aria-current={ruta.mod === m.mod ? 'page' : undefined}>{m.t}{m.k && <Kbd>{m.k}</Kbd>}</a>)}
        <a class="menu menu-app" href="/">Volver a la app</a>
      </nav>
      <main class="principal">
        {acc.estado === 'ok' && <AlertaFichajes ruta={ruta} />}
        <div class="barra">
          <button class="buscador" onClick={() => setPaleta(true)}>Buscar facturas, gastos o módulos <Kbd>Ctrl K</Kbd></button>
          <span class="usuario">{acc.emp.nombre}</span>
        </div>
        {!enLinea && <div class="aviso sin-red" role="status">Sin conexión: puedes consultar lo cargado; los cambios no se guardarán hasta que vuelva la red.</div>}
        {error && <div class="aviso aviso-error">{error}</div>}
        {!base ? <Esqueleto n={12} />
          : ruta.mod === 'semana' ? <Semana base={base} lunesRuta={ruta.vista} />
          : ruta.mod === 'control' && ruta.vista === 'registro' ? <><header class="cab"><h1>Control horario</h1><PestanasControl vista="registro" /></header><RegistroJornada base={base} /></>
          : ruta.mod === 'control' ? <ControlHorario base={base} />
          : ruta.mod === 'personal' ? <Personal />
          : ruta.mod === 'facturas' ? <Facturas key={ruta.foco} base={base} recargar={recargar} foco={ruta.foco} />
            : <Tesoreria base={base} recargar={recargar} vista={ruta.vista} foco={ruta.foco} />}
      </main>
      {paleta && base && <Paleta base={base} cerrar={() => setPaleta(false)} />}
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

// Búsqueda global (Ctrl K): módulos, facturas recibidas y gastos ya cargados.
function Paleta({ base, cerrar }) {
  const [q, setQ] = useState('');
  const [i, setI] = useState(0);
  const ref = useRef();
  useEffect(() => { ref.current.focus(); }, []);
  const todo = useMemo(() => [
    { t: 'Semana · planificación de obras', h: '#/semana' },
    { t: 'Tesorería · Movimientos', h: '#/tesoreria/movimientos' },
    { t: 'Tesorería · Gastos', h: '#/tesoreria/gastos' },
    { t: 'Facturas recibidas', h: '#/facturas' },
    { t: 'Control horario · fichajes a revisar', h: '#/control' },
    { t: 'Control horario · registro de jornada (exportar y firmar)', h: '#/control/registro' },
    { t: 'Tesorería · Conciliación (gastos sin banco, facturas sin gasto)', h: '#/tesoreria/conciliacion' },
    { t: 'Tesorería · Gastos sin obra', h: '#/tesoreria/sin-obra' },
    { t: 'Personal · documentos, EPIs y aviso GPS', h: '#/personal' },
    ...base.facturas.map((f) => ({ t: `Factura · ${f.proveedor || 'sin leer'} ${f.numero || ''}`, d: `${fecha(f.fecha)} · ${eur(f.total)}`, s: `${f.cif || ''} ${f.total}`, h: `#/facturas/-/${f.id}` })),
    ...base.gastos.map((g) => ({ t: `Gasto · ${(porId(base.terceros, g.tercero_id) || {}).nombre || g.concepto || g.nota || ''}`, d: `${fecha(g.fecha)} · ${eur(g.total)}`, s: `${g.numero || ''} ${g.total}`, h: `#/tesoreria/gastos/${g.id}` })),
  ], [base]);
  const res = useMemo(() => {
    const t = teso.norm(q);
    return (t ? todo.filter((r) => teso.norm(`${r.t} ${r.d || ''} ${r.s || ''}`).includes(t)) : todo.slice(0, 3)).slice(0, 30);
  }, [q, todo]);
  const ir = (r) => { if (r) { location.hash = r.h; cerrar(); } };
  const tecla = (e) => {
    if (e.key === 'Escape') cerrar();
    else if (e.key === 'ArrowDown') { e.preventDefault(); setI(Math.min(res.length - 1, i + 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setI(Math.max(0, i - 1)); }
    else if (e.key === 'Enter') ir(res[i]);
  };
  return (
    <div class="paleta-fondo" onClick={cerrar}>
      <div class="paleta" role="dialog" aria-modal="true" aria-label="Buscar" onClick={(e) => e.stopPropagation()}>
        <input ref={ref} value={q} placeholder="Proveedor, número, importe o módulo…" onInput={(e) => { setQ(e.target.value); setI(0); }} onKeyDown={tecla} />
        <ul>
          {res.map((r, j) => <li class={j === i ? 'sel' : ''} onMouseEnter={() => setI(j)} onClick={() => ir(r)}><span>{r.t}</span>{r.d && <span class="sub">{r.d}</span>}</li>)}
          {!res.length && <li class="sub">Sin resultados.</li>}
        </ul>
      </div>
    </div>
  );
}
