// Listas de la app (supabase-db.js) por encima de 1.000 filas, con un servidor que corta sin avisar.
import test from 'node:test';
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import path from 'node:path';

const RAIZ = process.env.RAIZ_APP || path.resolve(import.meta.dirname, '../..');
const { supabase } = await import(pathToFileURL(path.join(RAIZ, 'supabase-client.js')));
const db = await import(pathToFileURL(path.join(RAIZ, 'supabase-db.js')));
supabase.auth.stopAutoRefresh();

const TOPE = 1000;
let tablas = {}, fallo = null, pedidos = [];
// Consulta mínima: filtros, orden y rango. Sin orden: el de la tabla; los empates, barajados.
supabase.from = (t) => {
  const f = [], orden = []; let ini = 0, fin = Infinity;
  const q = {
    select: () => q,
    eq: (k, v) => (f.push((x) => (k === 'parte.obra_id' ? x.parte.obra_id : x[k]) === v), q),
    gte: (k, v) => (f.push((x) => x[k] >= v), q), in: (k, l) => (f.push((x) => l.includes(x[k])), q),
    order: (k, o = {}) => (orden.push([k, o.ascending === false ? -1 : 1]), q),
    range: (a, b) => (ini = a, fin = b, q),
    then: (bien, mal) => {
      pedidos.push({ ini, orden: orden.map(([k]) => k) });
      if (fallo && ini >= fallo.desde) return Promise.resolve({ data: null, error: { message: fallo.mensaje } }).then(bien, mal);
      let filas = (tablas[t] || []).filter((x) => f.every((g) => g(x)));
      if (orden.length) filas = filas.map((x) => [Math.random(), x]).sort(([ra, a], [rb, b]) => { for (const [k, s] of orden) if (a[k] !== b[k]) return a[k] < b[k] ? -s : s; return ra - rb; }).map(([, x]) => x);
      return Promise.resolve({ data: filas.slice(ini, Math.min(fin + 1, ini + TOPE)), error: null }).then(bien, mal);
    },
  };
  return q;
};
// Los id van al revés que el orden de la tabla: si alguien reordena por id, se nota.
const serie = (n) => Array.from({ length: n }, (_, i) => ({ id: 'id' + String(99999 - i), parte_id: 'p' + (i % 3), obra_id: 'o1', empleado_id: 'e' + (i % 7), categoria: 'obra', fecha: '2026-12-01',
  entrada: '2026-12-0' + (1 + (i % 5)), creado_en: '2026-12-01', created_at: '2026-12-01', parte: { obra_id: 'o1' } }));
const LISTAS = {
  listarAdjuntosPartes: ['parte_adjuntos', () => db.listarAdjuntosPartes(['p0', 'p1', 'p2'])],
  listarHorasPartes: ['parte_horas', () => db.listarHorasPartes(['p0', 'p1', 'p2'])],
  listarMaterialesPartes: ['parte_materiales', () => db.listarMaterialesPartes(['p0', 'p1', 'p2'])],
  listarPartes: ['partes', () => db.listarPartes('o1', '2026-01-01')],
  listarFichajes: ['fichajes', () => db.listarFichajes('2026-01-01')],
  listarImputaciones: ['imputaciones', () => db.listarImputaciones({ desde: '2026-01-01' })],
  repartoObra: ['parte_reparto', () => db.repartoObra('o1')],
};
for (const [nombre, [tabla, leer]] of Object.entries(LISTAS)) {
  test(nombre + ': completa y sin repetidos con 0, 999, 1.000 y 2.350 filas; orden terminado en id', async () => {
    fallo = null;
    for (const n of [0, 999, 1000, 2350]) {
      tablas = { [tabla]: serie(n) }; pedidos = [];
      const filas = await leer();
      assert.equal(filas.length, n); assert.equal(new Set(filas.map((x) => x.id)).size, n);
      for (const p of pedidos.filter((x) => x.ini > 0)) assert.equal(p.orden.at(-1), 'id');
    }
  });
  test(nombre + ': el error llega como Error con el mensaje, también en la segunda página', async () => {
    tablas = { [tabla]: serie(2350) };
    for (const desde of [0, 1000]) {
      fallo = { desde, mensaje: 'permiso denegado' };
      await assert.rejects(leer(), (e) => e instanceof Error && e.message === 'permiso denegado');
    }
    fallo = null;
  });
}
test('horas, materiales y reparto: por debajo de 1.000, en el orden en que los da el servidor', async () => {
  for (const n of ['listarHorasPartes', 'listarMaterialesPartes', 'repartoObra']) {
    const [tabla, leer] = LISTAS[n];
    tablas = { [tabla]: serie(40) };
    assert.deepEqual((await leer()).map((x) => x.id), tablas[tabla].map((x) => x.id));
  }
});
