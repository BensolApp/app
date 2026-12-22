import { useEffect, useRef, useState } from 'preact/hooks';
import { enCampo, conModificador, paletaAbierta, trozosConEnlaces } from './util.js';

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

// Texto libre (referencias, notas) con sus direcciones https enlazadas
export const TextoConEnlaces = ({ texto }) => trozosConEnlaces(texto).map((x) => (x.url ? <a href={x.url} target="_blank" rel="noopener">Abrir enlace</a> : x.t));

// Carga: filas grises en lugar de «Cargando…» (se ve dónde va a salir el dato).
export const Esqueleto = ({ n = 8 }) => <div class="esqueleto" role="status" aria-label="Cargando">{Array.from({ length: n }, () => <div />)}</div>;

// Lista + detalle (+ documento) con el detalle redimensionable (X1). El ancho se
// recuerda en este navegador. En pantallas estrechas va uno debajo de otro, sin asa.
const ANCHO = 'bensol-panel-detalle';
const leerAncho = () => { try { return Number(localStorage.getItem(ANCHO)) || 0; } catch { return 0; } };
export function Dividido({ children, visor }) {
  const ref = useRef();
  const [ancho, setAncho] = useState(leerAncho);
  const poner = (px) => {
    const max = ref.current ? ref.current.clientWidth * 0.6 : 900;
    const v = Math.round(Math.max(320, Math.min(max, px)));
    setAncho(v);
    try { localStorage.setItem(ANCHO, String(v)); } catch { /* sin almacenamiento */ }
  };
  const arrastrar = (e) => {
    e.preventDefault();
    const caja = ref.current.getBoundingClientRect();
    const asa = e.currentTarget;
    asa.setPointerCapture(e.pointerId);
    // el detalle va a la derecha del asa; con visor, el visor ocupa lo que queda a la derecha
    const derecha = visor ? ref.current.querySelector('.visor').getBoundingClientRect().left : caja.right;
    const mov = (ev) => poner(derecha - ev.clientX);
    const fin = () => { asa.removeEventListener('pointermove', mov); asa.removeEventListener('pointerup', fin); };
    asa.addEventListener('pointermove', mov); asa.addEventListener('pointerup', fin);
  };
  const tecla = (e) => {
    const w = ancho || ref.current.querySelector('.detalle').clientWidth;
    if (e.key === 'ArrowLeft') { e.preventDefault(); poner(w + 40); }
    else if (e.key === 'ArrowRight') { e.preventDefault(); poner(w - 40); }
  };
  const [lista, detalle] = children;
  return (
    <div class={'dividido' + (visor ? ' con-visor' : '')} ref={ref} style={ancho ? { '--det': ancho + 'px' } : undefined}>
      {lista}
      <div class="asa" role="separator" aria-orientation="vertical" aria-label="Ancho del detalle (← →)" tabIndex={0} title="Arrastra para cambiar el ancho del detalle (o ← →)" onPointerDown={arrastrar} onKeyDown={tecla} onDblClick={() => { setAncho(0); try { localStorage.removeItem(ANCHO); } catch { /* */ } }} />
      {detalle}
      {visor}
    </div>
  );
}

// PDF al lado del registro (X1): el visor de Drive en un marco. Solo para enlaces de
// Google Drive (facturas y gastos); los documentos laborales van por doc_url (MEM-003).
export const urlVisor = (url) => {
  const m = /^https:\/\/drive\.google\.com\/(?:file\/d\/|open\?id=)([\w-]+)/.exec(url || '');
  return m ? `https://drive.google.com/file/d/${m[1]}/preview` : null;
};
export const Visor = ({ url, titulo, cerrar }) => (
  <section class="visor" aria-label={titulo}>
    <div class="visor-cab"><span class="trunc">{titulo}</span>
      <a class="btn btn-sec btn-peq" href={url.replace(/\/preview$/, '/view')} target="_blank" rel="noopener">Abrir aparte</a>
      <button class="btn btn-sec btn-peq" onClick={cerrar} title="Cerrar (Esc)">Cerrar <Kbd>Esc</Kbd></button>
    </div>
    <iframe src={url} title={titulo} referrerpolicy="no-referrer" />
  </section>
);

// Componentes R1 (BEN-SIS-MEM-015 §4)
// Estado: punto + color + texto (nunca solo color). tono: ok · av (pendiente) · ko (vencido) · in (informativo) · gr (cerrado)
export const Estado = ({ tono = 'gr', children }) => <span class={'est e-' + tono}>{children}</span>;

// KPI: etiqueta, cifra y nota. Con href es un enlace; aviso, borde rojo a la izquierda.
export const Kpi = ({ e, v, nota, href, aviso, falta }) => {
  const dentro = <><span class="etq">{e}</span><b class={'tarjeta-n' + (falta ? ' falta' : '')}>{v}</b>{nota != null && <span class="sub">{nota}</span>}</>;
  const cls = 'tarjeta' + (aviso ? ' t-aviso' : '');
  return href ? <a class={cls} href={href}>{dentro}</a> : <div class={cls}>{dentro}</div>;
};

// Estado vacío con acción: qué pasa y qué hacer.
export const Vacio = ({ children, accion, onAccion }) => (
  <div class="vacio">{children}{accion && <div><button class="btn btn-sec btn-peq" onClick={onAccion}>{accion}</button></div>}</div>
);
