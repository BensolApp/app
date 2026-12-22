// Facturación › Proyectos: agrupación por cliente y año, totales y textos del reparto. Datos inventados.
import test from 'node:test';
import assert from 'node:assert/strict';
import { agruparProyectos, sumarProyectos, totalesColaborador, estadoReparto } from '../../admin/src/proyectos-calc.js';

const p = (cliente_id, cliente, anio, proyecto, ingreso, coste) => ({ cliente_id, cliente, anio, proyecto, ingreso, coste, margen: ingreso - coste, cobrado_con_iva: ingreso * 1.21 });
const filas = [p('b', 'Cliente B', 2025, 'P 10', 100, 40), p('a', 'Cliente A', 2024, 'Viejo', 200, 250), p('b', 'Cliente B', 2025, 'P 2', 300, 60), p('b', 'Cliente B', 2026, 'Nuevo', 0.1, 0), p('c', 'Cliente A', 2026, 'Otro', 50, 0)];

test('agrupa por cliente (por id, no por nombre) y año', () => {
  const g = agruparProyectos(filas);
  assert.deepEqual(g.map((c) => [c.id, c.cliente]), [['a', 'Cliente A'], ['c', 'Cliente A'], ['b', 'Cliente B']]);
  assert.deepEqual(g[2].anios.map((a) => [a.anio, a.filas.map((x) => x.proyecto)]), [[2026, ['Nuevo']], [2025, ['P 2', 'P 10']]]);
});
test('totales: el % es del conjunto; sin ingreso no hay %', () => {
  const t = agruparProyectos(filas)[2];
  assert.equal(t.total.ingreso, 400.1); assert.equal(t.total.margen, 300.1); assert.equal(t.total.margen_pct, 75);
  assert.equal(t.anios[1].total.margen_pct, 75);
  assert.equal(agruparProyectos(filas)[0].total.margen_pct, -25);
  assert.equal(sumarProyectos([]).margen_pct, null);
  assert.equal(sumarProyectos([{ ingreso: 0.1 }, { ingreso: 0.2 }]).ingreso, 0.3);
});
test('totales por colaborador y estado; primero, a quien hay que pagar', () => {
  const r = (tercero_id, estado, importe) => ({ tercero_id, colaborador: 'Colaborador ' + tercero_id, estado, importe });
  assert.deepEqual(totalesColaborador([r(1, 'previsto', 900), r(2, 'exigible', 0.1), r(2, 'exigible', 0.2), r(2, 'pagado', 5), r(1, 'en_espera', 10)]), [
    { id: 2, colaborador: 'Colaborador 2', exigible: 0.3, previsto: 0, en_espera: 0, pagado: 5, total: 5.3 },
    { id: 1, colaborador: 'Colaborador 1', exigible: 0, previsto: 900, en_espera: 10, pagado: 0, total: 910 }]);
});
test('estados en palabras', () => {
  assert.deepEqual(['exigible', 'previsto', 'en_espera', 'pagado'].map((e) => estadoReparto(e)[1]), ['A pagar', 'Previsto, cuando se cobre la factura', 'En espera de confirmar', 'Pagado']);
});
