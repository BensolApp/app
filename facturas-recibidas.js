// BENSOL · Facturas recibidas («Subir factura»)
//
// Módulo sin dependencias de la app (solo paginar.js) para poder reutilizarlo en MaresApp:
//   armarPdf(archivos, PDFLib)  fotos y/o PDF → un solo PDF (una foto = una página)
//   extraer / confirmar / descartar / imputar / listar  hablan con la Edge Function
//   `factura-recibida` y con la tabla `facturas_recibidas`.
// La marca (BENSOL / MARES) la pasa quien llama.

import { leerTodo } from './paginar.js';

const A4 = [595.28, 841.89];     // puntos
const MARGEN = 18;
const LADO_MAX = 2000;           // px: legible y por debajo de ~400 KB por página

// Foto → JPEG enderezado (la orientación EXIF se aplica al decodificar),
// reducido y con un ajuste suave de niveles para que el papel quede blanco.
async function fotoAJpeg(file) {
  let bmp;
  try { bmp = await createImageBitmap(file, { imageOrientation: 'from-image' }); }
  catch (_) { bmp = await createImageBitmap(file); }
  const k = Math.min(1, LADO_MAX / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas');
  c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
  const g = c.getContext('2d');
  g.drawImage(bmp, 0, 0, c.width, c.height);
  if (bmp.close) bmp.close();
  try { nivelar(g, c.width, c.height); } catch (_) { /* sin ajuste */ }
  const blob = await new Promise((ok) => c.toBlob(ok, 'image/jpeg', 0.82));
  return { bytes: new Uint8Array(await blob.arrayBuffer()), w: c.width, h: c.height };
}

// Estira el histograma de luminancia (percentiles 2 % y 98 %): quita el gris
// de las fotos con poca luz sin tocar el color. Si la foto ya va bien, casi no cambia.
function nivelar(g, w, h) {
  const img = g.getImageData(0, 0, w, h), d = img.data, hist = new Uint32Array(256);
  for (let i = 0; i < d.length; i += 16) hist[(d[i] * 77 + d[i + 1] * 150 + d[i + 2] * 29) >> 8]++;
  const total = hist.reduce((a, b) => a + b, 0);
  let acc = 0, lo = 0, hi = 255;
  for (let v = 0; v < 256; v++) { acc += hist[v]; if (acc > total * 0.02) { lo = v; break; } }
  acc = 0;
  for (let v = 255; v >= 0; v--) { acc += hist[v]; if (acc > total * 0.02) { hi = v; break; } }
  if (hi - lo < 40 || (lo < 12 && hi > 243)) return;
  const esc = 255 / (hi - lo);
  for (let i = 0; i < d.length; i += 4) {
    d[i] = (d[i] - lo) * esc; d[i + 1] = (d[i + 1] - lo) * esc; d[i + 2] = (d[i + 2] - lo) * esc;
  }
  g.putImageData(img, 0, 0);
}

/** archivos: File[] (imágenes y/o PDF). PDFLib: window.PDFLib ya cargado. */
export async function armarPdf(archivos, PDFLib) {
  const { PDFDocument } = PDFLib;
  const doc = await PDFDocument.create();
  for (const f of archivos) {
    const esPdf = /pdf$/i.test(f.type) || /\.pdf$/i.test(f.name || '');
    if (esPdf) {
      const otro = await PDFDocument.load(await f.arrayBuffer(), { ignoreEncryption: true });
      const paginas = await doc.copyPages(otro, otro.getPageIndices());
      paginas.forEach((p) => doc.addPage(p));
      continue;
    }
    if (!/^image\//.test(f.type) && !/\.(jpe?g|png|heic|heif|webp)$/i.test(f.name || '')) throw new Error(`«${f.name}» no es una foto ni un PDF`);
    const j = await fotoAJpeg(f);
    const img = await doc.embedJpg(j.bytes);
    const apaisada = j.w > j.h;
    const [W, H] = apaisada ? [A4[1], A4[0]] : A4;
    const k = Math.min((W - 2 * MARGEN) / j.w, (H - 2 * MARGEN) / j.h);
    const p = doc.addPage([W, H]);
    p.drawImage(img, { x: (W - j.w * k) / 2, y: (H - j.h * k) / 2, width: j.w * k, height: j.h * k });
  }
  if (!doc.getPageCount()) throw new Error('no hay nada que subir');
  const bytes = await doc.save();
  return { bytes, paginas: doc.getPageCount(), blob: new Blob([bytes], { type: 'application/pdf' }) };
}

function aBase64(bytes) {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

async function llamar(supabase, cuerpo, funcion = 'factura-recibida') {
  const { data, error } = await supabase.functions.invoke(funcion, { body: cuerpo });
  if (error) {
    let msg = error.message || 'error';
    const nombre = error.name || '';
    if (nombre === 'FunctionsFetchError' || nombre === 'FunctionsRelayError' || /failed to (send|fetch)/i.test(msg)) {
      msg = `la función ${funcion} no está subida todavía`;
    } else {
      try {
        const ctx = error.context;
        if (ctx && typeof ctx.clone === 'function') { const c = await ctx.clone().json(); if (c && c.error) msg = c.error; }
      } catch (_) { /* no era JSON */ }
    }
    throw new Error(msg);
  }
  if (data && data.error) throw new Error(data.error);
  return data;
}

/** Sube el PDF, lo lee la IA y queda «pendiente de revisión». Devuelve { factura, duplicada }. */
export async function extraer(supabase, { marca = 'BENSOL', obraId = null, pdf }) {
  if (pdf.bytes.length > 10 * 1048576) throw new Error('el PDF pasa de 10 MB: haz menos fotos o más pequeñas');
  const r = await llamar(supabase, { accion: 'extraer', marca, obra_id: obraId, pdf_base64: aBase64(pdf.bytes), paginas: pdf.paginas });
  return { factura: r.factura, duplicada: r.duplicada || null };
}

/** Guarda lo revisado, pasa a «revisada» y copia a Drive. Devuelve { factura, avisos, duplicada }.
 *  Si parece repetida y no se pasa `ignorarDuplicada`, no guarda: { ok: false, duplicada }. */
export async function confirmar(supabase, id, campos, ignorarDuplicada = false) {
  const r = await llamar(supabase, { accion: 'confirmar', id, campos, ignorar_duplicada: !!ignorarDuplicada });
  return { ok: r.ok !== false, factura: r.factura, avisos: r.avisos || [], duplicada: r.duplicada || null };
}

/** Borra una subida pendiente de revisar (fila y PDF). */
export async function descartar(supabase, id) {
  await llamar(supabase, { accion: 'descartar', id });
}

/** Imputación obligatoria (D5, etapa151): se guarda antes de «confirmar»; el servidor la exige al pasar a
 *  revisada. obraId = 'general' → «Estructura / general» con motivo. La obra va en la misma escritura (el
 *  servidor comprueba obra y categoría juntas); si cambia, se quita la copia de la obra anterior para que
 *  «confirmar» la suba a la nueva. El pago no se marca aquí: sale de la conciliación (v_factura_pago). */
export async function imputar(supabase, factura, { obraId, motivo, categoria }) {
  const general = obraId === 'general';
  const obra = general ? null : obraId || null;
  const { error } = await supabase.from('facturas_recibidas')
    .update({ imputacion: general ? 'general' : 'obra', motivo_general: general ? String(motivo || '').trim() : null, categoria: categoria || null, obra_id: obra,
      ...(obra !== (factura.obra_id || null) ? { drive_obra_id: null, drive_obra_url: null } : {}) })
    .eq('id', factura.id);
  if (error) throw new Error(error.message);
}

/** Facturas visibles para quien llama (RLS: ve_costes() o las suyas). limite: null = todas. */
export async function listar(supabase, { marca = 'BENSOL', estado = null, limite = 50 } = {}) {
  const consulta = () => {
    const q = supabase.from('facturas_recibidas').select('*').eq('marca', marca);
    return (estado ? q.eq('estado', estado) : q).order('creado_en', { ascending: false }).order('id');
  };
  if (limite == null) return leerTodo(consulta);
  const { data, error } = await consulta().limit(limite);
  if (error) throw new Error(error.message);
  return data || [];
}

/** Paquete trimestral para la gestoría (Edge Function `paquete-gestoria`, solo admin y presupuestos).
 *  trimestre 'AAAA-T#'. Devuelve { carpeta_url, excel_url, facturas, pdfs_nuevos, pendientes, avisos, ... }. */
export async function paqueteGestoria(supabase, { marca = 'BENSOL', trimestre }) {
  return llamar(supabase, { marca, trimestre }, 'paquete-gestoria');
}

/** Libro registro de facturas recibidas (formato AEAT) de un trimestre: texto CSV
 *  con «;», decimales con coma y BOM. Sin las filas a cero (base, IVA y total).
 *  TODO: libro de emitidas cuando exista la tabla de facturas emitidas. */
export async function libroIvaRecibidas(supabase, { marca = 'BENSOL', anio, trim }) {
  const mesIni = (trim - 1) * 3 + 1;
  const desde = `${anio}-${String(mesIni).padStart(2, '0')}-01`;
  const hasta = trim === 4 ? `${anio + 1}-01-01` : `${anio}-${String(mesIni + 3).padStart(2, '0')}-01`;
  const filas = await leerTodo(() => supabase.from('facturas_recibidas').select('fecha,numero,cif,proveedor,base,iva,total')
    .eq('marca', marca).gte('fecha', desde).lt('fecha', hasta).order('fecha').order('numero').order('id'));
  return libroIvaRecibidasCsv(filas, anio, trim);
}

export function libroIvaRecibidasCsv(filas, anio, trim) {
  const num = (x) => (Number(x) || 0).toFixed(2).replace('.', ',');
  const fec = (d) => (d ? String(d).slice(0, 10).split('-').reverse().join('/') : '');
  const celda = (v) => { const t = v == null ? '' : String(v); return /[;"\r\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t; };
  const cab = ['Ejercicio', 'Periodo', 'Fecha Expedición', 'Fecha Realización Operación', 'Fecha Registro Contable', 'Tipo de Factura', 'Concepto de Gasto', 'Deducible en Periodo Posterior', 'Serie-Número', 'Número-Final', 'Número Recepción', 'NIF Expedidor', 'Nombre Expedidor', 'Clave de Operación', 'Total Factura', 'Base Imponible', 'Tipo de IVA', 'Cuota IVA Soportado', 'Cuota Deducible', 'Observaciones'];
  const lineas = filas.filter((f) => Number(f.base) || Number(f.iva) || Number(f.total)).map((f) => {
    const base = Number(f.base) || 0, iva = Number(f.iva) || 0;
    return [anio, `${trim}T`, fec(f.fecha), '', fec(f.fecha), base < 0 ? 'R1' : 'F1', 'G01', 'N', f.numero, '', '', f.cif, f.proveedor, '01',
      num(f.total), num(base), base ? Math.round((100 * iva) / base) : 0, num(iva), num(iva), ''].map(celda).join(';');
  });
  return '﻿' + [cab.join(';'), ...lineas].join('\r\n') + '\r\n';
}

/** Solo Administración: una tanda de la importación desde Gmail (Edge Function
 *  `facturas-correo`). Devuelve { importadas, omitidas, errores, quedan, mensajes }. */
export async function importarCorreo(supabase, { marca = 'BENSOL', desde, hasta, modelo = null, max = 25 }) {
  return llamar(supabase, { marca, desde, hasta, max, ...(modelo ? { modelo } : {}) }, 'facturas-correo');
}

export const ESTADOS = { pendiente_revision: 'Pendiente de revisar', revisada: 'Revisada', pagada: 'Pagada' };
