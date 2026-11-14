// BENSOL · partidas-calc.js · Cuentas puras del presupuesto por partidas (etapa 2 del buscador de partidas).
// Sin DOM ni red: se prueban en node. Lo usa index.html (importar partidas de la base de precios a un presupuesto).

const r2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
const num = (v) => { const n = Number(String(v == null ? '' : v).replace(',', '.')); return Number.isFinite(n) ? n : 0; };

/** Capítulos de presupuesto = grupos BENSOL (sql/etapa106), en su orden. Se usan si V.bp.grupos aún no se ha cargado. */
export const CAPITULOS_BASE = [
  { clave: 'demoliciones', nombre: 'Demoliciones', orden: 1, padre: null },
  { clave: 'mov_tierras', nombre: 'Movimiento de tierras', orden: 2, padre: null },
  { clave: 'estructura', nombre: 'Estructura', orden: 3, padre: null },
  { clave: 'albanileria', nombre: 'Albañilería', orden: 4, padre: null },
  { clave: 'tabiqueria', nombre: 'Tabiquería y pladur', orden: 5, padre: null },
  { clave: 'ayudas', nombre: 'Ayudas', orden: 6, padre: null },
  { clave: 'instalaciones', nombre: 'Instalaciones', orden: 7, padre: null },
  { clave: 'saneamiento', nombre: 'Saneamiento y pluviales', orden: 1, padre: 'instalaciones' },
  { clave: 'fontaneria', nombre: 'Fontanería', orden: 2, padre: 'instalaciones' },
  { clave: 'electricidad', nombre: 'Electricidad', orden: 3, padre: 'instalaciones' },
  { clave: 'clima', nombre: 'Climatización y ventilación', orden: 4, padre: 'instalaciones' },
  { clave: 'solar', nombre: 'Energía solar', orden: 5, padre: 'instalaciones' },
  { clave: 'pci', nombre: 'Contraincendios', orden: 6, padre: 'instalaciones' },
  { clave: 'acabados', nombre: 'Acabados', orden: 8, padre: null },
  { clave: 'otros', nombre: 'Otros', orden: 9, padre: null },
];

/** Lista plana de capítulos en orden de presupuesto: [{clave, nombre (el que se guarda en seccion), padre}]. */
export function listaCapitulos(grupos) {
  const g = Array.isArray(grupos) && grupos.length ? grupos : CAPITULOS_BASE;
  const top = g.filter((x) => !x.padre).slice().sort((a, b) => a.orden - b.orden);
  const out = [];
  top.forEach((t) => {
    out.push({ clave: t.clave, nombre: t.nombre, padre: null });
    g.filter((x) => x.padre === t.clave).sort((a, b) => a.orden - b.orden)
      .forEach((s) => out.push({ clave: s.clave, nombre: t.nombre + ' · ' + s.nombre, padre: t.clave }));
  });
  return out;
}

/** Nombre de capítulo (valor de `seccion`) de un grupo BENSOL; «Otros» si no se conoce. */
export function seccionDeGrupo(clave, grupos) {
  const l = listaCapitulos(grupos);
  const f = l.find((x) => x.clave === clave) || l.find((x) => x.clave === 'otros');
  return f ? f.nombre : 'Otros';
}

/** Posición de una sección en el orden de capítulos; las que no son del catálogo (texto libre, 'Instalación', 'Retirada'…) van al final (1e6). */
export function indiceCapitulo(nombre, grupos) {
  const n = String(nombre == null ? '' : nombre).trim();
  const i = listaCapitulos(grupos).findIndex((x) => x.nombre === n);
  return i < 0 ? 1e6 : i;
}

/**
 * Agrupa líneas por sección y ordena los capítulos: los del catálogo en su orden y, detrás, el resto en el
 * orden en que aparecen. `getSec` da el nombre de sección de la línea (por defecto l.seccion || vacío).
 * Devuelve [{nombre, ord, lineas}]. Si ninguna sección es del catálogo (salvo, a lo sumo, «Otros»), el orden NO cambia.
 */
export function agruparPorCapitulos(lineas, getSec, grupos, getOrd) {
  const gs = getSec || ((l) => l.seccion);
  const go = getOrd || ((l) => indiceCapitulo(gs(l), grupos));
  const out = [];
  (lineas || []).forEach((l) => {
    const nombre = gs(l);
    let s = out.find((x) => x.nombre === nombre);
    if (!s) { s = { nombre, ord: go(l), lineas: [] }; out.push(s); }
    s.lineas.push(l);
  });
  const otros = indiceCapitulo('Otros', grupos);
  if (!out.some((s) => s.ord < 1e6 && s.ord !== otros)) return out;   // ningún capítulo de la base (solo «Otros» o texto libre): orden actual
  return out.map((s, i) => ({ s, i })).sort((a, b) => (a.s.ord - b.s.ord) || (a.i - b.i)).map((x) => x.s);
}

/**
 * Precio unitario de una partida del descompuesto, con exclusión opcional de líneas de material.
 *  - lineas: salida de descompuesto_partida: [{orden, hijo_codigo, tipo, cantidad, precio}] (importe ignorado).
 *  - excluidos: Set/array de `orden` de las líneas de MATERIAL no incluidas.
 *  - precioOficial: precio de la partida en la base. Con todo incluido se devuelve tal cual (no la suma recalculada,
 *    que puede diferir en céntimos). Sin precioOficial se devuelve la suma.
 * Las líneas de tipo porcentaje se aplican sobre la suma de las líneas NO porcentuales INCLUIDAS anteriores (orden menor).
 * Devuelve {precio, suma, recalculado, importes: {orden: importe}}.
 */
export function recalcularPrecioPartida(lineas, excluidos, precioOficial) {
  const ex = new Set(Array.from(excluidos || []).map(Number));
  const ls = (lineas || []).slice().sort((a, b) => a.orden - b.orden);
  const importes = {};
  let suma = 0;
  ls.forEach((l) => {
    let imp = 0;
    if (!ex.has(Number(l.orden))) {
      if (l.tipo === 'porcentaje') {
        const base = ls.filter((x) => x.orden < l.orden && x.tipo !== 'porcentaje' && !ex.has(Number(x.orden)))
          .reduce((t, x) => t + num(x.cantidad) * num(x.precio), 0);
        imp = base * num(l.cantidad);
      } else imp = num(l.cantidad) * num(l.precio);
    }
    importes[l.orden] = imp; suma += imp;
  });
  const hayExcl = ls.some((l) => ex.has(Number(l.orden)));
  const oficial = precioOficial == null || precioOficial === '' ? null : num(precioOficial);
  const precio = !hayExcl && oficial != null ? r2(oficial) : r2(suma);
  return { precio, suma: r2(suma), recalculado: hayExcl || oficial == null, importes };
}

/** `orden` de la línea de material de mayor importe (para «Sin suministro del material principal»); null si no hay materiales. */
export function materialPrincipal(lineas) {
  let mejor = null, imp = -1;
  (lineas || []).forEach((l) => {
    if (l.tipo !== 'material') return;
    const i = num(l.cantidad) * num(l.precio);
    if (i > imp) { imp = i; mejor = l.orden; }
  });
  return mejor;
}

/** Ajustes de precio (opcionales, a 0 por defecto): venta = base × (1+reforma) × (1+indirectos) × (1+GG+BI). Con todo a 0 devuelve la base tal cual. */
export const AJUSTES_CERO = { indirectos: 0, gg_bi: 0, reforma: 0 };
export function normalizarAjustes(a) {
  const x = a && typeof a === 'object' ? a : {};
  const p = (v) => { const n = num(v); return n > 0 && n <= 500 ? n : 0; };
  return { indirectos: p(x.indirectos), gg_bi: p(x.gg_bi), reforma: p(x.reforma) };
}
export const hayAjustes = (a) => { const n = normalizarAjustes(a); return n.indirectos > 0 || n.gg_bi > 0 || n.reforma > 0; };
export function precioConAjustes(base, ajustes) {
  const a = normalizarAjustes(ajustes), b = num(base);
  if (!hayAjustes(a)) return b;
  return r2(b * (1 + a.reforma / 100) * (1 + a.indirectos / 100) * (1 + a.gg_bi / 100));
}
