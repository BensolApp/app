// =============================================================================
// BENSOL · Edge Function `paquete-gestoria`
//
// Paquete trimestral de facturas recibidas para la gestoría. Para una marca y
// un trimestre (por defecto, el trimestre natural anterior en Europe/Madrid)
// deja en Drive, dentro de la carpeta «03 Gestoría (paquetes trimestrales)»:
//
//   <DRIVE_CARPETA_GESTORIA>/<AAAA>/<AAAA-T#>/     (año y trimestre naturales;
//                                                   las subcarpetas se crean si faltan)
//     <MARCA> <AAAA-T#> Facturas recibidas.xlsx
//        hoja «Facturas»:   cabecera (marca, trimestre, fecha de generación,
//                           «Incluye solo facturas revisadas/pagadas») y una fila
//                           por factura REVISADA o PAGADA cuya fecha de factura
//                           cae en el trimestre, por fecha y proveedor (fecha,
//                           proveedor, CIF, nº, concepto, base, IVA, total,
//                           estado, obra, enlace Drive), con totales al pie.
//        hoja «Pendientes»: las pendientes de revisión del trimestre (por fecha
//                           de factura o, si no la tienen, por fecha de subida).
//     «AAMMDD Proveedor Nº.pdf» de cada factura revisada/pagada (desde Storage).
//     Las pendientes NO llevan PDF: solo la hoja «Pendientes» y el aviso.
//
// DRIVE_CARPETA_GESTORIA es una carpeta FIJA (no cambia cada año).
//
// IDEMPOTENTE: si la carpeta del trimestre ya existe se reutiliza, el Excel se
// reemplaza (mismo archivo, mismo enlace) y solo se suben los PDF que falten.
// Si se acaba el tiempo, responde `incompleto: true`: volver a llamarla sigue.
// Cada ejecución queda en la tabla `paquetes_gestoria` (etapa122).
//
// QUIÉN:
//   · admin / presupuestos con su sesión (Authorization: Bearer <jwt>).
//     Cuerpo: { marca?: 'BENSOL'|'MARES', trimestre?: 'AAAA-T#' }
//   · pg_cron con la cabecera x-cron-secret = CRON_SECRET. Sin marca, hace
//     todas las marcas que tengan DRIVE_CARPETA_GESTORIA configurada.
//
// SECRETOS (Supabase → Edge Functions → Secrets). Nunca en el código ni en Git:
//   CRON_SECRET                                  clave compartida con el cron (Vault)
//   GOOGLE_CLIENT_ID / _SECRET / _REFRESH_TOKEN  los de parte-drive / factura-recibida
//   DRIVE_CARPETA_GESTORIA                       id de «03 Gestoría (paquetes trimestrales)»
//   (Marès: MARES_DRIVE_CARPETA_GESTORIA y, si tiene otra cuenta, MARES_GOOGLE_*;
//    los GOOGLE_* caen a los de BENSOL si no existen)
//
// DESPLIEGUE: verify_jwt false; la sesión, el rol o la clave del cron se
// validan aquí dentro.
// =============================================================================

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.0';
// Solo se ESCRIBE el Excel (no se lee ningún archivo de fuera).
import * as XLSX from 'npm:xlsx@0.18.5';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (cuerpo: unknown, status = 200) =>
  new Response(JSON.stringify(cuerpo), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });

const MARCAS: Record<string, { prefijo: string; empresa: string }> = {
  BENSOL: { prefijo: '', empresa: 'BENSOL Ingeniería y Construcción' },
  MARES: { prefijo: 'MARES_', empresa: 'Marès Fachadas' },
};
const env = (marca: string, nombre: string, caer = false) => {
  const p = MARCAS[marca]?.prefijo || '';
  return Deno.env.get(p + nombre) || (caer && p ? Deno.env.get(nombre) : '') || '';
};

const ROLES_COSTES = ['admin', 'presupuestos'];        // igual que ve_costes()
const BUCKET = 'facturas-recibidas';
const MIME_XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const TIEMPO_MAX_MS = 110_000;                         // margen antes del límite de la función
const TRIMESTRE = /^(\d{4})-T([1-4])$/;
const UUID = /^[0-9a-f-]{36}$/i;

const limpiar = (s: string) => s.replace(/[\\/:*?"<>|]/g, '-').replace(/\s+/g, ' ').trim();

// Igual que en factura-recibida: MARCA/AAAA/MM/<id>.pdf
const rutaPdfValida = (f: { id: string; marca: string; pdf_ruta: string | null }) => {
  if (!f.pdf_ruta || !MARCAS[f.marca] || !UUID.test(f.id)) return false;
  const marca = f.marca.replace(/[^A-Z0-9_]/g, '');
  return marca === f.marca && new RegExp(`^${marca}/\\d{4}/(0[1-9]|1[0-2])/${f.id.toLowerCase()}\\.pdf$`).test(f.pdf_ruta);
};

// «AAMMDD Proveedor Nº.pdf» (mismo nombre que la copia contable)
function nombreFactura(f: { fecha?: string | null; proveedor?: string | null; numero?: string | null }) {
  const fecha = String(f.fecha || '').replace(/-/g, '').slice(2, 8) || 'sinfecha';
  const prov = limpiar(String(f.proveedor || 'Proveedor')).slice(0, 60);
  const num = limpiar(String(f.numero || 'sin nº')).slice(0, 40);
  return `${fecha} ${prov} ${num}.pdf`;
}

/* --------------------------------------------------------- trimestres ---- */

function hoyMadrid() {
  // AAAA-MM-DD en Europe/Madrid
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Madrid', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
}
function trimestreDe(fecha: string) {
  const [a, m] = fecha.split('-').map(Number);
  return { anio: a, t: Math.floor((m - 1) / 3) + 1 };
}
export function trimestreAnterior(hoy = hoyMadrid()) {
  const { anio, t } = trimestreDe(hoy);
  return t === 1 ? `${anio - 1}-T4` : `${anio}-T${t - 1}`;
}
export function limitesTrimestre(trim: string) {
  const m = TRIMESTRE.exec(trim);
  if (!m) return null;
  const anio = Number(m[1]), t = Number(m[2]);
  const mesIni = (t - 1) * 3 + 1;
  const desde = `${anio}-${String(mesIni).padStart(2, '0')}-01`;
  const finAnio = t === 4 ? anio + 1 : anio, finMes = t === 4 ? 1 : mesIni + 3;
  const hasta = `${finAnio}-${String(finMes).padStart(2, '0')}-01`;          // exclusivo
  return { anio, t, desde, hasta };
}

/* ------------------------------------------------------------- Drive ----- */

async function tokenDeGoogle(id: string, secreto: string, refresh: string) {
  const r = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: id, client_secret: secreto, refresh_token: refresh, grant_type: 'refresh_token' }),
  });
  const res = await r.json().catch(() => ({}));
  if (!r.ok || !res.access_token) throw new Error('Google no aceptó las credenciales: ' + (res.error_description || res.error || r.status));
  return res.access_token as string;
}

const comillas = (s: string) => s.replace(/\\/g, '\\\\').replace(/'/g, "\\'");

// Subcarpeta «nombre» dentro de «raiz»: la guardada si sigue viva, la que ya exista o una nueva.
async function carpetaHija(token: string, raiz: string, nombre: string, guardada: string | null) {
  const cab = { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' };
  if (guardada) {
    const r = await fetch(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(guardada)}?fields=id,trashed,webViewLink&supportsAllDrives=true`, { headers: cab });
    if (r.ok) { const d = await r.json().catch(() => ({})); if (d.id && !d.trashed) return { id: d.id as string, url: d.webViewLink as string }; }
  }
  const q = encodeURIComponent(`'${comillas(raiz)}' in parents and name = '${comillas(nombre)}' and mimeType = 'application/vnd.google-apps.folder' and trashed = false`);
  const busca = await fetch(`https://www.googleapis.com/drive/v3/files?q=${q}&fields=files(id,webViewLink)&pageSize=1&supportsAllDrives=true&includeItemsFromAllDrives=true`, { headers: cab });
  if (!busca.ok) throw new Error(`no se pudo leer la carpeta de la gestoría para crear «${nombre}» (¿id de DRIVE_CARPETA_GESTORIA correcto?)`);
  const d = await busca.json().catch(() => ({}));
  if (d.files?.length) return { id: d.files[0].id as string, url: d.files[0].webViewLink as string };
  const crea = await fetch('https://www.googleapis.com/drive/v3/files?fields=id,webViewLink&supportsAllDrives=true', {
    method: 'POST', headers: cab,
    body: JSON.stringify({ name: nombre, mimeType: 'application/vnd.google-apps.folder', parents: [raiz] }),
  });
  const c = await crea.json().catch(() => ({}));
  if (!crea.ok || !c.id) throw new Error(`no se pudo crear la carpeta «${nombre}»: ` + (c.error?.message || crea.status));
  return { id: c.id as string, url: (c.webViewLink as string) || `https://drive.google.com/drive/folders/${c.id}` };
}

async function archivosDe(token: string, carpeta: string) {
  const lista: { id: string; name: string; webViewLink?: string }[] = [];
  let pagina = '';
  for (let i = 0; i < 20; i++) {
    const q = encodeURIComponent(`'${comillas(carpeta)}' in parents and trashed = false`);
    const r = await fetch(`https://www.googleapis.com/drive/v3/files?q=${q}&fields=nextPageToken,files(id,name,webViewLink)&pageSize=1000&supportsAllDrives=true&includeItemsFromAllDrives=true${pagina ? '&pageToken=' + encodeURIComponent(pagina) : ''}`,
      { headers: { Authorization: 'Bearer ' + token } });
    if (!r.ok) throw new Error('no se pudo listar la carpeta del trimestre');
    const d = await r.json().catch(() => ({}));
    lista.push(...(d.files || []));
    if (!d.nextPageToken) break;
    pagina = d.nextPageToken;
  }
  return lista;
}

async function subirADrive(token: string, carpeta: string, nombre: string, bytes: Uint8Array, mime: string) {
  const limite = '-----bensol' + crypto.randomUUID();
  const cab = new TextEncoder().encode(
    `--${limite}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify({ name: nombre, parents: [carpeta] })}\r\n` +
    `--${limite}\r\nContent-Type: ${mime}\r\n\r\n`);
  const cierre = new TextEncoder().encode(`\r\n--${limite}--`);
  const cuerpo = new Uint8Array(cab.length + bytes.length + cierre.length);
  cuerpo.set(cab, 0); cuerpo.set(bytes, cab.length); cuerpo.set(cierre, cab.length + bytes.length);
  const r = await fetch('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&supportsAllDrives=true&fields=id,name,webViewLink', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': `multipart/related; boundary=${limite}` },
    body: cuerpo,
  });
  const res = await r.json().catch(() => ({}));
  if (!r.ok || !res.id) throw new Error('Drive rechazó la subida: ' + (res.error?.message || r.status));
  return { id: res.id as string, url: (res.webViewLink as string) || `https://drive.google.com/file/d/${res.id}/view` };
}

// Reemplaza el contenido de un archivo que ya existe (mismo id y enlace).
async function reemplazarEnDrive(token: string, id: string, bytes: Uint8Array, mime: string) {
  const r = await fetch(`https://www.googleapis.com/upload/drive/v3/files/${encodeURIComponent(id)}?uploadType=media&supportsAllDrives=true&fields=id,webViewLink`, {
    method: 'PATCH',
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': mime },
    body: bytes,
  });
  const res = await r.json().catch(() => ({}));
  if (!r.ok || !res.id) throw new Error('Drive no dejó reemplazar el Excel: ' + (res.error?.message || r.status));
  return { id: res.id as string, url: (res.webViewLink as string) || `https://drive.google.com/file/d/${res.id}/view` };
}

/* ------------------------------------------------------------- Excel ----- */

type Factura = {
  id: string; marca: string; obra_id: string | null; proveedor: string | null; cif: string | null; numero: string | null;
  fecha: string | null; base: number | null; iva: number | null; total: number | null; concepto: string | null;
  estado: string; pdf_ruta: string | null; drive_url: string | null; creado_en: string;
};

const ESTADOS: Record<string, string> = { pendiente_revision: 'Pendiente de revisar', revisada: 'Revisada', pagada: 'Pagada' };
const FMT_EUR = '#,##0.00 €';
const FMT_FECHA = 'dd/mm/yyyy';
const serial = (iso: string | null) => {
  if (!iso) return null;
  const [a, m, d] = iso.slice(0, 10).split('-').map(Number);
  return (Date.UTC(a, m - 1, d) - Date.UTC(1899, 11, 30)) / 86_400_000;
};
const red = (n: number) => Math.round(n * 100) / 100;

// deno-lint-ignore no-explicit-any
type Celda = any;
const txt = (v: unknown): Celda => ({ t: 's', v: v == null ? '' : String(v) });
const num = (v: number | null, z = FMT_EUR): Celda => (v == null ? { t: 's', v: '' } : { t: 'n', v: Number(v), z });
const fec = (iso: string | null): Celda => { const s = serial(iso); return s == null ? { t: 's', v: '' } : { t: 'n', v: s, z: FMT_FECHA }; };

export function excelDelTrimestre(marca: string, trim: string, facturas: Factura[], pendientes: Factura[], obras: Map<string, string>) {
  const empresa = MARCAS[marca]?.empresa || marca;
  const cab = ['Fecha', 'Proveedor', 'CIF', 'Nº factura', 'Concepto', 'Base', 'IVA', 'Total', 'Estado', 'Obra', 'Enlace Drive'];
  const generado = new Date().toLocaleString('es-ES', { timeZone: 'Europe/Madrid', dateStyle: 'short', timeStyle: 'short' });
  const filas: Celda[][] = [
    [txt(`${empresa} · Facturas recibidas · ${trim}`)],
    [txt(`Marca: ${marca} · Trimestre: ${trim} · Generado: ${generado} · Incluye solo facturas revisadas/pagadas (por fecha de factura)`)],
    [],
    cab.map(txt),
  ];
  // Por fecha y, dentro del día, por proveedor.
  facturas = [...facturas].sort((a, b) => String(a.fecha || '').localeCompare(String(b.fecha || ''))
    || String(a.proveedor || '').localeCompare(String(b.proveedor || ''), 'es', { sensitivity: 'base' }));
  let base = 0, iva = 0, total = 0;
  for (const f of facturas) {
    base += Number(f.base) || 0; iva += Number(f.iva) || 0; total += Number(f.total) || 0;
    const enlace: Celda = f.drive_url ? { t: 's', v: 'Abrir', l: { Target: f.drive_url } } : txt('');
    filas.push([fec(f.fecha), txt(f.proveedor), txt(f.cif), txt(f.numero), txt(f.concepto), num(f.base), num(f.iva), num(f.total),
      txt(ESTADOS[f.estado] || f.estado), txt(f.obra_id ? obras.get(f.obra_id) || '' : ''), enlace]);
  }
  filas.push([]);
  filas.push([txt('TOTAL'), txt(`${facturas.length} factura${facturas.length === 1 ? '' : 's'}`), txt(''), txt(''), txt(''),
    num(red(base)), num(red(iva)), num(red(total))]);
  const hoja = XLSX.utils.aoa_to_sheet(filas);
  hoja['!cols'] = [{ wch: 11 }, { wch: 34 }, { wch: 12 }, { wch: 16 }, { wch: 30 }, { wch: 12 }, { wch: 12 }, { wch: 12 }, { wch: 12 }, { wch: 28 }, { wch: 10 }];
  hoja['!autofilter'] = { ref: `A4:K${Math.max(4, 4 + facturas.length)}` };

  const pfilas: Celda[][] = [
    [txt(`Pendientes de revisar · ${trim}`)],
    [txt(pendientes.length ? 'No van en el paquete hasta que se revisen en la app.' : 'Ninguna.')],
    [],
    ['Fecha factura', 'Subida', 'Proveedor', 'CIF', 'Nº factura', 'Total'].map(txt),
    ...pendientes.map((f) => [fec(f.fecha), fec(f.creado_en), txt(f.proveedor || 'Sin leer'), txt(f.cif), txt(f.numero), num(f.total)]),
  ];
  const hojaP = XLSX.utils.aoa_to_sheet(pfilas);
  hojaP['!cols'] = [{ wch: 12 }, { wch: 11 }, { wch: 34 }, { wch: 12 }, { wch: 16 }, { wch: 12 }];

  const libro = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(libro, hoja, 'Facturas');
  XLSX.utils.book_append_sheet(libro, hojaP, 'Pendientes');
  const salida = XLSX.write(libro, { type: 'array', bookType: 'xlsx', compression: true }) as ArrayBuffer;
  return { bytes: new Uint8Array(salida), base: red(base), iva: red(iva), total: red(total) };
}

/* ------------------------------------------------------- un paquete ------ */

// deno-lint-ignore no-explicit-any
async function hacerPaquete(admin: any, marca: string, trim: string, origen: string, empleadoId: string | null, inicio: number) {
  const lim = limitesTrimestre(trim)!;
  const avisos: string[] = [];

  // Facturas del trimestre (revisadas y pagadas) por fecha de factura.
  const { data: fs, error: e1 } = await admin.from('facturas_recibidas')
    .select('id, marca, obra_id, proveedor, cif, numero, fecha, base, iva, total, concepto, estado, pdf_ruta, drive_url, creado_en')
    .eq('marca', marca).in('estado', ['revisada', 'pagada'])
    .gte('fecha', lim.desde).lt('fecha', lim.hasta)
    .order('fecha').order('proveedor').order('id').limit(5000);
  if (e1) throw new Error('no se pudieron leer las facturas: ' + e1.message);
  const facturas = (fs || []) as Factura[];

  // Pendientes: fecha de factura en el trimestre o, sin fecha, subidas en él.
  const { data: ps, error: e2 } = await admin.from('facturas_recibidas')
    .select('id, marca, obra_id, proveedor, cif, numero, fecha, base, iva, total, concepto, estado, pdf_ruta, drive_url, creado_en')
    .eq('marca', marca).eq('estado', 'pendiente_revision')
    .or(`and(fecha.gte.${lim.desde},fecha.lt.${lim.hasta}),and(fecha.is.null,creado_en.gte.${lim.desde},creado_en.lt.${lim.hasta})`)
    .order('creado_en').limit(1000);
  if (e2) throw new Error('no se pudieron leer las pendientes: ' + e2.message);
  const pendientes = (ps || []) as Factura[];

  const ids = [...new Set(facturas.map((f) => f.obra_id).filter(Boolean))] as string[];
  const obras = new Map<string, string>();
  if (ids.length) {
    const { data: os } = await admin.from('obras').select('id, numero, nombre, cliente').in('id', ids);
    for (const o of os || []) obras.set(o.id, [o.numero, o.nombre || o.cliente].filter(Boolean).join(' · '));
  }

  const xlsx = excelDelTrimestre(marca, trim, facturas, pendientes, obras);

  // --- Drive ---
  const CID = env(marca, 'GOOGLE_CLIENT_ID', true), CSEC = env(marca, 'GOOGLE_CLIENT_SECRET', true), REF = env(marca, 'GOOGLE_REFRESH_TOKEN', true);
  const RAIZ = env(marca, 'DRIVE_CARPETA_GESTORIA');
  if (!CID || !CSEC || !REF || !RAIZ) {
    throw new Error(`Falta configurar Drive para ${marca} (${MARCAS[marca].prefijo}DRIVE_CARPETA_GESTORIA o credenciales de Google).`);
  }
  const token = await tokenDeGoogle(CID, CSEC, REF);

  const { data: previo } = await admin.from('paquetes_gestoria').select('carpeta_id, excel_id').eq('marca', marca).eq('trimestre', trim).maybeSingle();
  // <raíz fija>/<AAAA>/<AAAA-T#>/
  const carpetaAnio = await carpetaHija(token, RAIZ, String(lim.anio), null);
  const carpeta = await carpetaHija(token, carpetaAnio.id, trim, previo?.carpeta_id || null);
  const enCarpeta = await archivosDe(token, carpeta.id);
  const nombres = new Set(enCarpeta.map((x) => x.name));

  // Excel: reemplazar el que haya (por id guardado o por nombre) o crearlo.
  const nombreExcel = `${marca} ${trim} Facturas recibidas.xlsx`;
  const excelPrevio = enCarpeta.find((x) => x.id === previo?.excel_id) || enCarpeta.find((x) => x.name === nombreExcel);
  const excel = excelPrevio
    ? await reemplazarEnDrive(token, excelPrevio.id, xlsx.bytes, MIME_XLSX)
    : await subirADrive(token, carpeta.id, nombreExcel, xlsx.bytes, MIME_XLSX);

  // PDF: un nombre por factura (sin repetir dentro del trimestre) y solo los que falten.
  const usados = new Set<string>();
  let nuevos = 0, yaEstaban = 0, faltan = 0;
  for (const f of facturas) {
    let nombre = nombreFactura(f);
    for (let i = 2; usados.has(nombre); i++) nombre = nombreFactura(f).replace(/\.pdf$/, ` (${i}).pdf`);
    usados.add(nombre);
    if (nombres.has(nombre)) { yaEstaban++; continue; }
    if (Date.now() - inicio > TIEMPO_MAX_MS) { faltan++; continue; }
    if (!rutaPdfValida(f)) { avisos.push(`Sin PDF válido: ${f.proveedor || '?'} nº ${f.numero || '?'}.`); continue; }
    try {
      const { data: archivo, error } = await admin.storage.from(BUCKET).download(f.pdf_ruta);
      if (error || !archivo) throw new Error('no se encuentra en Storage');
      await subirADrive(token, carpeta.id, nombre, new Uint8Array(await archivo.arrayBuffer()), 'application/pdf');
      nombres.add(nombre); nuevos++;
    } catch (e) {
      avisos.push(`PDF de ${f.proveedor || '?'} nº ${f.numero || '?'}: ${(e as Error).message}`);
    }
  }
  if (faltan) avisos.push(`Se acabó el tiempo: faltan ${faltan} PDF. Vuelve a generar el paquete para completarlo.`);
  if (pendientes.length) avisos.unshift(`${pendientes.length} factura${pendientes.length === 1 ? '' : 's'} del trimestre pendiente${pendientes.length === 1 ? '' : 's'} de revisar: no van en el paquete.`);
  if (!facturas.length) avisos.push('No hay facturas revisadas ni pagadas en este trimestre.');

  const registro = {
    marca, trimestre: trim, carpeta_id: carpeta.id, carpeta_url: carpeta.url, excel_id: excel.id, excel_url: excel.url,
    n_facturas: facturas.length, n_pdfs_nuevos: nuevos, n_pendientes: pendientes.length,
    base: xlsx.base, iva: xlsx.iva, total: xlsx.total, avisos, incompleto: faltan > 0,
    origen, generado_por: empleadoId, generado_en: new Date().toISOString(),
  };
  const { error: e3 } = await admin.from('paquetes_gestoria').upsert(registro, { onConflict: 'marca,trimestre' });
  if (e3) avisos.push('No se pudo guardar el registro del paquete: ' + e3.message);

  return {
    marca, trimestre: trim, carpeta_url: carpeta.url, excel_url: excel.url,
    facturas: facturas.length, pdfs_nuevos: nuevos, pdfs_ya: yaEstaban, incompleto: faltan > 0,
    base: xlsx.base, iva: xlsx.iva, total: xlsx.total,
    pendientes: pendientes.map((p) => ({ id: p.id, proveedor: p.proveedor, numero: p.numero, fecha: p.fecha, total: p.total })),
    avisos,
  };
}

/* -------------------------------------------------------------- main ----- */

function igualSeguro(a: string, b: string) {
  const x = new TextEncoder().encode(a), y = new TextEncoder().encode(b);
  if (!x.length || x.length !== y.length) return false;
  let d = 0;
  for (let i = 0; i < x.length; i++) d |= x[i] ^ y[i];
  return d === 0;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return json({ error: 'Método no permitido.' }, 405);
  const inicio = Date.now();

  let b: Record<string, unknown> = {};
  try { b = await req.json(); } catch { b = {}; }
  const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });

  // ¿cron o persona?
  let origen = 'app', empleadoId: string | null = null;
  const claveCron = req.headers.get('x-cron-secret') || '';
  if (claveCron) {
    const CRON = Deno.env.get('CRON_SECRET') || '';
    if (!CRON || !igualSeguro(claveCron, CRON)) return json({ error: 'Clave del cron no válida.' }, 401);
    origen = 'cron';
  } else {
    const autorizacion = req.headers.get('Authorization') || '';
    if (!autorizacion) return json({ error: 'Falta la sesión.' }, 401);
    const comoUsuario = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, {
      global: { headers: { Authorization: autorizacion } },
    });
    const { data: { user } } = await comoUsuario.auth.getUser();
    if (!user) return json({ error: 'Sesión no válida.' }, 401);
    const { data: yo } = await comoUsuario.from('empleados').select('id, rol, activo').eq('user_id', user.id).maybeSingle();
    if (!yo || yo.activo === false) return json({ error: 'No se encuentra tu ficha de empleado.' }, 403);
    if (!ROLES_COSTES.includes(yo.rol)) return json({ error: 'Solo Administración o presupuestos preparan el paquete.' }, 403);
    empleadoId = yo.id;
  }

  // Trimestre: el pedido (no futuro) o el anterior.
  const trim = b.trimestre ? String(b.trimestre) : trimestreAnterior();
  const lim = limitesTrimestre(trim);
  if (!lim) return json({ error: 'Trimestre no válido (AAAA-T#).' }, 400);
  if (lim.desde > hoyMadrid()) return json({ error: 'Ese trimestre aún no ha empezado.' }, 400);

  // Marcas: la pedida; el cron sin marca hace las que tengan carpeta configurada.
  let marcas: string[];
  if (b.marca) {
    const m = String(b.marca).toUpperCase();
    if (!MARCAS[m]) return json({ error: 'Marca desconocida.' }, 400);
    marcas = [m];
  } else if (origen === 'cron') {
    marcas = Object.keys(MARCAS).filter((m) => env(m, 'DRIVE_CARPETA_GESTORIA'));
    if (!marcas.length) return json({ error: 'Ninguna marca tiene DRIVE_CARPETA_GESTORIA configurada.' }, 500);
  } else marcas = ['BENSOL'];

  const paquetes: unknown[] = [];
  const errores: string[] = [];
  for (const m of marcas) {
    try { paquetes.push(await hacerPaquete(admin, m, trim, origen, empleadoId, inicio)); }
    catch (e) { errores.push(`${m}: ${(e as Error).message || 'error'}`); }
  }
  if (!paquetes.length) return json({ error: errores.join(' ') || 'No se pudo generar el paquete.' }, 500);
  // Con una sola marca (la app) se devuelve plano; el cron recibe la lista.
  return json(marcas.length === 1 ? { ok: true, ...(paquetes[0] as object) } : { ok: true, paquetes, errores });
});
