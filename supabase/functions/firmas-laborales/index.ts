// =============================================================================
// BENSOL · Edge Function `firmas-laborales` v3 (etapas 130-131, 147, 177) · MEM-014 fase 0
//
// Firmas de la persona trabajadora y contrafirma de la empresa en documentos laborales.
// «Admin» = admin de la MARCA del empleado (rol admin + usuario_marcas admin de esa marca).
//   geo_estado / geo_firmar      comunicación de geolocalización (sin cambios).
//   geo_url / geo_recordar       (admin de la marca) PDF firmado / recordatorio.
//   doc_subir     (admin) { empleado_id, tipo, titulo, periodo?, pdf_base64, avisar_correo?,
//                   requiere_firma? (no en nóminas y SS), requiere_contrafirma? (contrato, prórroga, finiquito),
//                   nombre_archivo?, periodo_mes? 'AAAA-MM', origen? }
//   doc_subir_sistema  igual que doc_subir, sin sesión: cabecera x-envio-key (admite «Bearer ») = ENVIO_DOCS_KEY (≥ 32);
//                   queda subido por la ficha «Administración» y solo para las marcas de las que es admin.
//   doc_url       { id, cual: original|p1|final|acuse } → URL firmada 120 s con nombre de descarga;
//                   cada entrega queda en doc_acuses (visto / descargado).
//   doc_firmar    { id, firma } (el propio empleado, tras abrirlo; comprueba el hash del original)
//                   → acuse + (si requiere contrafirma) p1 = original con pie en cada página y hoja de
//                   firmas → estado pendiente_empresa y aviso a Administración; si no, acusado.
//   doc_pendientes (admin) → documentos pendiente_empresa de sus marcas.
//   doc_contrafirmar { id, firma } (admin de la marca) → comprueba sha256_p1 (409 si cambió),
//                   PDF final (2 firmas + acuse anexado) → firmado → Drive (carpeta laboral de la marca,
//                   «<nombre_archivo> firmado.pdf»). Si Drive falla, queda firmado y reintenta el cron.
//   doc_anular    { id, motivo } (admin) solo si no está cerrado.
//   drive_reintentar (cron, cabecera x-clave = AVISOS_CLAVE) sube los firmados sin drive_id.
//
// Textos legales: central bensol/03-rrhh-prl/BEN-RRHH-FO-001 y BEN-RRHH-FO-002.
// SECRETOS: RESEND_API_KEY, AVISOS_CLAVE, ENVIO_DOCS_KEY, GOOGLE_CLIENT_ID/SECRET/REFRESH_TOKEN
//           (DRIVE_CARPETA_LABORAL opcional; por defecto la carpeta de Contratos de BENSOL).
// DESPLIEGUE: verify_jwt false (sesión, marca y rol se validan aquí).
// =============================================================================

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.0';
import { PDFDocument, StandardFonts, rgb } from 'https://esm.sh/pdf-lib@1.17.1';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (c: unknown, s = 200) => new Response(JSON.stringify(c), { status: s, headers: { ...CORS, 'Content-Type': 'application/json' } });
const ZONA = 'Europe/Madrid';
const BUCKET = 'laboral';
const APP = 'https://app.bensolic.es/';
const UUID = /^[0-9a-f-]{36}$/i;
const EMPRESA = 'BENSOL INGENIERIA SL';
const CIF = 'B56564701';

// ---------------------------------------------------------------- textos legales
export const GEO_VERSION = 'BEN-RRHH-FO-001 R00';
export const GEO_TITULO = 'Comunicación informativa sobre la geolocalización en el registro de jornada';
export const GEO_TEXTO = [
  `Responsable del tratamiento: ${EMPRESA}, CIF ${CIF}. Contacto: info@bensolic.es.`,
  '1. Qué datos se toman. Únicamente en el instante en que fichas la entrada o la salida en la app de control de obra, la app pide al móvil su posición (coordenadas y precisión). Con ella el servidor calcula la distancia a la obra en la que estás planificado. No hay seguimiento continuo: no se toma la posición antes ni después del fichaje, ni en pausas, ni fuera de la jornada, ni en días de descanso.',
  '2. Para qué. Llevar el registro diario de jornada (art. 34.9 del Estatuto de los Trabajadores) y comprobar que el fichaje se hace en el lugar de trabajo, como medida de control laboral (art. 20.3 ET), dentro de los límites del art. 90 de la Ley Orgánica 3/2018 (LOPDGDD) y del art. 20 bis ET sobre intimidad ante dispositivos de geolocalización.',
  '3. Legitimación. El cumplimiento de una obligación legal (registro de jornada, art. 6.1.c RGPD) y la ejecución del contrato de trabajo, que incluye la facultad de control de la empresa (art. 6.1.b RGPD y art. 20.3 ET). No se basa en tu consentimiento.',
  '4. Si no hay ubicación. Si el GPS está apagado, no das permiso o no hay señal, puedes fichar igualmente: el fichaje queda «pendiente de validar» y Administración lo revisará contigo. Lo mismo si el punto está fuera del radio de la obra. Nunca se te impide fichar.',
  '5. Quién lo ve. Administración de BENSOL. Los proveedores que alojan la app y la base de datos, envían los avisos por correo y sirven los mapas actúan como encargados del tratamiento (art. 28 RGPD). Si alguno tratase datos fuera del Espacio Económico Europeo, será con las garantías del capítulo V del RGPD. No se ceden a terceros salvo obligación legal (por ejemplo, Inspección de Trabajo).',
  '6. Cuánto tiempo. Cuatro años, igual que el registro de jornada (art. 34.9 ET). Después se suprimen.',
  '7. Tus derechos. Acceso, rectificación, supresión, oposición, limitación del tratamiento y portabilidad, escribiendo a info@bensolic.es. Puedes reclamar ante la Agencia Española de Protección de Datos (www.aepd.es).',
  '8. Esta información se facilita también, en su caso, a la representación legal de las personas trabajadoras (art. 90.2 LOPDGDD).',
  'Con mi firma declaro que he recibido y entendido esta información (recibí e informado). No es un consentimiento: no firmarla no impide fichar. Si el texto cambia, se me pedirá firmar la nueva versión.',
].join('\n\n');

export const ACUSE_VERSION = 'BEN-RRHH-FO-002 R00';
const ACUSE_TITULO = 'Acuse de recibo de documento laboral';
const acuseTexto = (nombre: string) => [
  `${nombre} declara haber recibido de ${EMPRESA} (CIF ${CIF}), a través de la app de control de obra, el documento identificado abajo, y haber podido abrirlo y descargarlo.`,
  'Esta firma acredita solo la recepción del documento («recibí»). No supone conformidad con su contenido ni renuncia a ninguna reclamación, y no sustituye la firma del propio documento cuando este deba firmarse (por ejemplo, un contrato).',
  `Protección de datos: responsable ${EMPRESA}. Finalidad: gestión de la relación laboral y acreditación de la entrega de documentación (art. 6.1.b y 6.1.c RGPD). Se conserva mientras dure la relación laboral y después durante los plazos legales de prescripción. Derechos de acceso, rectificación, supresión, oposición, limitación y portabilidad en info@bensolic.es; reclamación ante la AEPD (www.aepd.es).`,
].join('\n\n');

// ---------------------------------------------------------------- utilidades
const hex = (b: ArrayBuffer) => Array.from(new Uint8Array(b)).map((x) => x.toString(16).padStart(2, '0')).join('');
const sha256 = async (d: Uint8Array | string) => hex(await crypto.subtle.digest('SHA-256', typeof d === 'string' ? new TextEncoder().encode(d) : d));
const deB64 = (s: string) => Uint8Array.from(atob(s.replace(/^data:[^,]*,/, '')), (c) => c.charCodeAt(0));
const horaLarga = (d: Date | string) => new Date(d).toLocaleString('es-ES', { timeZone: ZONA, day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit' });
const ipDe = (req: Request) => (req.headers.get('x-forwarded-for') || '').split(',')[0].trim() || req.headers.get('x-real-ip') || '';
const TIPOS: Record<string, string> = {
  contrato: 'Contrato', prorroga: 'Prórroga', nomina: 'Nómina', finiquito: 'Finiquito', despido: 'Carta de despido', sancion: 'Sanción',
  alta_ss: 'Alta en la Seguridad Social', baja_ss: 'Baja en la Seguridad Social', variacion_ss: 'Variación en la Seguridad Social',
  certificado_empresa: 'Certificado de empresa', rgpd: 'Protección de datos', consentimiento_imagen: 'Consentimiento de imagen',
  consentimiento_gps: 'Consentimiento de geolocalización', epi: 'Registro de entrega de EPI', autorizacion_equipo: 'Autorización de uso de equipo',
  formacion_prl: 'Formación PRL', informacion_prl: 'Información PRL', aviso_gps: 'Aviso de geolocalización', otro: 'Documento',
};
// Sin firma por defecto: se entregan y quedan cerrados (estado «entregado»).
const SIN_FIRMA = new Set(['nomina', 'alta_ss', 'baja_ss', 'variacion_ss', 'certificado_empresa']);
const CON_CONTRAFIRMA = new Set(['contrato', 'prorroga', 'finiquito']);

// Texto con salto de línea automático en pdf-lib (Helvetica = WinAnsi: tildes y ñ sí).
function escribir(doc: PDFDocument, estado: { page: any; y: number }, texto: string, fuente: any, tam: number, margen = 50) {
  const ancho = 595 - margen * 2;
  for (const parrafo of texto.split('\n')) {
    const palabras = parrafo.split(/\s+/).filter(Boolean);
    let linea = '';
    const salir = (l: string) => {
      if (estado.y < 60) { estado.page = doc.addPage([595, 842]); estado.y = 790; }
      estado.page.drawText(l, { x: margen, y: estado.y, size: tam, font: fuente, color: rgb(0.1, 0.1, 0.1) });
      estado.y -= tam * 1.4;
    };
    if (!palabras.length) { estado.y -= tam * 0.6; continue; }
    for (const p of palabras) {
      const prueba = linea ? linea + ' ' + p : p;
      if (fuente.widthOfTextAtSize(prueba, tam) > ancho && linea) { salir(linea); linea = p; } else linea = prueba;
    }
    if (linea) salir(linea);
  }
}

async function pdfFirmado(titulo: string, version: string, cuerpo: string, datos: [string, string][], firmaPng: Uint8Array) {
  const doc = await PDFDocument.create();
  doc.setTitle(titulo); doc.setAuthor(EMPRESA); doc.setSubject(version); doc.setProducer('BENSOL · Control de obra');
  const normal = await doc.embedFont(StandardFonts.Helvetica);
  const negrita = await doc.embedFont(StandardFonts.HelveticaBold);
  const st = { page: doc.addPage([595, 842]), y: 790 };
  st.page.drawRectangle({ x: 50, y: 806, width: 495, height: 3, color: rgb(0.98, 0.75, 0.06) });
  escribir(doc, st, `${EMPRESA} · CIF ${CIF}`, negrita, 9);
  st.y -= 6;
  escribir(doc, st, titulo.toUpperCase(), negrita, 13);
  escribir(doc, st, version, normal, 8);
  st.y -= 8;
  escribir(doc, st, cuerpo, normal, 9.5);
  st.y -= 10;
  for (const [k, v] of datos) escribir(doc, st, `${k}: ${v}`, normal, 8.5);
  if (st.y < 200) { st.page = doc.addPage([595, 842]); st.y = 790; }
  st.y -= 10;
  escribir(doc, st, 'Firma:', negrita, 9);
  const img = await doc.embedPng(firmaPng);
  const esc = Math.min(220 / img.width, 110 / img.height);
  st.page.drawImage(img, { x: 50, y: st.y - img.height * esc, width: img.width * esc, height: img.height * esc });
  st.page.drawLine({ start: { x: 50, y: st.y - img.height * esc - 4 }, end: { x: 290, y: st.y - img.height * esc - 4 }, thickness: 0.5, color: rgb(0.1, 0.1, 0.1) });
  return new Uint8Array(await doc.save());
}

async function enviarCorreo(para: string, asunto: string, html: string) {
  const key = Deno.env.get('RESEND_API_KEY') || '';
  if (!key) throw new Error('Falta RESEND_API_KEY');
  const r = await fetch('https://api.resend.com/emails', {
    method: 'POST', headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from: 'BENSOL <noreply@bensolic.es>', to: [para], reply_to: 'info@bensolic.es', subject: asunto, html }),
  });
  if (!r.ok) throw new Error('Resend ' + r.status);
}

const URL_SEG = 120;
const CARPETAS_DRIVE: Record<string, string> = { BENSOL: Deno.env.get('DRIVE_CARPETA_LABORAL') || '1dBP5TVsZtB-j0BuRof568hH5R6wI2DsG' };
const limpiar = (t: string) => t.replace(/[\\/:*?"<>|]/g, '-').replace(/\s+/g, ' ').trim();
const aammdd = (d: Date) => d.toLocaleDateString('es-ES', { timeZone: ZONA, year: '2-digit', month: '2-digit', day: '2-digit' }).split('/').reverse().join('');
const mismoTexto = (a: string, b: string) => {
  const x = new TextEncoder().encode(a), y = new TextEncoder().encode(b);
  let d = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i++) d |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return d === 0;
};
const nombreBase = (d: any, emp: any) => limpiar(d.nombre_archivo || `${aammdd(new Date(d.enviado_en))} ${TIPOS[d.tipo] || 'Documento'} ${emp?.nombre_completo || emp?.nombre || ''}`);

// Pie en cada página + hoja de firmas (o firma añadida a la hoja existente).
async function estampar(base: Uint8Array, alto: number, pie: string, titulo: string, datos: [string, string][], firmaPng: Uint8Array, anexo?: Uint8Array) {
  const doc = await PDFDocument.load(base, { updateMetadata: false });
  const normal = await doc.embedFont(StandardFonts.Helvetica);
  const negrita = await doc.embedFont(StandardFonts.HelveticaBold);
  for (const p of doc.getPages()) {
    const { width } = p.getSize();
    let t = pie; while (t.length > 20 && normal.widthOfTextAtSize(t, 6.5) > width - 40) t = t.slice(0, -2);
    p.drawText(t, { x: 20, y: alto, size: 6.5, font: normal, color: rgb(0.25, 0.25, 0.25) });
  }
  const st = { page: doc.addPage([595, 842]), y: 790 };
  st.page.drawRectangle({ x: 50, y: 806, width: 495, height: 3, color: rgb(0.98, 0.75, 0.06) });
  escribir(doc, st, `${EMPRESA} · CIF ${CIF}`, negrita, 9);
  st.y -= 6;
  escribir(doc, st, titulo.toUpperCase(), negrita, 13);
  st.y -= 8;
  for (const [k, v] of datos) escribir(doc, st, `${k}: ${v}`, normal, 8.5);
  st.y -= 10;
  escribir(doc, st, 'Firma:', negrita, 9);
  const img = await doc.embedPng(firmaPng);
  const esc = Math.min(220 / img.width, 110 / img.height);
  st.page.drawImage(img, { x: 50, y: st.y - img.height * esc, width: img.width * esc, height: img.height * esc });
  st.page.drawLine({ start: { x: 50, y: st.y - img.height * esc - 4 }, end: { x: 290, y: st.y - img.height * esc - 4 }, thickness: 0.5, color: rgb(0.1, 0.1, 0.1) });
  if (anexo) {
    const a = await PDFDocument.load(anexo);
    for (const pg of await doc.copyPages(a, a.getPageIndices())) doc.addPage(pg);
  }
  return new Uint8Array(await doc.save());
}

async function subirADrive(carpeta: string, nombre: string, bytes: Uint8Array) {
  const id = Deno.env.get('GOOGLE_CLIENT_ID') || '', sec = Deno.env.get('GOOGLE_CLIENT_SECRET') || '', ref = Deno.env.get('GOOGLE_REFRESH_TOKEN') || '';
  if (!id || !sec || !ref) throw new Error('Faltan los secretos de Google');
  const t = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: id, client_secret: sec, refresh_token: ref, grant_type: 'refresh_token' }),
  });
  const tk = await t.json().catch(() => ({}));
  if (!t.ok || !tk.access_token) throw new Error('Google no aceptó las credenciales');
  const limite = 'bensol' + crypto.randomUUID().replace(/-/g, '');
  const cab = new TextEncoder().encode(`--${limite}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify({ name: nombre, parents: [carpeta] })}\r\n--${limite}\r\nContent-Type: application/pdf\r\n\r\n`);
  const fin = new TextEncoder().encode(`\r\n--${limite}--`);
  const cuerpo = new Uint8Array(cab.length + bytes.length + fin.length);
  cuerpo.set(cab, 0); cuerpo.set(bytes, cab.length); cuerpo.set(fin, cab.length + bytes.length);
  const r = await fetch('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&supportsAllDrives=true&fields=id,webViewLink', {
    method: 'POST', headers: { Authorization: 'Bearer ' + tk.access_token, 'Content-Type': `multipart/related; boundary=${limite}` }, body: cuerpo,
  });
  const res = await r.json().catch(() => ({}));
  if (!r.ok || !res.id) throw new Error('Drive rechazó la subida: ' + (res.error?.message || r.status));
  return { id: res.id as string, url: (res.webViewLink as string) || `https://drive.google.com/file/d/${res.id}/view` };
}

// Sube a Drive un documento firmado; si falla, suma un intento (lo retoma el cron).
async function aDrive(db: any, d: any, emp: any) {
  const carpeta = CARPETAS_DRIVE[emp?.marca || ''];
  if (!carpeta) return null;
  try {
    const dl = await db.storage.from(BUCKET).download(d.ruta_final);
    if (dl.error) throw new Error(dl.error.message);
    const bytes = new Uint8Array(await dl.data.arrayBuffer());
    if (await sha256(bytes) !== d.sha256_final) throw new Error('El PDF final no coincide con su huella');
    const r = await subirADrive(carpeta, `${nombreBase(d, emp)} firmado.pdf`, bytes);
    await db.from('documentos_laborales').update({ drive_id: r.id, drive_url: r.url, drive_intentos: (d.drive_intentos || 0) + 1 }).eq('id', d.id);
    await db.from('doc_acuses').insert({ documento_id: d.id, empleado_id: d.empleado_id, evento: 'drive', sha256: d.sha256_final, detalle: r.id });
    return r.url;
  } catch (e) {
    console.error('firmas-laborales: drive', d.id, (e as Error).message);
    await db.from('documentos_laborales').update({ drive_intentos: (d.drive_intentos || 0) + 1 }).eq('id', d.id);
    return null;
  }
}

const correoBase = (cuerpo: string, boton: string, enlace: string) => `<div style="font-family:Arial,Helvetica,sans-serif;color:#1a1a1a;max-width:600px;margin:0 auto;background:#fff">
  <div style="padding:22px 26px 16px"><img src="${APP}logo-email.png" alt="BENSOL INGENIERIA SL" style="height:40px"></div>
  <div style="height:4px;background:#FABF10"></div>
  <div style="padding:22px 26px;font-size:14px;line-height:1.5">${cuerpo}
    <p><a href="${enlace}" style="display:inline-block;background:#FABF10;color:#1a1a1a;padding:11px 18px;text-decoration:none;font-weight:bold;border-radius:2px">${boton}</a></p>
    <p style="font-size:11px;color:#5c5c5c;border-top:1px solid #e5e5e5;padding-top:8px">${EMPRESA} · CIF ${CIF}</p>
  </div></div>`;

// ---------------------------------------------------------------- servidor
Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return json({ error: 'Método no permitido.' }, 405);
  const CRON = Deno.env.get('AVISOS_CLAVE') || '';
  if (CRON.length >= 16 && mismoTexto(req.headers.get('x-clave') || '', CRON)) {
    // Llamada del cron: solo reintenta las subidas a Drive pendientes.
    const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });
    const { data: docs } = await db.from('documentos_laborales').select('*').eq('estado', 'firmado').is('drive_id', null).lt('drive_intentos', 20).limit(10);
    let subidos = 0;
    for (const d of docs || []) {
      const { data: emp } = await db.from('empleados').select('id, nombre, nombre_completo, marca').eq('id', d.empleado_id).maybeSingle();
      if (await aDrive(db, d, emp)) subidos++;
    }
    return json({ ok: true, pendientes: (docs || []).length, subidos });
  }
  const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });
  const ENVIO = Deno.env.get('ENVIO_DOCS_KEY') ?? Deno.env.get('ENVIO_DOCS_CLAVE') ?? '';
  const porSistema = ENVIO.length >= 32 && mismoTexto((req.headers.get('x-envio-key') || '').replace(/^Bearer\s+/i, ''), ENVIO);
  let user: { id: string } | null = null;
  if (porSistema) {
    // Envío automático sin sesión: actúa como la ficha «Administración» (solo doc_subir_sistema).
    const { data: adm } = await db.from('empleados').select('user_id').eq('nombre', 'Administración').eq('rol', 'admin').not('user_id', 'is', null).limit(2);
    if (adm?.length !== 1) return json({ error: 'No se encuentra la ficha de Administración.' }, 500);
    user = { id: String(adm[0].user_id) };
  } else {
    const autorizacion = req.headers.get('Authorization') || '';
    if (!autorizacion) return json({ error: 'Falta la sesión.' }, 401);
    const comoUsuario = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, { global: { headers: { Authorization: autorizacion } } });
    user = (await comoUsuario.auth.getUser()).data.user;
    if (!user) return json({ error: 'Sesión no válida.' }, 401);
  }
  const { data: yo } = await db.from('empleados').select('id, rol, activo, nombre, nombre_completo').eq('user_id', user.id).maybeSingle();
  if (!yo || yo.activo === false) return json({ error: 'No se encuentra tu ficha de empleado.' }, 403);
  if (yo.rol === 'jefe_obra') return json({ error: 'Sin acceso.' }, 403);   // etapa237: espacio aislado, sin documentos de BENSOL
  // Admin = rol admin + admin de la marca (usuario_marcas). Se comprueba siempre contra la marca del empleado.
  let misMarcas: string[] = [];
  if (yo.rol === 'admin') {
    const { data: um } = await db.from('usuario_marcas').select('marca').eq('user_id', user.id).eq('rol', 'admin');
    misMarcas = (um || []).map((x) => String(x.marca));
  }
  const esAdminDe = (marca: string | null | undefined) => !!marca && misMarcas.includes(marca);
  const empDe = async (id: string) => (await db.from('empleados').select('id, nombre, nombre_completo, email, email_avisos, activo, marca').eq('id', id).maybeSingle()).data;
  const acuse = (d: any, evento: string, extra: Record<string, unknown> = {}) =>
    db.from('doc_acuses').insert({ documento_id: d.id, empleado_id: d.empleado_id, actor_id: yo.id, evento, ip, ua, ...extra });
  const nombreYo = yo.nombre_completo || yo.nombre || '';

  let b: Record<string, unknown> = {};
  try { b = await req.json(); } catch { /* vacío */ }
  const accion = String(b.accion || '');
  if ((accion === 'doc_subir_sistema') !== porSistema) return json({ error: 'Acción no permitida.' }, 403);
  const ip = ipDe(req), ua = (req.headers.get('user-agent') || '').slice(0, 400);

  try {
    // ---------------- comunicación de geolocalización
    if (accion === 'geo_estado') {
      const { data } = await db.from('geo_avisos_firmas').select('id').eq('empleado_id', yo.id).eq('version', GEO_VERSION).limit(1);
      return json({ version: GEO_VERSION, titulo: GEO_TITULO, texto: GEO_TEXTO, firmado: !!(data && data.length) });
    }
    if (accion === 'geo_firmar') {
      const firma = deB64(String(b.firma || ''));
      if (firma.length < 200) return json({ error: 'Falta la firma.' }, 400);
      const ahora = new Date();
      const textoHash = await sha256(GEO_TEXTO);
      const pdf = await pdfFirmado(GEO_TITULO, GEO_VERSION, GEO_TEXTO, [
        ['Persona trabajadora', nombreYo],
        ['Fecha y hora', horaLarga(ahora) + ' (hora de Madrid)'],
        ['Versión del texto', GEO_VERSION + ' · SHA-256 ' + textoHash],
        ['IP', ip || 'desconocida'],
        ['Dispositivo', ua || 'desconocido'],
      ], firma);
      const ruta = `${yo.id}/geo/${GEO_VERSION.replace(/[^A-Za-z0-9-]+/g, '_')}_${ahora.getTime()}.pdf`;
      const up = await db.storage.from(BUCKET).upload(ruta, pdf, { contentType: 'application/pdf', upsert: false });
      if (up.error) throw new Error(up.error.message);
      const { error } = await db.from('geo_avisos_firmas').insert({
        empleado_id: yo.id, version: GEO_VERSION, texto_sha256: textoHash, pdf_ruta: ruta,
        pdf_sha256: await sha256(pdf), firmado_en: ahora.toISOString(), ip, user_agent: ua, creado_por: user.id,
      });
      if (error) throw new Error(error.message);
      return json({ ok: true });
    }
    if (accion === 'geo_url') {
      const { data: g } = await db.from('geo_avisos_firmas').select('pdf_ruta, empleado_id').eq('id', String(b.id || '')).maybeSingle();
      if (!g || !esAdminDe((await empDe(g.empleado_id))?.marca)) return json({ error: 'No encontrado.' }, 404);
      const { data, error } = await db.storage.from(BUCKET).createSignedUrl(g.pdf_ruta, URL_SEG);
      if (error) throw new Error(error.message);
      return json({ url: data.signedUrl });
    }

    if (accion === 'geo_recordar') {
      if (!misMarcas.length) return json({ error: 'Solo Administración.' }, 403);
      const { data: gente } = await db.from('empleados').select('id, nombre, email, email_avisos, rol, activo, fecha_baja').in('rol', ['operario', 'jefe']).in('marca', misMarcas).neq('activo', false);
      const { data: firm } = await db.from('geo_avisos_firmas').select('empleado_id').eq('version', GEO_VERSION);
      const hechos = new Set((firm || []).map((x) => x.empleado_id));
      const faltan = (gente || []).filter((e) => !hechos.has(e.id) && !e.fecha_baja);
      if (b.enviar !== true) return json({ version: GEO_VERSION, faltan: faltan.map((e) => ({ id: e.id, nombre: e.nombre, correo: !!(e.email_avisos || e.email) })) });
      let enviados = 0; const sinCorreo: string[] = [], errores: string[] = [];
      for (const e of faltan) {
        const para = String(e.email_avisos || e.email || '').trim();
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(para)) { sinCorreo.push(e.nombre); continue; }
        try {
          await enviarCorreo(para, '[BENSOL] Firma la comunicación de geolocalización',
            `<div style="font-family:Arial,Helvetica,sans-serif;color:#1a1a1a;max-width:600px;margin:0 auto;background:#fff">
              <div style="padding:22px 26px 16px"><img src="${APP}logo-email.png" alt="BENSOL INGENIERIA SL" style="height:40px"></div>
              <div style="height:4px;background:#FABF10"></div>
              <div style="padding:22px 26px;font-size:14px;line-height:1.5">
                <p>Tienes pendiente leer y firmar en la app la comunicación sobre la geolocalización al fichar.</p>
                <p>Ábrela en la app: aparece al fichar o en <b>Mis documentos</b>.</p>
                <p><a href="${APP}" style="display:inline-block;background:#FABF10;color:#1a1a1a;padding:11px 18px;text-decoration:none;font-weight:bold;border-radius:2px">Abrir la app</a></p>
                <p style="font-size:11px;color:#5c5c5c;border-top:1px solid #e5e5e5;padding-top:8px">${EMPRESA} · CIF ${CIF}</p>
              </div></div>`);
          enviados++;
        } catch (er) { console.error('firmas-laborales: geo_recordar', (er as Error).message); errores.push(e.nombre); }
      }
      return json({ ok: true, enviados, sin_correo: sinCorreo, errores });
    }

    // ---------------- documentos laborales
    if (accion === 'doc_subir' || accion === 'doc_subir_sistema') {
      const empId = String(b.empleado_id || ''), tipo = String(b.tipo || '');
      const titulo = String(b.titulo || '').trim().slice(0, 140), periodo = String(b.periodo || '').trim().slice(0, 20) || null;
      if (!UUID.test(empId) || !TIPOS[tipo] || !titulo) return json({ error: 'Faltan datos del documento.' }, 400);
      const emp = await empDe(empId);
      if (!emp) return json({ error: 'Empleado no encontrado.' }, 404);
      if (!esAdminDe(emp.marca)) return json({ error: 'Solo Administración de su empresa envía documentos laborales.' }, 403);
      const pdf = deB64(String(b.pdf_base64 || ''));
      if (pdf.length < 100 || new TextDecoder().decode(pdf.subarray(0, 5)) !== '%PDF-') return json({ error: 'El archivo tiene que ser un PDF.' }, 400);
      if (pdf.length > 15 * 1024 * 1024) return json({ error: 'El PDF pasa de 15 MB.' }, 400);
      try { await PDFDocument.load(pdf, { updateMetadata: false }); } catch { return json({ error: 'El PDF está protegido o dañado: no se podrá firmar.' }, 400); }
      const firmaTrab = typeof b.requiere_firma === 'boolean' ? b.requiere_firma : !SIN_FIRMA.has(tipo);
      const requiere = firmaTrab && (typeof b.requiere_contrafirma === 'boolean' ? b.requiere_contrafirma : CON_CONTRAFIRMA.has(tipo));
      const mes = /^\d{4}-\d{2}$/.test(String(b.periodo_mes || '')) ? `${b.periodo_mes}-01` : null;
      const origen = ['manual', 'gestoria', 'alta', 'sistema'].includes(String(b.origen)) ? String(b.origen) : 'manual';
      const nombreArchivo = limpiar(String(b.nombre_archivo || '').replace(/\.pdf$/i, '')).slice(0, 120) || null;
      const id = crypto.randomUUID();
      const ruta = `${empId}/docs/${id}.pdf`;
      const up = await db.storage.from(BUCKET).upload(ruta, pdf, { contentType: 'application/pdf', upsert: false });
      if (up.error) throw new Error(up.error.message);
      const hash = await sha256(pdf);
      const { error } = await db.from('documentos_laborales').insert({
        id, empleado_id: empId, tipo, titulo, periodo, ruta, bytes: pdf.length, sha256: hash, subido_por: yo.id,
        requiere_contrafirma: requiere, nombre_archivo: nombreArchivo, requiere_firma: firmaTrab, periodo_mes: mes, origen,
      });
      if (error) { await db.storage.from(BUCKET).remove([ruta]); throw new Error(error.message); }
      await acuse({ id, empleado_id: empId }, 'enviado', { sha256: hash });
      let correo = 'no';
      const para = String(emp.email_avisos || emp.email || '').trim();
      if (b.avisar_correo && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(para)) {
        try {
          await enviarCorreo(para, firmaTrab ? '[BENSOL] Tienes un documento pendiente de firmar' : '[BENSOL] Tienes un documento nuevo', correoBase(
            `<p>Administración te ha enviado un documento (${TIPOS[tipo].toLowerCase()}) en la app de control de obra.</p>
             <p>Ábrelo en <b>Mis documentos</b>${!firmaTrab ? '' : requiere ? ' y fírmalo. Después lo firmará la empresa y tendrás la copia firmada por las dos partes' : ' y firma el acuse de recibo'}.</p>
             <p style="font-size:12px;color:#5c5c5c">Por seguridad, el documento no va adjunto a este correo.</p>`, 'Abrir la app', `${APP}#mis-documentos`));
          await db.from('documentos_laborales').update({ aviso_correo_en: new Date().toISOString() }).eq('id', id);
          correo = 'si';
        } catch (e) { console.error('firmas-laborales: correo', (e as Error).message); correo = 'error'; }
      }
      return json({ ok: true, id, correo, requiere_firma: firmaTrab, requiere_contrafirma: requiere });
    }

    if (accion === 'doc_pendientes') {
      if (!misMarcas.length) return json({ error: 'Solo Administración.' }, 403);
      const { data, error } = await db.from('documentos_laborales')
        .select('id, tipo, titulo, periodo, firmado_en, enviado_en, empleado_id, empleados!documentos_laborales_empleado_id_fkey(nombre, nombre_completo, marca)')
        .eq('estado', 'pendiente_empresa').order('firmado_en');
      if (error) throw new Error(error.message);
      const docs = (data || []).filter((d: any) => esAdminDe(d.empleados?.marca)).map((d: any) => ({
        id: d.id, tipo: d.tipo, titulo: d.titulo, periodo: d.periodo, firmado_en: d.firmado_en, enviado_en: d.enviado_en,
        empleado_nombre: d.empleados?.nombre_completo || d.empleados?.nombre || '',
      }));
      return json({ docs });
    }

    if (['doc_url', 'doc_firmar', 'doc_contrafirmar', 'doc_anular'].includes(accion)) {
      const id = String(b.id || '');
      if (!UUID.test(id)) return json({ error: 'id no válido.' }, 400);
      const { data: d } = await db.from('documentos_laborales').select('*').eq('id', id).maybeSingle();
      const emp = d ? await empDe(d.empleado_id) : null;
      const propio = !!d && d.empleado_id === yo.id;
      const admin = !!d && esAdminDe(emp?.marca);
      if (!d || (!propio && !admin)) return json({ error: 'Documento no encontrado.' }, 404);
      const base = nombreBase(d, emp);

      if (accion === 'doc_url') {
        const cual = ['p1', 'final', 'acuse'].includes(String(b.cual)) ? String(b.cual) : 'original';
        const ruta = cual === 'p1' ? d.ruta_p1 : cual === 'final' ? d.ruta_final : cual === 'acuse' ? d.acuse_ruta : d.ruta;
        if (!ruta) return json({ error: 'Ese archivo todavía no existe.' }, 404);
        const nombre = `${base}${cual === 'p1' ? ' firmado trabajador' : cual === 'final' ? ' firmado' : cual === 'acuse' ? ' acuse' : ''}.pdf`;
        const { data, error } = await db.storage.from(BUCKET).createSignedUrl(ruta, URL_SEG, { download: nombre });
        if (error) throw new Error(error.message);
        let visto = d.visto_en;
        if (propio && !visto && cual === 'original') {
          visto = new Date().toISOString();
          await db.from('documentos_laborales').update({ visto_en: visto }).eq('id', id).is('visto_en', null);
          await acuse(d, 'visto', { sha256: d.sha256 });
        }
        await acuse(d, 'descargado', { detalle: cual });
        return json({ url: data.signedUrl, visto_en: visto, caduca_en_s: URL_SEG });
      }

      if (accion === 'doc_anular') {
        if (!admin) return json({ error: 'Solo Administración de su empresa.' }, 403);
        const motivo = String(b.motivo || '').trim().slice(0, 300);
        if (!motivo) return json({ error: 'Indica el motivo.' }, 400);
        if (!['pendiente_trabajador', 'pendiente_empresa'].includes(d.estado)) return json({ error: 'Un documento cerrado no se anula.' }, 409);
        const { error } = await db.from('documentos_laborales').update({ estado: 'anulado', anulado_en: new Date().toISOString(), anulado_motivo: motivo }).eq('id', id).eq('estado', d.estado);
        if (error) throw new Error(error.message);
        await acuse(d, 'anulado', { detalle: motivo });
        return json({ ok: true });
      }

      const firma = deB64(String(b.firma || ''));
      if (firma.length < 200) return json({ error: 'Falta la firma.' }, 400);
      const ahora = new Date();

      if (accion === 'doc_firmar') {
        if (!propio) return json({ error: 'Solo la persona destinataria firma el documento.' }, 403);
        if (d.estado !== 'pendiente_trabajador') return json({ error: 'Este documento ya no está pendiente de tu firma.' }, 409);
        if (!d.visto_en) return json({ error: 'Abre el documento antes de firmarlo.' }, 409);
        const dl = await db.storage.from(BUCKET).download(d.ruta);
        if (dl.error) throw new Error(dl.error.message);
        const original = new Uint8Array(await dl.data.arrayBuffer());
        if (await sha256(original) !== d.sha256) return json({ error: 'El documento no coincide con el enviado. Avisa a Administración.' }, 409);
        const cuando = horaLarga(ahora) + ' (hora de Madrid)';
        const pdfAcuse = await pdfFirmado(ACUSE_TITULO, ACUSE_VERSION, acuseTexto(nombreYo), [
          ['Documento', `${TIPOS[d.tipo]} · ${d.titulo}${d.periodo ? ' · ' + d.periodo : ''}`],
          ['Huella SHA-256 del documento', d.sha256],
          ['Puesto a disposición', horaLarga(d.enviado_en)],
          ['Abierto por primera vez', horaLarga(d.visto_en)],
          ['Firmado', cuando],
          ['IP', ip || 'desconocida'],
          ['Dispositivo', ua || 'desconocido'],
        ], firma);
        const rutaAcuse = `${yo.id}/docs/${id}-acuse.pdf`;
        let up = await db.storage.from(BUCKET).upload(rutaAcuse, pdfAcuse, { contentType: 'application/pdf', upsert: false });
        if (up.error) throw new Error(up.error.message);
        const cambios: Record<string, unknown> = { firmado_en: ahora.toISOString(), acuse_ruta: rutaAcuse, acuse_sha256: await sha256(pdfAcuse), firma_ip: ip, firma_ua: ua };
        if (d.requiere_contrafirma) {
          const p1 = await estampar(original, 8,
            `Firmado por ${nombreYo} el ${cuando} · Huella del original SHA-256 ${d.sha256}`,
            'Hoja de firmas · firma de la persona trabajadora', [
              ['Documento', `${TIPOS[d.tipo]} · ${d.titulo}${d.periodo ? ' · ' + d.periodo : ''}`],
              ['Huella SHA-256 del original', d.sha256],
              ['Persona trabajadora', nombreYo],
              ['Firmado', cuando],
              ['IP', ip || 'desconocida'],
              ['Dispositivo', ua || 'desconocido'],
              ['Siguiente paso', `Contrafirma de ${EMPRESA}`],
            ], firma);
          const rutaP1 = `${yo.id}/docs/${id}-p1.pdf`;
          up = await db.storage.from(BUCKET).upload(rutaP1, p1, { contentType: 'application/pdf', upsert: false });
          if (up.error) throw new Error(up.error.message);
          Object.assign(cambios, { ruta_p1: rutaP1, sha256_p1: await sha256(p1), estado: 'pendiente_empresa' });
        } else cambios.estado = 'acusado';
        const { error } = await db.from('documentos_laborales').update(cambios).eq('id', id).eq('estado', 'pendiente_trabajador');
        if (error) throw new Error(error.message);
        await acuse(d, 'firmado_trabajador', { sha256: (cambios.sha256_p1 as string) || (cambios.acuse_sha256 as string) });
        if (d.requiere_contrafirma) {
          // Aviso a los admin de la marca (sin datos del documento)
          const { data: adm } = await db.from('usuario_marcas').select('user_id').eq('marca', emp?.marca || '').eq('rol', 'admin');
          const ids = (adm || []).map((x) => x.user_id);
          const { data: dest } = ids.length ? await db.from('empleados').select('email, email_avisos').in('user_id', ids).eq('rol', 'admin').neq('activo', false) : { data: [] };
          for (const x of dest || []) {
            const para = String(x.email_avisos || x.email || '').trim();
            if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(para)) continue;
            try {
              await enviarCorreo(para, '[BENSOL] Documento laboral pendiente de tu firma', correoBase(
                `<p>Un documento laboral (${TIPOS[d.tipo].toLowerCase()}) ya está firmado por la persona trabajadora y espera la firma de la empresa.</p>
                 <p>Fírmalo en <b>Administración › Personal › Pendientes de mi firma</b>.</p>`, 'Abrir el panel', `${APP}admin/#/personal`));
            } catch (e) { console.error('firmas-laborales: aviso admin', (e as Error).message); }
          }
        }
        return json({ ok: true, estado: cambios.estado, firmado_en: ahora.toISOString() });
      }

      // doc_contrafirmar
      if (!admin) return json({ error: 'Solo un admin de la empresa del trabajador contrafirma.' }, 403);
      if (d.estado !== 'pendiente_empresa') return json({ error: 'Este documento no está pendiente de la firma de la empresa.' }, 409);
      const dl1 = await db.storage.from(BUCKET).download(d.ruta_p1);
      if (dl1.error) throw new Error(dl1.error.message);
      const p1 = new Uint8Array(await dl1.data.arrayBuffer());
      if (await sha256(p1) !== d.sha256_p1) return json({ error: 'El documento firmado por el trabajador ha cambiado: no se puede contrafirmar.' }, 409);
      const dla = await db.storage.from(BUCKET).download(d.acuse_ruta);
      if (dla.error) throw new Error(dla.error.message);
      const cuando = horaLarga(ahora) + ' (hora de Madrid)';
      const final = await estampar(p1, 16,
        `Contrafirmado por ${EMPRESA} (${nombreYo}) el ${cuando} · Huella SHA-256 con firma del trabajador ${d.sha256_p1}`,
        'Hoja de firmas · firma de la empresa', [
          ['Documento', `${TIPOS[d.tipo]} · ${d.titulo}${d.periodo ? ' · ' + d.periodo : ''}`],
          ['Huella SHA-256 del original', d.sha256],
          ['Huella SHA-256 con la firma del trabajador', d.sha256_p1],
          ['Firmado por la persona trabajadora', horaLarga(d.firmado_en)],
          ['Empresa', `${EMPRESA} · CIF ${CIF}`],
          ['Firma en nombre de la empresa', nombreYo],
          ['Firmado', cuando],
          ['IP', ip || 'desconocida'],
          ['Dispositivo', ua || 'desconocido'],
          ['Anexo', 'Acuse de recibo de la persona trabajadora (página siguiente)'],
        ], firma, new Uint8Array(await dla.data.arrayBuffer()));
      const rutaFinal = `${d.empleado_id}/docs/${id}-final.pdf`;
      const up = await db.storage.from(BUCKET).upload(rutaFinal, final, { contentType: 'application/pdf', upsert: false });
      if (up.error) throw new Error(up.error.message);
      const hashFinal = await sha256(final);
      const { data: hecho, error } = await db.from('documentos_laborales').update({
        estado: 'firmado', contrafirmado_en: ahora.toISOString(), contrafirmado_por: yo.id, contrafirmado_ip: ip, contrafirmado_ua: ua,
        ruta_final: rutaFinal, sha256_final: hashFinal,
      }).eq('id', id).eq('estado', 'pendiente_empresa').select('*').maybeSingle();
      if (error || !hecho) { await db.storage.from(BUCKET).remove([rutaFinal]); throw new Error(error?.message || 'Otro admin lo firmó a la vez.'); }
      await acuse(d, 'contrafirmado', { sha256: hashFinal });
      const driveUrl = await aDrive(db, hecho, emp);
      return json({ ok: true, estado: 'firmado', drive_url: driveUrl, sha256_final: hashFinal });
    }

    return json({ error: 'Acción desconocida.' }, 400);
  } catch (e) {
    console.error('firmas-laborales', accion, (e as Error).message);
    return json({ error: (e as Error).message || 'error' }, 500);
  }
});
