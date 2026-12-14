import { useEffect, useRef } from 'preact/hooks';
import { enCampo, conModificador, paletaAbierta } from './util.js';

// Atajos de teclado mientras el componente está montado. teclas: { 'g': fn, 'enter': fn, ... }
export function useTeclas(teclas, deps) {
  useEffect(() => {
    const h = (e) => {
      if (enCampo(e) || conModificador(e) || paletaAbierta()) return;
      const fn = teclas[e.key.toLowerCase()];
      if (fn) { e.preventDefault(); fn(); }
    };
    addEventListener('keydown', h);
    return () => removeEventListener('keydown', h);
  }, deps);
}

// Tabla con fila seleccionada; ↑/↓ (o J/K) mueve la selección.
// cols: [{ t: 'Título', f: (fila) => contenido, cls }]
export function Tabla({ cols, filas, sel, onSel, vacio, pie }) {
  const ref = useRef();
  const mover = (d) => {
    const i = filas.findIndex((f) => f.id === sel);
    const f = filas[Math.max(0, Math.min(filas.length - 1, i + d))];
    if (f) onSel(f.id);
  };
  useTeclas({ arrowdown: () => mover(1), j: () => mover(1), arrowup: () => mover(-1), k: () => mover(-1) }, [filas, sel]);
  useEffect(() => {
    const tr = ref.current && ref.current.querySelector('tr.sel');
    if (tr) tr.scrollIntoView({ block: 'nearest' });
  }, [sel]);
  if (!filas) return <Esqueleto />;
  if (!filas.length) return <div class="vacio">{vacio}</div>;
  return (
    <div class="tabla-caja" ref={ref}>
      <table class="tabla">
        <thead><tr>{cols.map((c) => <th class={c.cls}>{c.t}</th>)}</tr></thead>
        <tbody>
          {filas.map((f) => (
            <tr key={f.id} class={f.id === sel ? 'sel' : ''} onClick={() => onSel(f.id)}>
              {cols.map((c) => <td class={c.cls}>{c.f(f)}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
      {pie && <div class="pie">{pie}</div>}
    </div>
  );
}

export const Dato = ({ k, children }) => (
  <div class="dato"><span class="etq">{k}</span><span>{children ?? '—'}</span></div>
);

export const Campo = ({ k, children }) => (
  <label class="campo"><span class="etq">{k}</span>{children}</label>
);

export const Kbd = ({ children }) => <kbd>{children}</kbd>;

export const EnlaceDrive = ({ url, children }) => (url && /^https:\/\//.test(url)
  ? <a class="btn btn-sec" href={url} target="_blank" rel="noopener">{children}</a> : null);

// Carga: filas grises en lugar de «Cargando…» (se ve dónde va a salir el dato).
export const Esqueleto = ({ n = 8 }) => <div class="esqueleto" role="status" aria-label="Cargando">{Array.from({ length: n }, () => <div />)}</div>;
