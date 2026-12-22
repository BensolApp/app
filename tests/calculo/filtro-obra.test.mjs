// Filtro previo a presupuesto: resultado según los síes y código de las etiquetas nuevas.
import test from 'node:test';
import assert from 'node:assert/strict';
import { PREGUNTAS, propuesta, codigoEtiqueta } from '../../admin/src/filtro-obra.js';

const obra = (n) => Object.fromEntries(PREGUNTAS.map(([k], i) => [k, i < n]));
test('0-1 volver, 2-3 estimación, 4-5 oferta', () => {
  assert.deepEqual([0, 1, 2, 3, 4, 5].map((n) => propuesta(obra(n))), ['volver', 'volver', 'estimacion', 'estimacion', 'oferta', 'oferta']);
});
test('sin las cinco contestadas no hay resultado', () => {
  assert.equal(propuesta({ ...obra(5), [PREGUNTAS[2][0]]: null }), '');
  assert.equal(propuesta({}), '');
});
test('código de etiqueta: sin tildes, sin repetir y válido para la base', () => {
  assert.equal(codigoEtiqueta('Promoción pública'), 'promocion_publica');
  assert.equal(codigoEtiqueta('Hotel', ['hotel', 'hotel_2']), 'hotel_3');
  for (const t of ['¿?', 'x'.repeat(80), ' Ñ-1 ']) assert.match(codigoEtiqueta(t), /^[a-z0-9_]{1,40}$/);
});
