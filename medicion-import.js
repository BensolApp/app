// Presupuesto de obra por medición (etapa237): de Excel o BC3 a filas { capitulo_codigo, capitulo, codigo, resumen, unidad, medicion, precio }.
// Sin DOM ni red. Lo que no se entiende se devuelve en `avisos`: nunca se descarta en silencio.
import { numero, leerXlsx } from './tesoreria.js';
import { parseBC3 } from './bc3-import.js';

const llano = (v) => String(v ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[.:º°]/g, '').trim();
const COLS = [
  ['codigo', /^(codigo|cod|item|n|no|num|partida|ref)$/], ['resumen', /^(resumen|descripcion|concepto|designacion|denominacion|tarea)/],
  ['unidad', /^(unidad|ud|uds|un|um|u)$/], ['medicion', /^(medicion|cantidad|cant|canpres|metrado|computo)/],
  ['precio', /^(precio|pres$|p unit|pu$|unitario|costo unit)/],
];
const txt = (v) => String(v ?? '').trim();

// filas: las de leerXlsx (matriz de celdas). Una fila con código y nombre, sin unidad ni medición, es un capítulo.
export function deExcel(filas) {
  let cab = -1, col = {};
  for (let i = 0; i < Math.min(filas.length, 40) && cab < 0; i++) {
    const c = {};
    (filas[i] || []).forEach((v, j) => { const t = llano(v); for (const [k, re] of COLS) if (c[k] == null && re.test(t)) { c[k] = j; break; } });
    if (COLS.every(([k]) => c[k] != null)) { cab = i; col = c; }
  }
  if (cab < 0) throw new Error('No encuentro la cabecera. Hace falta una fila con: código, resumen, unidad, medición y precio.');
  const partidas = [], avisos = [];
  let cc = '', cap = '';
  filas.slice(cab + 1).forEach((f, i) => {
    const [cod, res, ud] = ['codigo', 'resumen', 'unidad'].map((k) => txt(f[col[k]]));
    const hay = (k) => txt(f[col[k]]) !== '';
    if (!cod && !res) return;
    if (!hay('medicion') && !ud) { if (cod && !/^total/i.test(res)) { cc = cod; cap = res; } else avisos.push(`Fila ${cab + i + 2}: «${res || cod}» no se carga (sin código, unidad ni medición).`); return; }
    const medicion = numero(f[col.medicion]), precio = numero(f[col.precio]);
    if (!cod || !res || !Number.isFinite(medicion) || !Number.isFinite(precio)) { avisos.push(`Fila ${cab + i + 2}: «${cod || res}» no se carga (falta código, resumen, medición o precio).`); return; }
    partidas.push({ capitulo_codigo: cc, capitulo: cap, codigo: cod, resumen: res, unidad: ud, medicion, precio });
  });
  if (!partidas.length) throw new Error('El archivo no tiene ninguna partida completa.');
  return { partidas, avisos };
}

// base: lo que devuelve parseBC3.
export function deBC3(base) {
  const conc = new Map(base.conceptos.map((c) => [c.codigo, c])), caps = new Map(base.capitulos.map((c) => [c.codigo, c]));
  const partidas = base.mediciones.map((m) => {
    const c = conc.get(m.codigo);
    return { capitulo_codigo: m.capitulo_codigo.replace(/#+$/, ''), capitulo: caps.get(m.capitulo_codigo).nombre, codigo: m.codigo, resumen: c.resumen || m.codigo, unidad: c.unidad, medicion: m.medicion, precio: c.precio };
  });
  if (!partidas.length) throw new Error('El BC3 no tiene partidas dentro de capítulos con medición.');
  return { partidas, avisos: [...base.info.avisos] };
}
// Archivo elegido en pantalla (.xlsx o .bc3).
export const leerArchivo = async (a) => (/\.bc3$/i.test(a.name) ? deBC3(parseBC3(await a.arrayBuffer())) : deExcel(await leerXlsx(a)));
export const totalDe = (partidas) => Math.round(partidas.reduce((t, p) => t + p.medicion * p.precio, 0) * 100) / 100;
