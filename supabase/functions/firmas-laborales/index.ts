// =============================================================================
// BENSOL · Edge Function `firmas-laborales` (etapas 130-131, 147) · desplegada 14-12-2026
//
// Firmas de la persona trabajadora en la app y documentos laborales:
//   geo_estado    → { version, texto, firmado }  ¿tiene firmada la versión vigente
//                   de la comunicación de geolocalización?
//   geo_firmar    { firma }                       PDF con texto + firma + IP/UA,
//                   hash SHA-256, a laboral/<empleado>/geo/ y fila en geo_avisos_firmas.
//   doc_subir     (admin) { empleado_id, tipo, titulo, periodo?, pdf_base64, avisar_correo? }
//                   → laboral/<empleado>/docs/<id>.pdf + hash + fila en documentos_laborales;
//                   correo opcional al empleado (sin adjunto ni datos del documento).
//   doc_url       { id, cual?: 'original'|'acuse' } → URL firmada (5 min). Si la pide el
//                   propio empleado, marca visto_en la primera vez.
//   doc_firmar    { id, firma } (el propio empleado, tras abrirlo) → comprueba el hash del
//                   original, genera el PDF de acuse con la firma y lo guarda.
//   geo_url       (admin) { id } → URL firmada del PDF de la comunicación firmada.
//   geo_recordar  (admin, etapa147) { enviar?: true } → sin «enviar», solo la lista de quienes no han
//                   firmado la versión vigente; con «enviar», un correo a cada uno (sin datos).
//
// Los textos legales son los de central: bensol/03-rrhh-prl/BEN-RRHH-FO-001 y
// BEN-RRHH-FO-002. Si se cambia el texto de geolocalización, subir GEO_VERSION:
// la app volverá a pedir la firma a todos.
//
// SECRETOS: RESEND_API_KEY (solo para el aviso opcional de documento).
// DESPLIEGUE: verify_jwt false (sesión y rol se validan aquí).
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
const TIPOS: Record<string, string> = { contrato: 'Contrato', nomina: 'Nómina', finiquito: 'Finiquito', epi: 'Registro de entrega de EPI', otro: 'Documento' };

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

// ---------------------------------------------------------------- servidor
Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return json({ error: 'Método no permitido.' }, 405);
  const autorizacion = req.headers.get('Authorization') || '';
  if (!autorizacion) return json({ error: 'Falta la sesión.' }, 401);
  const comoUsuario = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, { global: { headers: { Authorization: autorizacion } } });
  const { data: { user } } = await comoUsuario.auth.getUser();
  if (!user) return json({ error: 'Sesión no válida.' }, 401);
  const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });
  const { data: yo } = await db.from('empleados').select('id, rol, activo, nombre, nombre_completo').eq('user_id', user.id).maybeSingle();
  if (!yo || yo.activo === false) return json({ error: 'No se encuentra tu ficha de empleado.' }, 403);
  const esAdmin = yo.rol === 'admin';
  const nombreYo = yo.nombre_completo || yo.nombre || '';

  let b: Record<string, unknown> = {};
  try { b = await req.json(); } catch { /* vacío */ }
  const accion = String(b.accion || '');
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
      if (!esAdmin) return json({ error: 'Solo Administración.' }, 403);
      const { data: g } = await db.from('geo_avisos_firmas').select('pdf_ruta').eq('id', String(b.id || '')).maybeSingle();
      if (!g) return json({ error: 'No encontrado.' }, 404);
      const { data, error } = await db.storage.from(BUCKET).createSignedUrl(g.pdf_ruta, 300);
      if (error) throw new Error(error.message);
      return json({ url: data.signedUrl });
    }

    if (accion === 'geo_recordar') {
      if (!esAdmin) return json({ error: 'Solo Administración.' }, 403);
      const { data: gente } = await db.from('empleados').select('id, nombre, email, email_avisos, rol, activo, fecha_baja').in('rol', ['operario', 'jefe']).neq('activo', false);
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
    if (accion === 'doc_subir') {
      if (!esAdmin) return json({ error: 'Solo Administración envía documentos laborales.' }, 403);
      const empId = String(b.empleado_id || ''), tipo = String(b.tipo || '');
      const titulo = String(b.titulo || '').trim().slice(0, 140), periodo = String(b.periodo || '').trim().slice(0, 20) || null;
      if (!UUID.test(empId) || !TIPOS[tipo] || !titulo) return json({ error: 'Faltan datos del documento.' }, 400);
      const pdf = deB64(String(b.pdf_base64 || ''));
      if (pdf.length < 100 || new TextDecoder().decode(pdf.subarray(0, 5)) !== '%PDF-') return json({ error: 'El archivo tiene que ser un PDF.' }, 400);
      if (pdf.length > 15 * 1024 * 1024) return json({ error: 'El PDF pasa de 15 MB.' }, 400);
      const { data: emp } = await db.from('empleados').select('id, email, email_avisos, activo').eq('id', empId).maybeSingle();
      if (!emp) return json({ error: 'Empleado no encontrado.' }, 404);
      const id = crypto.randomUUID();
      const ruta = `${empId}/docs/${id}.pdf`;
      const up = await db.storage.from(BUCKET).upload(ruta, pdf, { contentType: 'application/pdf', upsert: false });
      if (up.error) throw new Error(up.error.message);
      const { error } = await db.from('documentos_laborales').insert({
        id, empleado_id: empId, tipo, titulo, periodo, ruta, bytes: pdf.length, sha256: await sha256(pdf), subido_por: yo.id,
      });
      if (error) { await db.storage.from(BUCKET).remove([ruta]); throw new Error(error.message); }
      let correo = 'no';
      const para = String(emp.email_avisos || emp.email || '').trim();
      if (b.avisar_correo && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(para)) {
        try {
          await enviarCorreo(para, '[BENSOL] Tienes un documento pendiente de firmar',
            `<div style="font-family:Arial,Helvetica,sans-serif;color:#1a1a1a;max-width:600px;margin:0 auto;background:#fff">
              <div style="padding:22px 26px 16px"><img src="${APP}logo-email.png" alt="BENSOL INGENIERIA SL" style="height:40px"></div>
              <div style="height:4px;background:#FABF10"></div>
              <div style="padding:22px 26px;font-size:14px;line-height:1.5">
                <p>Administración te ha enviado un documento (${TIPOS[tipo].toLowerCase()}) en la app de control de obra.</p>
                <p>Ábrelo en <b>Mis documentos</b> y firma el acuse de recibo.</p>
                <p><a href="${APP}#mis-documentos" style="display:inline-block;background:#FABF10;color:#1a1a1a;padding:11px 18px;text-decoration:none;font-weight:bold;border-radius:2px">Abrir la app</a></p>
                <p style="font-size:12px;color:#5c5c5c">Por seguridad, el documento no va adjunto a este correo.</p>
                <p style="font-size:11px;color:#5c5c5c;border-top:1px solid #e5e5e5;padding-top:8px">${EMPRESA} · CIF ${CIF}</p>
              </div></div>`);
          await db.from('documentos_laborales').update({ aviso_correo_en: new Date().toISOString() }).eq('id', id);
          correo = 'si';
        } catch (e) { console.error('firmas-laborales: correo', (e as Error).message); correo = 'error'; }
      }
      return json({ ok: true, id, correo });
    }

    if (accion === 'doc_url' || accion === 'doc_firmar') {
      const id = String(b.id || '');
      if (!UUID.test(id)) return json({ error: 'id no válido.' }, 400);
      const { data: d } = await db.from('documentos_laborales').select('*').eq('id', id).maybeSingle();
      const propio = d && d.empleado_id === yo.id;
      if (!d || (!propio && !esAdmin)) return json({ error: 'Documento no encontrado.' }, 404);

      if (accion === 'doc_url') {
        const cual = b.cual === 'acuse' ? 'acuse' : 'original';
        const ruta = cual === 'acuse' ? d.acuse_ruta : d.ruta;
        if (!ruta) return json({ error: 'Todavía no hay acuse firmado.' }, 404);
        const { data, error } = await db.storage.from(BUCKET).createSignedUrl(ruta, 300);
        if (error) throw new Error(error.message);
        let visto = d.visto_en;
        if (propio && !visto && cual === 'original') {
          visto = new Date().toISOString();
          await db.from('documentos_laborales').update({ visto_en: visto }).eq('id', id).is('visto_en', null);
        }
        return json({ url: data.signedUrl, visto_en: visto });
      }

      // doc_firmar
      if (!propio) return json({ error: 'Solo la persona destinataria firma el acuse.' }, 403);
      if (d.firmado_en) return json({ error: 'Este documento ya tiene el acuse firmado.' }, 409);
      if (!d.visto_en) return json({ error: 'Abre el documento antes de firmar el acuse.' }, 409);
      const firma = deB64(String(b.firma || ''));
      if (firma.length < 200) return json({ error: 'Falta la firma.' }, 400);
      const dl = await db.storage.from(BUCKET).download(d.ruta);
      if (dl.error) throw new Error(dl.error.message);
      const hashAhora = await sha256(new Uint8Array(await dl.data.arrayBuffer()));
      if (hashAhora !== d.sha256) return json({ error: 'El documento no coincide con el enviado. Avisa a Administración.' }, 409);
      const ahora = new Date();
      const pdf = await pdfFirmado(ACUSE_TITULO, ACUSE_VERSION, acuseTexto(nombreYo), [
        ['Documento', `${TIPOS[d.tipo]} · ${d.titulo}${d.periodo ? ' · ' + d.periodo : ''}`],
        ['Huella SHA-256 del documento', d.sha256],
        ['Puesto a disposición', horaLarga(d.enviado_en)],
        ['Abierto por primera vez', horaLarga(d.visto_en)],
        ['Firmado', horaLarga(ahora) + ' (hora de Madrid)'],
        ['IP', ip || 'desconocida'],
        ['Dispositivo', ua || 'desconocido'],
      ], firma);
      const ruta = `${yo.id}/docs/${id}-acuse.pdf`;
      const up = await db.storage.from(BUCKET).upload(ruta, pdf, { contentType: 'application/pdf', upsert: false });
      if (up.error) throw new Error(up.error.message);
      const { error } = await db.from('documentos_laborales').update({
        firmado_en: ahora.toISOString(), acuse_ruta: ruta, acuse_sha256: await sha256(pdf), firma_ip: ip, firma_ua: ua,
      }).eq('id', id).is('firmado_en', null);
      if (error) throw new Error(error.message);
      return json({ ok: true, firmado_en: ahora.toISOString() });
    }

    return json({ error: 'Acción desconocida.' }, 400);
  } catch (e) {
    console.error('firmas-laborales', accion, (e as Error).message);
    return json({ error: (e as Error).message || 'error' }, 500);
  }
});
