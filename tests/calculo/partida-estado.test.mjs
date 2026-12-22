// Estado de una partida en palabras: precio, certificado y aprobación escrita por separado. Datos inventados.
import test from 'node:test';
import assert from 'node:assert/strict';
import { importe, pendiente, descartada, precioTxt, certificadoTxt, aprobacionTxt, sinDescartadas } from '../../admin/src/partida-estado.js';
import { trozosConEnlaces } from '../../admin/src/util.js';

const pc = (x) => ({ clase: 'contradictorio', aprobado: false, medicion: 2, precio: 100, certificado_estado: null, ...x });
const limpio = (t) => t.replace(/\u00a0/g, ' ');

test('precio: importe o «Sin precio»; sin permiso de costes, «—»', () => {
  assert.equal(limpio(precioTxt(pc({ precio: 1234.5 }))), '1.234,50 €');
  assert.equal(limpio(precioTxt(pc({ precio: 0 }))), '0,00 €');
  assert.equal(precioTxt(pc({ precio: null })), 'Sin precio');
  assert.equal(precioTxt(pc({ precio: undefined })), '—');
  assert.equal(importe(pc({ precio: 0.335, medicion: 3 })), 1.01);
  assert.equal(importe(pc({ medicion: null })), null);
});
test('certificado: los cuatro textos y null no se enseña', () => {
  const t = (e) => (certificadoTxt(pc({ certificado_estado: e })) || [])[1];
  assert.deepEqual(['sin_certificar', 'certificada', 'pagada', 'descartada', null].map(t), ['Sin certificar', 'Certificada, sin cobrar', 'Certificada y pagada', 'Descartada', undefined]);
});
test('aprobación escrita: independiente del precio y del certificado', () => {
  assert.equal(aprobacionTxt(pc({ certificado_estado: 'pagada' }))[1], 'Falta aprobación escrita');
  assert.equal(aprobacionTxt(pc({ aprobado: true }))[1], 'Aprobada');
  assert.equal(aprobacionTxt({ clase: 'contrato' }), null);
  assert.equal(aprobacionTxt(pc({ certificado_estado: 'descartada' })), null);
});
test('una descartada ni está pendiente ni cuenta como sin importe', () => {
  const d = pc({ certificado_estado: 'descartada', precio: null, medicion: null });
  assert.ok(descartada(d) && !pendiente(d) && pendiente(pc()));
  const m = { partidas_sin_importe: 2, pendiente_aprobar: 500.1, venta_vigente: 9000 };
  assert.deepEqual(sinDescartadas(m, [d]), { partidas_sin_importe: 1, pendiente_aprobar: 500.1, venta_vigente: 9000 });
  assert.deepEqual(sinDescartadas(m, [pc({ certificado_estado: 'descartada' })]), { partidas_sin_importe: 2, pendiente_aprobar: 300.1, venta_vigente: 9000 });
  assert.equal(sinDescartadas({ partidas_sin_importe: 0 }, [d]).partidas_sin_importe, 0);   // si el servidor ya no la cuenta, no baja de 0
  assert.equal(sinDescartadas(m, []), m);
});
test('enlaces: solo https, sin arrastrar la puntuación', () => {
  assert.deepEqual(trozosConEnlaces('Correo (https://ejemplo.test/a?b=1).'), [{ t: 'Correo (' }, { url: 'https://ejemplo.test/a?b=1' }, { t: ').' }]);
  for (const t of ['javascript:alert(1)', 'http://ejemplo.test', 'acta 3', 'https://']) assert.deepEqual(trozosConEnlaces(t), [{ t }]);
  assert.deepEqual(trozosConEnlaces('https://ejemplo.test/"onclick="x')[0], { url: 'https://ejemplo.test/' });
  assert.deepEqual(trozosConEnlaces(null), []);
});
