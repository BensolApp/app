// Lectura del presupuesto de obra por medición (Excel y BC3). Datos inventados.
import test from 'node:test';
import assert from 'node:assert/strict';
import { deExcel, deBC3, totalDe } from '../../admin/src/medicion-import.js';
import { parseBC3 } from '../../bc3-import.js';

test('Excel: capítulos, números con coma y filas incompletas avisadas', () => {
  const { partidas, avisos } = deExcel([
    ['Presupuesto de prueba'], [], ['Código', 'Descripción', 'Ud.', 'Cantidad', 'Precio unit.', 'Importe'],
    ['01', 'Estructura'], ['01.01', 'Hormigón', 'm3', 10, 100.5, 1005], ['01.02', 'Acero', 'kg', '1.250,5', '2,5', 3126.25],
    ['02', 'Cubierta'], ['02.01', 'Chapa', 'm2', 20, null], [null, 'TOTAL', null, null, null, 4131.25],
  ]);
  assert.deepEqual(partidas.map((p) => [p.capitulo_codigo, p.codigo, p.unidad, p.medicion, p.precio]), [['01', '01.01', 'm3', 10, 100.5], ['01', '01.02', 'kg', 1250.5, 2.5]]);
  assert.equal(totalDe(partidas), 4131.25);
  assert.equal(avisos.length, 2);
  assert.match(avisos[0], /02\.01/);
});
test('Excel sin cabecera: error claro', () => assert.throws(() => deExcel([['a', 'b'], [1, 2]]), /cabecera/));

test('BC3: la medición sale de ~M y, si no hay, de ~D', () => {
  const bc3 = ['~V|PRUEBA|FIEBDC-3/2016|x||ANSI|', '~C|P##||Obra|0||0|', '~C|01#||Estructura|0||0|', '~C|01.01|m3|Hormigón|100||0|', '~C|01.02|kg|Acero|2.5||0|', '~C|MO|h|Oficial|20||1|',
    '~D|P##|01#\\1\\1\\|', '~D|01#|01.01\\1\\10\\01.02\\1\\500\\|', '~D|01.01|MO\\1\\2\\|', '~M|01#\\01.02|1\\2|480|'].join('\r\n');
  const base = parseBC3(new TextEncoder().encode(bc3.replace(/ó/g, 'o')).buffer);
  const { partidas } = deBC3(base);
  assert.deepEqual(partidas.map((p) => [p.capitulo_codigo, p.codigo, p.medicion, p.precio]), [['01', '01.01', 10, 100], ['01', '01.02', 480, 2.5]]);
  assert.equal(totalDe(partidas), 2200);
});
