// Aviso interno de mínimo de obra (cifras inventadas): límites exactos, con y sin urgencia, y nada de ello en el PDF.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { minimoNoAlcanzado as m } from '../../admin/src/minimo-obra.js';

const par = { minimo_obra: 800, minimo_urgencia: 200 };
test('avisa solo por debajo del mínimo que corresponde', () => {
  assert.equal(m(799.99, 1, par, false), 800); assert.equal(m(800, 1, par, false), null);
  assert.equal(m(500, 1, par, true), null); assert.equal(m(199.99, 1, par, true), 200); assert.equal(m(200, 1, par, true), null);
});
test('sin partidas o sin mínimo fijado no avisa', () => {
  assert.equal(m(0, 0, par, false), null);
  assert.equal(m(10, 1, { minimo_obra: null }, false), null); assert.equal(m(10, 1, par.x, true), null); assert.equal(m(10, 1, { minimo_obra: 800 }, true), null);
});
test('el generador del PDF no menciona mínimo ni urgencia', () => {
  const src = fs.readFileSync(new URL('../../admin/src/presupuesto-mares.jsx', import.meta.url), 'utf8');
  const pdf = src.slice(src.indexOf('export async function pdfPresupuesto'), src.indexOf('export function PreciosAjustes'));
  assert.ok(pdf.length > 1000); assert.doesNotMatch(pdf, /m[ií]nimo|urgencia/i);
});
