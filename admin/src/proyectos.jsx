// Facturación › Proyectos (#/facturacion/proyectos, solo Administración; etapa225): ingreso, coste y margen de
// cada proyecto de cliente (v_proyecto_margen) y qué parte toca a cada colaborador (v_proyecto_reparto). Solo consulta.
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { supabase, leerTodo, MARCA } from './datos.js';
import { eur, pct } from './util.js';
import { Dividido, Esqueleto, Estado, TextoConEnlaces } from './comun.jsx';
import { agruparProyectos, sumarProyectos, totalesColaborador, estadoReparto, ESTADOS_REPARTO } from './proyectos-calc.js';

const cifra = (x) => (Math.abs(x) > 0.005 ? eur(x) : <span class="sub">—</span>);
const Cifras = ({ x }) => (
  <>
    <td class="num">{eur(x.ingreso)}</td><td class="num">{eur(x.coste)}</td>
    <td class={'num' + (Number(x.margen) < 0 ? ' falta' : '')}>{eur(x.margen)}</td><td class={'num' + (Number(x.margen) < 0 ? ' falta' : '')}>{pct(x.margen_pct)}</td>
    <td class="num">{eur(x.cobrado_con_iva)}</td>
  </>
);

export function Proyectos({ foco }) {
  const [d, setD] = useState(null);
  const [aviso, setAviso] = useState('');
  const det = useRef();
  useEffect(() => {
    Promise.all([
      leerTodo(() => supabase.from('v_proyecto_margen').select('*').eq('marca', MARCA).order('proyecto_id')),
      leerTodo(() => supabase.from('v_proyecto_reparto').select('*').eq('marca', MARCA).order('id')),
      leerTodo(() => supabase.from('proyectos_cliente').select('id,nota').eq('marca', MARCA).order('id')),
    ]).then(([proyectos, reparto, notas]) => setD({ proyectos, reparto, notas: new Map(notas.map((x) => [x.id, x.nota])) }))
      .catch((e) => setAviso('No se pudieron cargar los proyectos: ' + ((e && e.message) || e)));
  }, []);
  const clientes = useMemo(() => (d ? agruparProyectos(d.proyectos) : []), [d]);
  const cols = useMemo(() => (d ? totalesColaborador(d.reparto) : []), [d]);
  if (aviso) return <div class="aviso aviso-error" role="alert">{aviso}</div>;
  if (!d) return <Esqueleto n={8} />;
  if (!d.proyectos.length) return <div class="vacio">No hay proyectos.</div>;
  const p = d.proyectos.find((x) => x.proyecto_id === foco) || clientes[0].anios[0].filas[0];
  const nota = d.notas.get(p.proyecto_id);
  const suyo = d.reparto.filter((r) => r.proyecto_id === p.proyecto_id).sort((a, b) => String(a.factura).localeCompare(String(b.factura), 'es', { numeric: true }) || String(a.colaborador).localeCompare(String(b.colaborador), 'es'));
  const elegir = (id) => {
    location.hash = `#/facturacion/proyectos/${id}`;
    if (matchMedia('(max-width: 900px)').matches && det.current) det.current.scrollIntoView({ block: 'nearest' });   // en el móvil el reparto va debajo
  };
  return (
    <div class="contab proyectos">
      <h2>Colaboradores</h2>
      {!cols.length ? <div class="vacio">Sin reparto entre colaboradores.</div> : (
        <div class="tabla-caja"><table class="tabla tabla-fija">
          <thead><tr><th>Colaborador</th>{ESTADOS_REPARTO.map(([, t]) => <th class="num c-media">{t}</th>)}<th class="num c-imp">Total</th></tr></thead>
          <tbody>{cols.map((c) => <tr key={c.id}><td>{c.colaborador}</td>{ESTADOS_REPARTO.map(([k]) => <td class="num">{k === 'exigible' && c[k] ? <b>{eur(c[k])}</b> : cifra(c[k])}</td>)}<td class="num">{eur(c.total)}</td></tr>)}</tbody>
          <tfoot><tr><td>Total</td>{ESTADOS_REPARTO.map(([k]) => <td class="num">{eur(cols.reduce((a, c) => a + c[k], 0))}</td>)}<td class="num">{eur(cols.reduce((a, c) => a + c.total, 0))}</td></tr></tfoot>
        </table></div>
      )}
      <h2>Proyectos por cliente y año</h2>
      <Dividido>
        <div class="tabla-caja"><table class="tabla tabla-proy">
          <thead><tr><th>Proyecto y facturas</th><th class="num c-imp">Ingreso (sin IVA)</th><th class="num c-imp">Coste</th><th class="num c-imp">Margen</th><th class="num c-corta">%</th><th class="num c-imp">Cobrado (con IVA)</th></tr></thead>
          <tbody>
            {clientes.map((c) => <>
              <tr class="grupo" key={c.id}><td><b>{c.cliente}</b></td><Cifras x={c.total} /></tr>
              {c.anios.map((a) => <>
                <tr class="anio" key={c.id + a.anio}><td colSpan={6}>{a.anio || 'Sin año'}</td></tr>
                {a.filas.map((x) => (
                  <tr key={x.proyecto_id} class={x === p ? 'sel' : ''} onClick={() => elegir(x.proyecto_id)}>
                    <td><a class="enlace-obra" href={`#/facturacion/proyectos/${x.proyecto_id}`} aria-current={x === p ? 'true' : undefined}>{x.proyecto}</a><span class="sub">{x.facturas ? `Factura ${x.facturas}` : 'Sin facturas'}</span></td><Cifras x={x} />
                  </tr>
                ))}
              </>)}
            </>)}
          </tbody>
          <tfoot><tr><td>Total: {d.proyectos.length}</td><Cifras x={sumarProyectos(d.proyectos)} /></tr></tfoot>
        </table></div>
        <aside class="detalle" ref={det}>
          <div class="ficha">
            <div class="etq">{p.cliente}{p.anio ? ` · ${p.anio}` : ''}</div>
            <div class="concepto">{p.proyecto}</div>
            {nota && <p class="nota"><TextoConEnlaces texto={nota} /></p>}
            <h2>Reparto por colaborador y factura</h2>
            {!suyo.length ? <div class="sub">Este proyecto no tiene reparto.</div> : (
              <table class="mini reparto"><tbody>
                {suyo.map((r) => { const [tono, t] = estadoReparto(r.estado); return (
                  <tr key={r.id}><td><b>{r.colaborador}</b><div class="sub"><a href={`#/facturacion/emitidas/${r.factura_id}`}>Factura {r.factura}</a>{r.hito ? ` · ${r.hito}` : ''}</div><Estado tono={tono}>{t}</Estado>{r.nota && <div class="sub"><TextoConEnlaces texto={r.nota} /></div>}</td><td class="num">{eur(r.importe)}</td></tr>
                ); })}
                <tr><td><b>Total</b></td><td class="num"><b>{eur(suyo.reduce((a, r) => a + (Number(r.importe) || 0), 0))}</b></td></tr>
              </tbody></table>
            )}
            <p class="sub">Solo consulta: «A pagar» sale cuando la factura del cliente está cobrada.</p>
          </div>
        </aside>
      </Dividido>
    </div>
  );
}
