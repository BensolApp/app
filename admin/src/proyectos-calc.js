// Proyectos de cliente (Facturación › Proyectos): agrupar, sumar y poner en palabras. Módulo puro (se prueba con node --test).
const cent = (x) => Math.round((Number(x) || 0) * 100);

export const ESTADOS_REPARTO = [['exigible', 'A pagar', 'av'], ['previsto', 'Previsto, cuando se cobre la factura', 'in'], ['en_espera', 'En espera de confirmar', 'gr'], ['pagado', 'Pagado', 'ok']];
export const estadoReparto = (e) => { const x = ESTADOS_REPARTO.find(([k]) => k === e); return x ? [x[2], x[1]] : ['gr', 'Sin estado']; };

// Suma de proyectos (en céntimos, para que cuadre); el % es el del conjunto, no la media de los %.
export const sumarProyectos = (filas) => {
  const s = (k) => filas.reduce((a, x) => a + cent(x[k]), 0);
  const ingreso = s('ingreso'), margen = s('margen');
  return { n: filas.length, ingreso: ingreso / 100, coste: s('coste') / 100, margen: margen / 100, margen_pct: ingreso ? Math.round((1000 * margen) / ingreso) / 10 : null, cobrado_con_iva: s('cobrado_con_iva') / 100 };
};
const grupos = (filas, clave) => { const m = new Map(); filas.forEach((x) => { const k = clave(x); if (!m.has(k)) m.set(k, []); m.get(k).push(x); }); return [...m]; };
const es = (a, b) => String(a ?? '').localeCompare(String(b ?? ''), 'es', { numeric: true });

// [{ id, cliente, total, anios: [{ anio, total, filas }] }]: clientes por nombre; años, el último primero
export const agruparProyectos = (filas) => grupos(filas, (x) => x.cliente_id)
  .map(([id, fs]) => ({
    id, cliente: fs[0].cliente || 'Sin cliente', total: sumarProyectos(fs),
    anios: grupos(fs, (x) => x.anio).sort((a, b) => (b[0] || 0) - (a[0] || 0))
      .map(([anio, ps]) => ({ anio, total: sumarProyectos(ps), filas: ps.sort((a, b) => es(a.proyecto, b.proyecto)) })),
  })).sort((a, b) => es(a.cliente, b.cliente));

// Lo que toca a cada colaborador, por estado; ordenado por lo que hay que pagar ya
export const totalesColaborador = (reparto) => grupos(reparto, (x) => x.tercero_id)
  .map(([id, fs]) => ({
    id, colaborador: fs[0].colaborador || 'Sin nombre',
    ...Object.fromEntries(ESTADOS_REPARTO.map(([k]) => [k, fs.filter((x) => x.estado === k).reduce((a, x) => a + cent(x.importe), 0) / 100])),
    total: fs.reduce((a, x) => a + cent(x.importe), 0) / 100,
  })).sort((a, b) => b.exigible - a.exigible || b.total - a.total || es(a.colaborador, b.colaborador));
