import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { Esqueleto, useTeclas, Vacio } from './comun.jsx';
import { eur, enCampo, conModificador, paletaAbierta } from './util.js';
import { vistas, guardarVista, borrarVista } from './prefs.js';
import { veCostes } from './datos.js';

// TablaPro (ERP de escritorio, X1): la Tabla de siempre (fila seleccionada, ↑/↓ o J/K)
// más ordenar por columna, mostrar u ocultar columnas, agrupar con subtotales,
// exportar a CSV lo que se ve y vistas guardadas por usuario.
// cols: [{ id, t, f: fila => contenido, v: fila => valor (ordenar, agrupar, exportar),
//          cls, suma (subtotal en €), agrupar (se puede agrupar por ella), oculta (por defecto) }]
// filtros / ponFiltros: los filtros de la pantalla, para guardarlos en la vista.
// v2 (R1, MEM-015): filas de 32 px, chips de filtro activos (chips: [{ t, quitar }]),
// selección múltiple si la pantalla la pide (marcar: casilla o Espacio; exporta y suma solo lo marcado)
// y fila de totales de las columnas con suma.
// R5: onMarcadas recibe las filas marcadas que se ven (para acciones en bloque); al cambiar «limpiar», se desmarca todo.
const PASO = 300;
// Celda de CSV (R6): números con coma decimal; textos que empiezan por = + - @ con apóstrofo delante
// (que Excel no los lea como fórmula; R8: también tabulador y retorno de carro al principio); comillas si llevan ; " o saltos de línea.
export const celdaCsv = (v) => {
  let s = typeof v === 'number' ? String(v).replace('.', ',') : String(v ?? '');
  if (typeof v !== 'number' && /^[=+\-@\t\r]/.test(s)) s = "'" + s;
  return /[;"\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
};   // filas que se pintan de golpe; el resto, al bajar

const cmp = (a, b) => (a == null || a === '' ? 1 : b == null || b === '' ? -1
  : typeof a === 'number' && typeof b === 'number' ? a - b : String(a).localeCompare(String(b), 'es', { numeric: true }));

// CSV con BOM y «;» que abre Excel; filas: [[...cabecera], [...], ...]
export const descargarCsv = (nombre, filas) => {
  const csv = '\ufeff' + filas.map((l) => l.map(celdaCsv).join(';')).join('\r\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  a.download = `${nombre.replace(/\W+/g, '-')}_${new Date().toISOString().slice(0, 10)}.csv`;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
};

// alExportar (R8): si la pantalla lo da, «Exportar CSV» lo llama en lugar de exportar lo que se ve (p. ej. todas las páginas).
export function TablaPro({ id, cols: todasCols, filas, sel, onSel, vacio, pie, filtros, ponFiltros, chips = [], marcar: conMarcas = false, onMarcadas, limpiar, alExportar }) {
  // P1: columnas de coste (coste: true) solo con «ver_costes» del módulo
  const cols = veCostes() ? todasCols : todasCols.filter((c) => !c.coste);
  const ref = useRef();
  const fin = useRef();
  const ini = () => ({ orden: null, ocultas: cols.filter((c) => c.oculta).map((c) => c.id), grupo: '' });
  const [conf, setConf] = useState(ini);
  const [limite, setLimite] = useState(PASO);
  const [lista, setLista] = useState([]);          // vistas guardadas
  const [vista, setVista] = useState('');
  const [nueva, setNueva] = useState(null);         // nombre que se está escribiendo
  const [aviso, setAviso] = useState('');
  const [marcados, setMarcados] = useState(() => new Set());

  const aplicar = (v) => {
    setVista(v ? v.nombre : '');
    const d = v ? v.datos : ini();
    setConf({ orden: d.orden || null, ocultas: d.ocultas || [], grupo: d.grupo || '' });
    if (v && d.filtros && ponFiltros) ponFiltros(d.filtros);
  };
  useEffect(() => {
    setMarcados(new Set());
    vistas(id).then((ls) => { setLista(ls); const d = ls.find((v) => v.datos && v.datos.defecto); if (d) aplicar(d); })
      .catch((e) => setAviso('Vistas: ' + e.message));
  }, [id]);

  const visibles = cols.filter((c) => !conf.ocultas.includes(c.id));
  const col = (cid) => cols.find((c) => c.id === cid);
  const ordenadas = useMemo(() => {
    if (!filas) return filas;
    const o = conf.orden && col(conf.orden.col);
    const g = conf.grupo && col(conf.grupo);
    const r = [...filas];
    if (o || g) {
      r.sort((a, b) => (g ? cmp(g.v(a), g.v(b)) : 0) || (o ? cmp(o.v(a), o.v(b)) * (o && conf.orden.desc ? -1 : 1) : 0));
    }
    return r;
  }, [filas, conf]);

  // filas a pintar, con las cabeceras de grupo y sus subtotales
  const pintar = useMemo(() => {
    if (!ordenadas) return [];
    const g = conf.grupo && col(conf.grupo);
    if (!g) return ordenadas.slice(0, limite).map((f) => ({ f }));
    const grupos = new Map();
    ordenadas.forEach((f) => { const k = g.v(f) ?? ''; if (!grupos.has(k)) grupos.set(k, []); grupos.get(k).push(f); });
    const out = [];
    let n = 0;
    for (const [k, fs] of grupos) {
      if (n >= limite) break;
      out.push({ g: k, fs });
      fs.slice(0, limite - n).forEach((f) => out.push({ f }));
      n += fs.length;
    }
    return out;
  }, [ordenadas, conf.grupo, limite]);

  // lo marcado que sigue a la vista (si un filtro lo oculta, no cuenta)
  const marcadas = useMemo(() => (ordenadas || []).filter((f) => marcados.has(f.id)), [ordenadas, marcados]);
  useEffect(() => { if (onMarcadas) onMarcadas(conMarcas ? marcadas : []); }, [marcadas, conMarcas]);
  useEffect(() => { setMarcados(new Set()); }, [limpiar]);
  const marcar = (fid) => setMarcados((m) => { const n = new Set(m); n.has(fid) ? n.delete(fid) : n.add(fid); return n; });
  const todas = ordenadas && ordenadas.length > 0 && marcadas.length === ordenadas.length;
  const marcarTodas = () => setMarcados(todas ? new Set() : new Set(ordenadas.map((f) => f.id)));

  const mover = (d) => {
    const i = ordenadas.findIndex((f) => f.id === sel);
    const f = ordenadas[Math.max(0, Math.min(ordenadas.length - 1, i + d))];
    if (f) { if (onSel) onSel(f.id); if (i + d >= limite) setLimite(limite + PASO); }
  };
  useTeclas({ arrowdown: () => mover(1), j: () => mover(1), arrowup: () => mover(-1), k: () => mover(-1) }, [ordenadas, sel, limite]);
  // Espacio marca la fila seleccionada, salvo con el foco en un botón o enlace (ahí hace lo suyo)
  const selRef = useRef(sel);
  selRef.current = sel;
  useEffect(() => {
    if (!conMarcas) return;
    const h = (e) => {
      const sel = selRef.current;
      if (e.key !== ' ' || sel == null || enCampo(e) || conModificador(e) || paletaAbierta() || e.target.closest('button, a, summary')) return;
      e.preventDefault(); marcar(sel);
    };
    addEventListener('keydown', h);
    return () => removeEventListener('keydown', h);
  }, [conMarcas]);
  useEffect(() => {
    const tr = ref.current && ref.current.querySelector('tr.sel');
    if (tr) tr.scrollIntoView({ block: 'nearest' });
  }, [sel]);
  useEffect(() => { setLimite(PASO); }, [filas]);
  // Al llegar al final de lo pintado, se pintan las siguientes
  useEffect(() => {
    if (!fin.current || !ordenadas || limite >= ordenadas.length) return;
    const io = new IntersectionObserver(([e]) => { if (e.isIntersecting) setLimite((l) => l + PASO); }, { root: ref.current });
    io.observe(fin.current);
    return () => io.disconnect();
  }, [pintar]);

  const ordenar = (c) => setConf({ ...conf, orden: conf.orden && conf.orden.col === c.id ? (conf.orden.desc ? null : { col: c.id, desc: true }) : { col: c.id, desc: false } });
  const alternar = (cid) => setConf({ ...conf, ocultas: conf.ocultas.includes(cid) ? conf.ocultas.filter((x) => x !== cid) : [...conf.ocultas, cid] });

  const exportar = alExportar || (() => descargarCsv(id, [visibles.map((x) => x.t), ...(marcadas.length ? marcadas : ordenadas).map((f) => visibles.map((x) => (x.v ? x.v(f) : '')))]));

  const datosVista = (defecto) => ({ ...conf, filtros: filtros || null, defecto });
  const guardar = async (nombre, defecto) => {
    nombre = nombre.trim().slice(0, 60);
    if (!nombre) return;
    try {
      // solo una vista «al abrir» por pantalla
      if (defecto) for (const v of lista.filter((x) => x.nombre !== nombre && x.datos && x.datos.defecto)) await guardarVista(id, v.nombre, { ...v.datos, defecto: false });
      await guardarVista(id, nombre, datosVista(defecto));
      setLista(await vistas(id)); setVista(nombre); setNueva(null); setAviso('');
    } catch (e) { setAviso('No se pudo guardar la vista: ' + e.message); }
  };
  const actual = lista.find((v) => v.nombre === vista);
  const borrar = async () => {
    try { await borrarVista(id, vista); setLista(await vistas(id)); aplicar(null); } catch (e) { setAviso('No se pudo borrar: ' + e.message); }
  };

  const agrupables = cols.filter((c) => c.agrupar);
  const subtotal = (fs, c) => eur(fs.reduce((a, f) => a + (Number(c.v(f)) || 0), 0));
  const conTotal = visibles.some((c) => c.suma);
  const sumadas = marcadas.length ? marcadas : ordenadas || [];
  const quitarFiltros = () => chips.forEach((c) => c.quitar());
  return (
    <div class="tabla-pro">
      {chips.length > 0 && <div class="chips" aria-label="Filtros activos">
        {chips.map((c) => <button class="chip-filtro" onClick={c.quitar} title="Quitar este filtro">{c.t}<span aria-hidden="true">×</span></button>)}
      </div>}
      <div class="tabla-barra">
        <select value={vista} aria-label="Vista" title="Vistas guardadas" onChange={(e) => aplicar(lista.find((v) => v.nombre === e.target.value))}>
          <option value="">Vista estándar</option>
          {lista.map((v) => <option value={v.nombre}>{v.nombre}{v.datos && v.datos.defecto ? ' · al abrir' : ''}</option>)}
        </select>
        {nueva == null ? <>
          <button class="btn btn-sec btn-peq" onClick={() => (actual ? guardar(vista, !!actual.datos.defecto) : setNueva(''))} title="Guardar columnas, orden, agrupación y filtros">{actual ? 'Guardar' : 'Guardar vista'}</button>
          {actual && <button class="btn btn-sec btn-peq" onClick={() => guardar(vista, !actual.datos.defecto)} title="Abrir esta pantalla con esta vista">{actual.datos.defecto ? 'Quitar «al abrir»' : 'Al abrir'}</button>}
          {actual && <button class="btn btn-sec btn-peq" onClick={() => setNueva('')}>Guardar como…</button>}
          {actual && <button class="btn btn-sec btn-peq" onClick={borrar}>Borrar</button>}
        </> : (
          <form class="tabla-nueva" onSubmit={(e) => { e.preventDefault(); guardar(nueva, false); }}>
            <input value={nueva} maxLength={60} placeholder="Nombre de la vista" aria-label="Nombre de la vista" ref={(el) => el && !el.value && el.focus()}
              onInput={(e) => setNueva(e.target.value)} onKeyDown={(e) => e.key === 'Escape' && setNueva(null)} />
            <button class="btn btn-pri btn-peq" disabled={!nueva.trim()}>Guardar</button>
            <button type="button" class="btn btn-sec btn-peq" onClick={() => setNueva(null)}>Cancelar</button>
          </form>
        )}
        <span class="tabla-sep" />
        {agrupables.length > 0 && (
          <select value={conf.grupo} aria-label="Agrupar por" onChange={(e) => setConf({ ...conf, grupo: e.target.value })}>
            <option value="">Sin agrupar</option>
            {agrupables.map((c) => <option value={c.id}>Agrupar por {c.t.toLowerCase()}</option>)}
          </select>
        )}
        <details class="tabla-cols">
          <summary class="btn btn-sec btn-peq">Columnas</summary>
          <div class="tabla-cols-menu">
            {cols.map((c) => <label class="check"><input type="checkbox" checked={!conf.ocultas.includes(c.id)} disabled={visibles.length === 1 && !conf.ocultas.includes(c.id)} onChange={() => alternar(c.id)} /> {c.t}</label>)}
          </div>
        </details>
        <button class="btn btn-sec btn-peq exporta" disabled={!ordenadas || !ordenadas.length} onClick={exportar} title="Exportar a CSV lo que se ve (o solo lo marcado), con filtros, orden y columnas; se abre en Excel">{marcadas.length ? `Exportar ${marcadas.length} marcadas` : 'Exportar CSV'}</button>
      </div>
      {aviso && <div class="aviso aviso-error">{aviso}</div>}
      {!ordenadas ? <Esqueleto /> : !ordenadas.length ? <Vacio accion={chips.length ? 'Quitar filtros' : null} onAccion={quitarFiltros}>{vacio}</Vacio> : (
        <div class="tabla-caja" ref={ref}>
          <table class="tabla" style={{ minWidth: visibles.length * 110 + 140 + (conMarcas ? 36 : 0) + 'px' }}>
            <thead><tr>{conMarcas && <th class="c-marca"><input type="checkbox" checked={todas} onChange={marcarTodas} aria-label="Marcar todas" title="Marcar todas" /></th>}{visibles.map((c) => {
              const o = conf.orden && conf.orden.col === c.id ? conf.orden : null;
              return (
                <th class={c.cls} title={c.t} aria-sort={o ? (o.desc ? 'descending' : 'ascending') : undefined}>
                  {c.v ? <button class="th-orden" onClick={() => ordenar(c)} title="Ordenar">{c.t}<span aria-hidden="true">{o ? (o.desc ? ' ↓' : ' ↑') : ''}</span></button> : c.t}
                </th>
              );
            })}</tr></thead>
            <tbody>
              {pintar.map((p) => (p.g !== undefined ? (
                <tr class="grupo" key={'g' + p.g}>
                  {conMarcas && <td class="c-marca" />}
                  {visibles.map((c, i) => (i === 0 ? <td class={c.cls}><b>{p.g === '' ? 'Sin dato' : p.g}</b> <span class="sub">· {p.fs.length}</span></td>
                    : <td class={c.cls}>{c.suma ? <b>{subtotal(p.fs, c)}</b> : ''}</td>))}
                </tr>
              ) : (
                <tr key={p.f.id} class={(p.f.id === sel ? 'sel' : '') + (marcados.has(p.f.id) ? ' marcada' : '')} onClick={() => onSel && onSel(p.f.id)}>
                  {conMarcas && <td class="c-marca" onClick={(e) => e.stopPropagation()}><input type="checkbox" checked={marcados.has(p.f.id)} onChange={() => marcar(p.f.id)} aria-label="Marcar fila" /></td>}
                  {visibles.map((c) => <td class={c.cls}>{c.f(p.f)}</td>)}
                </tr>
              )))}
            </tbody>
            {conTotal && <tfoot><tr>
              {conMarcas && <td class="c-marca" />}
              {visibles.map((c, i) => (i === 0 ? <td class={c.cls}>{marcadas.length ? `Marcadas: ${marcadas.length} de ${ordenadas.length}` : `Total: ${ordenadas.length}`}</td>
                : <td class={c.cls}>{c.suma ? subtotal(sumadas, c) : ''}</td>))}
            </tr></tfoot>}
          </table>
          {limite < ordenadas.length && <div ref={fin} class="sub tabla-mas">Mostrando {limite} de {ordenadas.length}…</div>}
          {pie && <div class="pie">{pie}</div>}
        </div>
      )}
    </div>
  );
}
