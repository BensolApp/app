// Lectura completa de listas y totales con un servidor que corta en 1.000 filas sin avisar (como el real).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { leerTodo } from '../../paginar.js';
import * as teso from '../../tesoreria.js';
import * as fr from '../../facturas-recibidas.js';

const TOPE = 1000;
// Cliente mínimo de supabase-js: filtros, orden, limit y range sobre tablas en memoria.
function cliente(tablas) {
  const c = { peticiones: 0 };
  c.from = (t) => {
    const f = [], orden = [];
    let ini = 0, fin = Infinity;
    const q = {
      select: () => q,
      eq: (k, v) => (f.push((x) => x[k] === v), q), neq: (k, v) => (f.push((x) => x[k] !== v), q),
      gte: (k, v) => (f.push((x) => x[k] >= v), q), lte: (k, v) => (f.push((x) => x[k] <= v), q), lt: (k, v) => (f.push((x) => x[k] < v), q),
      order: (k, o = {}) => (orden.push([k, o.ascending === false ? -1 : 1]), q),
      limit: (n) => (fin = n - 1, q), range: (a, b) => (ini = a, fin = b, q),
      then: (ok, ko) => {
        c.peticiones++;
        // Sin orden único el servidor puede devolver los empates en cualquier orden: se barajan en cada petición.
        const filas = (tablas[t] || []).filter((x) => f.every((g) => g(x))).map((x) => [Math.random(), x])
          .sort(([ra, a], [rb, b]) => { for (const [k, s] of orden) if (a[k] !== b[k]) return a[k] < b[k] ? -s : s; return ra - rb; }).map(([, x]) => x);
        return Promise.resolve({ data: filas.slice(ini, Math.min(fin + 1, ini + TOPE)), error: null }).then(ok, ko);
      },
    };
    return q;
  };
  return c;
}
const N = 2350;
const serie = (g) => Array.from({ length: N }, (_, i) => g(i, 'id' + String(i).padStart(5, '0')));
const unicos = (l, k = 'id') => new Set(l.map((x) => x[k])).size;
const tablas = {
  teso_movimientos: serie((i, id) => ({ id, cuenta_id: 'c1', f_operacion: '2026-03-0' + (1 + (i % 5)), creado_en: '2026-04-01', importe: -1.25, estado: 'clasificado', tipo: 'material', huella: 'h' + i })),
  teso_gastos: serie((i, id) => ({ id, marca: 'BENSOL', fecha: '2026-03-0' + (1 + (i % 5)), creado_en: '2026-04-01', total: 1 })),
  facturas_recibidas: serie((i, id) => ({ id, marca: 'BENSOL', estado: 'revisada', creado_en: '2026-04-01', fecha: '2026-03-01', numero: 'F', cif: 'X', proveedor: 'P', base: 10, iva: 2.1, total: 12.1 })),
  v_factura_pago: serie((i, id) => ({ factura_id: id, marca: 'BENSOL', estado_pago: i % 2 ? 'pagada' : 'pendiente' })),
  v_facturas_sin_gasto: serie((i, id) => ({ factura_id: id, marca: 'BENSOL', fecha: '2026-03-01' })),
  v_conciliacion_propuestas: serie((i, id) => ({ gasto_id: id, movimiento_id: 'm' + (i % 7), marca: 'BENSOL', gasto_fecha: '2026-03-01', rango: 1 })),
};

test('leerTodo: 0, 999, 1.000 y 2.350 filas; propaga el error', async () => {
  for (const [n, pet] of [[0, 1], [999, 1], [1000, 2], [2350, 3]]) {
    const c = cliente({ t: Array.from({ length: n }, (_, id) => ({ id })) });
    assert.equal(unicos(await leerTodo(() => c.from('t').select('*').order('id'))), n);
    assert.equal(c.peticiones, pet);
  }
  await assert.rejects(leerTodo(() => ({ range: async () => ({ data: null, error: new Error('fallo') }) })), /fallo/);
});

test('tesorería: listas completas y suma exacta por encima de 1.000', async () => {
  const c = cliente(tablas);
  const movs = await teso.movimientosPeriodo(c, { desde: '2026-01-01', hasta: '2026-12-31' });
  assert.equal(unicos(movs), N);
  assert.equal(teso.resumen(movs, { cuentas: [{ id: 'c1', tipo: 'empresa' }] }).pagado, N * 1.25);
  assert.equal(unicos(await teso.gastos(c, { marca: 'BENSOL' })), N);
  assert.equal((await teso.pagosFacturas(c)).size, N);
  assert.equal(unicos(await teso.facturasPorPagar(c)), N / 2);
  assert.equal((await teso.huellasGuardadas(c, 'c1', '2026-01-01', '2026-12-31')).size, N);
  assert.equal(unicos(await teso.propuestasConciliacion(c), 'gasto_id'), N);
  assert.equal(unicos(await teso.facturasSinGasto(c), 'factura_id'), N);
  const av = await teso.datosAvisos(c);
  assert.equal(unicos(av.movs), N); assert.equal(unicos(av.gastos), N);
});

test('facturas recibidas: todas con limite null, tope con limite, libro de IVA completo', async () => {
  const c = cliente(tablas);
  assert.equal(unicos(await fr.listar(c, { limite: null })), N);
  assert.equal((await fr.listar(c, { limite: 50 })).length, 50);
  const csv = await fr.libroIvaRecibidas(c, { anio: 2026, trim: 1 });
  assert.equal(csv.split('\r\n').filter((l) => l.includes('01/03/2026')).length, N);
});

test('ningún .limit() por encima de 1.000: el servidor lo cortaría callado', () => {
  const raiz = path.resolve(import.meta.dirname, '../..');
  const js = [...fs.readdirSync(raiz), ...fs.readdirSync(raiz + '/admin/src').map((f) => 'admin/src/' + f)].filter((f) => /\.(js|jsx|html)$/.test(f));
  const malos = js.flatMap((f) => [...fs.readFileSync(path.join(raiz, f), 'utf8').matchAll(/\.limit\((\d+)\)/g)].filter((m) => Number(m[1]) > TOPE).map((m) => f + ' ' + m[0]));
  assert.deepEqual(malos, []);
});
