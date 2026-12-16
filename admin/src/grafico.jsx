// Gráfico de líneas mínimo en SVG (sin librerías: el panel tiene un presupuesto de 150 kB).
// x: etiquetas (meses, días…); series: [{ t, cls, v: [números alineados con x] }].
import { eur } from './util.js';

export function Lineas({ x, series, alto = 180, titulo }) {
  const W = 640, H = alto, iz = 8, de = 8, ar = 10, ab = 6;
  const todos = series.flatMap((s) => s.v).filter((v) => v != null);
  if (!x.length || !todos.length) return <div class="vacio">Sin datos para el gráfico.</div>;
  const min = Math.min(0, ...todos), max = Math.max(1, ...todos);
  const px = (i) => iz + (x.length === 1 ? (W - iz - de) / 2 : (i * (W - iz - de)) / (x.length - 1));
  const py = (v) => ar + (H - ar - ab) * (1 - (v - min) / (max - min || 1));
  const cada = Math.max(1, Math.ceil(x.length / 8));
  return (
    <figure class="grafico">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={titulo} preserveAspectRatio="none">
        <line x1={iz} x2={W - de} y1={py(0)} y2={py(0)} class="g-cero" />
        {series.map((s) => (
          <polyline class={'g-linea ' + (s.cls || '')} points={s.v.map((v, i) => (v == null ? null : `${px(i)},${py(v)}`)).filter(Boolean).join(' ')} />
        ))}
      </svg>
      {/* etiquetas en HTML: el SVG se estira a lo ancho y deformaría el texto */}
      <div class="g-ejex" aria-hidden="true">{x.map((t, i) => (i % cada === 0 || i === x.length - 1 ? <span style={{ left: (100 * px(i)) / W + '%' }} class={i === 0 ? 'g-ini' : i === x.length - 1 ? 'g-fin' : ''}>{t}</span> : null))}</div>
      <figcaption>
        {series.map((s) => <span class="g-ley"><i class={'g-muestra ' + (s.cls || '')} />{s.t}: <b>{eur(s.v.filter((v) => v != null).slice(-1)[0])}</b></span>)}
        <span class="sub">máx. {eur(max)}</span>
      </figcaption>
    </figure>
  );
}
