// =============================================================================
// BENSOL · Edge Function `parte-drive`
//
// v9 (21-12-2026, S8): + repaso nocturno con PDF generado en el servidor (ver bloque v9).
//
// v5 (desplegada el 03-12-2026). Cambio respecto a la v4: el campo `sustituir`
// (al corregir un parte, se reemplaza el PDF que ya estaba en Drive en lugar de
// subir otro numerado). Volver a la v4 = quitar `archivoVivo`, `sustituir`, el
// bloque «Corrección» y `drive_id` del select del parte.
//
// Sube a Google Drive el PDF de un parte de trabajo (con firma y fotos) que la
// app acaba de generar. Dentro de la carpeta de partes se crea una carpeta por
// OBRA y ahí va el parte, como "2026-09-16 · P-0007.pdf".
//
// El PDF llega en base64 desde la app, igual que en `enviar-parte`: el parte se
// dibuja en el móvil, no está guardado en Supabase.
//
// SECRETOS (Supabase → Edge Functions → Secrets). Nunca en el código ni en Git:
//   GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, GOOGLE_REFRESH_TOKEN   los mismos
//   que usa `planilla-drive`
//   DRIVE_CARPETA_PARTES   id de la carpeta de Drive donde van los partes
//
// DESPLIEGUE: verify_jwt false (como la v4). La sesión se valida aquí dentro.
//
// QUIÉN PUEDE: jefe y Administración, y el autor del parte.
//
// SI EL MISMO PARTE SE SUBE DOS VECES: se crea otro archivo numerado,
// "2026-09-16 · P-0007 (1).pdf". No se pisa nada; se decide después.
// SALVO con `sustituir: true` (corrección del parte): si el parte ya tiene
// `drive_id` y ese archivo sigue en Drive, se sube el PDF nuevo como nueva
// versión del MISMO archivo (Drive guarda la anterior en su historial). Si no
// existe, se sube como siempre.
//
// USO (POST con JSON):
//   { "parte_id": "uuid", "pdf_base64": "JVBERi0...", "ref": "PT-0916-1A2B", "sustituir": false }
//   `ref` es opcional: si no viene, se calcula igual que en la app.
// =============================================================================

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.0';
import { PDFDocument, StandardFonts, rgb } from 'https://esm.sh/pdf-lib@1.17.1';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (cuerpo: unknown, status = 200) =>
  new Response(JSON.stringify(cuerpo), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });

const limpiar = (s: string) => s.replace(/[\\/:*?"<>|]/g, '-').replace(/\s+/g, ' ').trim();

async function tokenDeGoogle(id: string, secreto: string, refresh: string) {
  const r = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: id, client_secret: secreto, refresh_token: refresh, grant_type: 'refresh_token',
    }),
  });
  const res = await r.json().catch(() => ({}));
  if (!r.ok || !res.access_token) {
    throw new Error('Google no aceptó las credenciales: ' + (res.error_description || res.error || r.status));
  }
  return res.access_token as string;
}

// Carpeta de la obra dentro de la carpeta de partes. Se crea la primera vez y
// su id se guarda en `obras.drive_carpeta_id`, para no buscarla cada vez.
async function carpetaDeObra(token: string, raiz: string, nombre: string, guardada: string | null) {
  const cabeceras = { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' };

  if (guardada) {
    const r = await fetch(
      `https://www.googleapis.com/drive/v3/files/${guardada}?fields=id,trashed&supportsAllDrives=true`,
      { headers: cabeceras });
    if (r.ok) {
      const d = await r.json().catch(() => ({}));
      if (d.id && !d.trashed) return d.id as string;
    }
  }

  const q = encodeURIComponent(
    `'${raiz}' in parents and name = '${nombre.replace(/'/g, "\\'")}' ` +
    `and mimeType = 'application/vnd.google-apps.folder' and trashed = false`);
  const busca = await fetch(
    `https://www.googleapis.com/drive/v3/files?q=${q}&fields=files(id)&pageSize=1&supportsAllDrives=true`,
    { headers: cabeceras });
  if (busca.ok) {
    const d = await busca.json().catch(() => ({}));
    if (d.files?.length) return d.files[0].id as string;
  }

  const crea = await fetch('https://www.googleapis.com/drive/v3/files?fields=id&supportsAllDrives=true', {
    method: 'POST',
    headers: cabeceras,
    body: JSON.stringify({ name: nombre, mimeType: 'application/vnd.google-apps.folder', parents: [raiz] }),
  });
  const d = await crea.json().catch(() => ({}));
  if (!crea.ok || !d.id) throw new Error('no se pudo crear la carpeta de la obra: ' + (d.error?.message || crea.status));
  return d.id as string;
}

// Si ya hay un archivo con ese nombre, el nuevo se numera.
async function nombreLibre(token: string, carpetaId: string, nombre: string) {
  const base = nombre.replace(/\.pdf$/i, '');
  const q = encodeURIComponent(
    `'${carpetaId}' in parents and trashed = false and name contains '${base.replace(/'/g, "\\'")}'`);
  const r = await fetch(
    `https://www.googleapis.com/drive/v3/files?q=${q}&fields=files(name)&pageSize=100&supportsAllDrives=true`,
    { headers: { Authorization: 'Bearer ' + token } });
  if (!r.ok) return nombre;
  const d = await r.json().catch(() => ({}));
  const usados = new Set<string>((d.files || []).map((f: { name: string }) => f.name));
  if (!usados.has(nombre)) return nombre;
  for (let i = 1; i < 100; i++) {
    const intento = `${base} (${i}).pdf`;
    if (!usados.has(intento)) return intento;
  }
  return `${base} (${Date.now()}).pdf`;
}

// ¿Sigue en Drive (y no en la papelera) el archivo de la subida anterior?
async function archivoVivo(token: string, id: string) {
  const r = await fetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(id)}?fields=id,name,trashed&supportsAllDrives=true`,
    { headers: { Authorization: 'Bearer ' + token } });
  if (!r.ok) return null;
  const d = await r.json().catch(() => ({}));
  return d.id && !d.trashed ? { id: d.id as string, name: (d.name as string) || '' } : null;
}

// REGLA FIJA: el parte que sale de aquí (PDF, correo, Drive) NUNCA lleva
// importes ni costes. Los costes viven en obra_costes / empleado_costes y solo
// los ve quien tiene ve_costes() dentro de la app. No añadir precios aquí.
// deno-lint-ignore-file no-explicit-any

// =============================================================================
// v9 (S8 · MEM-021, 21-12-2026): REPASO NOCTURNO. Con la cabecera x-clave
// (Vault avisos_clave = secreto AVISOS_CLAVE) y { "repaso": true, "max": N },
// busca partes sin copia en Drive (drive_id vacío, no anulados, de obras
// BENSOL), genera el PDF EN EL SERVIDOR (pdf-lib: datos, horas, materiales,
// incidencia, firma y fotos; nunca importes) y lo sube como siempre. Cada
// intento queda en public.parte_drive_repaso (etapa212). La llama el cron
// `parte-drive-repaso`. Sin x-clave, todo funciona igual que la v8.
// Volver a la v8 = quitar este bloque y la llamada `if (req.headers.get('x-clave'))`.
// =============================================================================

const NEGRO = rgb(0x1a / 255, 0x1a / 255, 0x1a / 255);
const AMARILLO = rgb(0xfa / 255, 0xbf / 255, 0x10 / 255);
const GRIS = rgb(0xf2 / 255, 0xf2 / 255, 0xf2 / 255);
const GRIS_T = rgb(0x5c / 255, 0x5c / 255, 0x5c / 255);

function igualSeguro(a: string, b: string) {
  const x = new TextEncoder().encode(a), y = new TextEncoder().encode(b);
  if (!x.length || x.length !== y.length) return false;
  let d = 0;
  for (let i = 0; i < x.length; i++) d |= x[i] ^ y[i];
  return d === 0;
}
const fechaLarga = (f: unknown) => { const [y, m, d] = String(f || '').slice(0, 10).split('-'); return d ? `${d}/${m}/${y}` : '—'; };
const fmtH = (h: unknown) => (Math.round(Number(h || 0) * 100) / 100).toLocaleString('es-ES');
const codigoObra = (n: number | null | undefined) => (n == null ? '' : 'OB-' + String(n).padStart(3, '0'));

async function pdfDeParte(admin: any, parte: any, obra: any) {
  const [{ data: horas }, { data: mats }, { data: adj }, { data: autor }] = await Promise.all([
    admin.from('parte_horas').select('empleado_id, horas, empleados(nombre, nombre_completo)').eq('parte_id', parte.id),
    admin.from('parte_materiales').select('nombre, cantidad').eq('parte_id', parte.id).order('creado_en'),
    admin.from('parte_adjuntos').select('ruta, nombre, tipo, es_imagen').eq('parte_id', parte.id).order('creado_en'),
    parte.autor_id ? admin.from('empleados').select('nombre, nombre_completo').eq('id', parte.autor_id).maybeSingle() : Promise.resolve({ data: null }),
  ]);
  const doc = await PDFDocument.create();
  const fN = await doc.embedFont(StandardFonts.Helvetica);
  const fB = await doc.embedFont(StandardFonts.HelveticaBold);
  // Solo caracteres que la fuente sabe pintar (WinAnsi): el resto, «?».
  const seguro = (s, f = fN) => [...String(s ?? '')].map((c) => { try { f.widthOfTextAtSize(c, 10); return c; } catch { return c === '\n' ? c : '?'; } }).join('');
  const W = 595.28, H = 841.89, M = 42;
  let pg = doc.addPage([W, H]); let y = H - M;
  const nueva = () => { pg = doc.addPage([W, H]); y = H - M; };
  const hueco = (h) => { if (y - h < M + 30) nueva(); };
  const lineas = (txt, f, t, ancho) => {
    const out = [];
    for (const par of seguro(txt, f).split('\n')) {
      let l = '';
      for (const w of par.split(/\s+/)) {
        const p = l ? l + ' ' + w : w;
        if (f.widthOfTextAtSize(p, t) > ancho && l) { out.push(l); l = w; } else l = p;
      }
      out.push(l);
    }
    return out;
  };
  const texto = (txt, { f = fN, t = 9.5, x = M, ancho = W - 2 * M, color = NEGRO } = {}) => {
    for (const l of lineas(txt, f, t, ancho)) { hueco(t + 4); pg.drawText(l, { x, y: y - t, size: t, font: f, color }); y -= t + 3.5; }
  };
  const seccion = (titulo) => {
    hueco(30); y -= 10;
    pg.drawText(seguro(titulo.toUpperCase(), fB), { x: M, y: y - 11, size: 10.5, font: fB, color: NEGRO });
    y -= 15; pg.drawLine({ start: { x: M, y }, end: { x: W - M, y }, thickness: 0.6, color: NEGRO }); y -= 6;
  };
  const fila = (k, v) => {
    const ls = lineas(v || '—', fN, 9.5, W - 2 * M - 110);
    hueco(ls.length * 13 + 4);
    pg.drawRectangle({ x: M, y: y - ls.length * 13 - 2, width: 105, height: ls.length * 13 + 2, color: GRIS });
    pg.drawText(seguro(k, fB), { x: M + 4, y: y - 11, size: 9, font: fB, color: NEGRO });
    ls.forEach((l, i) => pg.drawText(l, { x: M + 112, y: y - 11 - i * 13, size: 9.5, font: fN, color: NEGRO }));
    y -= ls.length * 13 + 4;
  };
  const fecha = String(parte.fecha || '').slice(0, 10);
  const ref = `PT-${fecha.slice(5, 7)}${fecha.slice(8, 10)}-${String(parte.id).slice(0, 4).toUpperCase()}`;
  // Cabecera blanca con línea amarilla (marca nov-2026; sin fondos negros).
  pg.drawText('BENSOL', { x: M, y: y - 20, size: 20, font: fB, color: NEGRO });
  pg.drawText(seguro('PARTE DE TRABAJO', fB), { x: W - M - fB.widthOfTextAtSize('PARTE DE TRABAJO', 13), y: y - 14, size: 13, font: fB, color: NEGRO });
  pg.drawText(seguro(ref + ' · ' + fechaLarga(fecha)), { x: W - M - fN.widthOfTextAtSize(seguro(ref + ' · ' + fechaLarga(fecha)), 9), y: y - 27, size: 9, font: fN, color: GRIS_T });
  y -= 36; pg.drawRectangle({ x: M, y: y - 3, width: W - 2 * M, height: 3, color: AMARILLO }); y -= 14;
  const nombreObra = [codigoObra(obra?.numero), obra?.nombre].filter(Boolean).join(' · ') || obra?.cliente || '—';
  fila('Obra', nombreObra);
  fila('Fecha', fechaLarga(fecha));
  fila('Cliente', obra?.cliente || '—');
  fila('Responsable', autor?.nombre_completo || autor?.nombre || '—');
  fila('Dirección', [obra?.direccion, obra?.poblacion].filter(Boolean).join(', ') || '—');
  if (parte.zona_ejecucion) fila('Zona', parte.zona_ejecucion);
  seccion('Trabajos realizados'); texto(parte.descripcion || '—');
  if (parte.observaciones_trabajo) { y -= 4; texto(parte.observaciones_trabajo); }
  seccion('Mano de obra');
  let total = 0;
  for (const h of horas || []) { total += Number(h.horas || 0); fila(h.empleados?.nombre_completo || h.empleados?.nombre || '—', fmtH(h.horas) + ' h'); }
  for (const [k, v] of Object.entries(parte.horas_externas || {})) { total += Number(v || 0); fila('Externo · ' + k, fmtH(v) + ' h'); }
  if (!(horas || []).length && !Object.keys(parte.horas_externas || {}).length) texto('—');
  hueco(20); pg.drawRectangle({ x: M, y: y - 16, width: W - 2 * M, height: 16, color: AMARILLO });
  pg.drawText('TOTAL HORAS', { x: M + 4, y: y - 12, size: 9.5, font: fB, color: NEGRO });
  pg.drawText(fmtH(total) + ' h', { x: W - M - 4 - fB.widthOfTextAtSize(fmtH(total) + ' h', 9.5), y: y - 12, size: 9.5, font: fB, color: NEGRO }); y -= 22;
  if ((mats || []).length) { seccion('Materiales utilizados'); for (const m of mats) fila(m.nombre, m.cantidad || '—'); }
  if (parte.nivel_incidencia && parte.nivel_incidencia !== 'Sin incidencias') { seccion('Incidencia · ' + parte.nivel_incidencia); texto(parte.incidencia || '—'); }
  if (parte.observaciones) { seccion('Observaciones del cliente'); texto(parte.observaciones); }
  seccion('Conforme cliente');
  const firma = String(parte.firma || '');
  const mFirma = firma.match(/^data:image\/(png|jpe?g);base64,(.+)$/i);
  if (mFirma) {
    try {
      const b = Uint8Array.from(atob(mFirma[2]), (c) => c.charCodeAt(0));
      const im = /png/i.test(mFirma[1]) ? await doc.embedPng(b) : await doc.embedJpg(b);
      const s = Math.min(180 / im.width, 60 / im.height, 1); hueco(im.height * s + 20);
      pg.drawImage(im, { x: M, y: y - im.height * s, width: im.width * s, height: im.height * s }); y -= im.height * s + 4;
    } catch { texto('(firma no legible)'); }
    texto(parte.firmante || '');
  } else texto(parte.cliente_ausente ? 'Cliente no presente en la finalización de los trabajos. Parte emitido sin firma del cliente.' : 'Parte emitido sin firma del cliente.', { color: GRIS_T });
  const fotos = (adj || []).filter((a) => a.es_imagen);
  if (fotos.length) {
    seccion('Reportaje fotográfico');
    const ancho = (W - 2 * M - 10) / 2; let col = 0, alto = 0;
    for (const a of fotos) {
      try {
        const { data: blob } = await admin.storage.from('partes').download(a.ruta);
        if (!blob) continue;
        const b = new Uint8Array(await blob.arrayBuffer());
        const png = b[0] === 0x89 && b[1] === 0x50;
        const im = png ? await doc.embedPng(b) : await doc.embedJpg(b);
        const s = Math.min(ancho / im.width, 220 / im.height);
        const h = im.height * s;
        if (col === 0) { hueco(h + 8); alto = h; } else alto = Math.max(alto, h);
        if (col === 1 && y - h < M + 30) { y -= alto + 8; col = 0; hueco(h + 8); alto = h; }
        pg.drawImage(im, { x: M + col * (ancho + 10), y: y - h, width: im.width * s, height: h });
        if (col === 1) { y -= alto + 8; col = 0; } else col = 1;
      } catch { /* foto no legible: se sigue */ }
    }
    if (col === 1) y -= alto + 8;
  }
  const otros = (adj || []).filter((a) => !a.es_imagen);
  if (otros.length) { y -= 6; texto('Otros adjuntos: ' + otros.map((a) => a.nombre).join(', '), { t: 8.5, color: GRIS_T }); }
  const pie = seguro('BENSOL INGENIERIA SL · Copia generada por el servidor (repaso nocturno) a partir de los datos del parte');
  doc.getPages().forEach((p, i, t) => p.drawText(pie + ` · ${i + 1}/${t.length}`, { x: M, y: 22, size: 7, font: fN, color: GRIS_T }));
  return { bytes: await doc.save(), ref };
}

async function subirNuevo(token: string, carpetaObra: string, nombre: string, bytes: Uint8Array) {
  const limite = '-----bensol' + crypto.randomUUID();
  const cab = new TextEncoder().encode(`--${limite}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify({ name: nombre, parents: [carpetaObra] })}\r\n--${limite}\r\nContent-Type: application/pdf\r\n\r\n`);
  const cierre = new TextEncoder().encode(`\r\n--${limite}--`);
  const cuerpo = new Uint8Array(cab.length + bytes.length + cierre.length);
  cuerpo.set(cab, 0); cuerpo.set(bytes, cab.length); cuerpo.set(cierre, cab.length + bytes.length);
  const r = await fetch('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&supportsAllDrives=true&fields=id,name',
    { method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': `multipart/related; boundary=${limite}` }, body: cuerpo });
  const res = await r.json().catch(() => ({}));
  if (!r.ok || !res.id) throw new Error('Drive rechazó la subida: ' + (res.error?.message || r.status));
  return res;
}

async function repaso(req: Request, cred: { id: string; secreto: string; refresh: string; carpeta: string }) {
  const CLAVE = Deno.env.get('AVISOS_CLAVE') || '';
  if (!CLAVE || !igualSeguro(req.headers.get('x-clave') || '', CLAVE)) return json({ error: 'Clave no válida.' }, 401);
  let b = {};
  try { b = await req.json(); } catch { /* vacío */ }
  if (b.repaso !== true) return json({ error: 'Falta repaso: true.' }, 400);
  const max = Math.max(1, Math.min(20, Number(b.max) || 5));
  const admin = createClient(Deno.env.get('SUPABASE_URL'), Deno.env.get('SUPABASE_SERVICE_ROLE_KEY'), { auth: { persistSession: false } });
  // Pendientes: sin drive_id, no anulados, de obras BENSOL (la carpeta de partes es de BENSOL).
  // Los que fallaron 3 veces o más no se reintentan solos (quedan en el registro).
  const { data: cands, error } = await admin.rpc('partes_sin_drive', { p_max: max });
  if (error) return json({ error: 'No se pudo leer la lista: ' + error.message }, 500);
  let token;
  try { token = await tokenDeGoogle(cred.id, cred.secreto, cred.refresh); }
  catch (e) { return json({ error: e.message }, 502); }
  const hechos = [];
  for (const c of cands || []) {
    const t0 = Date.now();
    try {
      const { data: parte } = await admin.from('partes').select('*').eq('id', c.parte_id).maybeSingle();
      if (!parte || parte.drive_id) { hechos.push({ parte_id: c.parte_id, ok: true, omitido: 'ya tiene copia' }); continue; }
      const { data: obra } = await admin.from('obras').select('id, nombre, cliente, numero, direccion, poblacion, drive_carpeta_id').eq('id', parte.obra_id).maybeSingle();
      const nombreObra = limpiar(obra?.nombre || obra?.cliente || 'Sin obra') || 'Sin obra';
      const carpeta = await carpetaDeObra(token, cred.carpeta, nombreObra, obra?.drive_carpeta_id || null);
      if (obra && carpeta !== obra.drive_carpeta_id) await admin.from('obras').update({ drive_carpeta_id: carpeta }).eq('id', obra.id);
      const { bytes, ref } = await pdfDeParte(admin, parte, obra);
      const fecha = String(parte.fecha || '').slice(0, 10);
      const nombre = await nombreLibre(token, carpeta, `${fecha} · ${ref}.pdf`);
      const res = await subirNuevo(token, carpeta, nombre, bytes);
      // Solo si sigue sin copia (la app pudo subirla mientras tanto).
      await admin.from('partes').update({ drive_id: res.id, drive_at: new Date().toISOString() }).eq('id', parte.id).is('drive_id', null);
      const archivo = `${nombreObra}/${res.name || nombre}`;
      await admin.from('parte_drive_repaso').insert({ parte_id: parte.id, ok: true, archivo, bytes: bytes.length, ms: Date.now() - t0 });
      hechos.push({ parte_id: parte.id, ok: true, archivo });
    } catch (e) {
      const msg = String(e?.message || e).slice(0, 500);
      console.error('parte-drive repaso', c.parte_id, msg);
      await admin.from('parte_drive_repaso').insert({ parte_id: c.parte_id, ok: false, error: msg, ms: Date.now() - t0 });
      hechos.push({ parte_id: c.parte_id, ok: false, error: msg });
    }
  }
  const { data: quedan } = await admin.rpc('partes_sin_drive', { p_max: 1000 });
  return json({ ok: true, procesados: hechos.length, subidos: hechos.filter((h) => h.ok).length, fallidos: hechos.filter((h) => !h.ok).length, pendientes: (quedan || []).length, hechos });
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return json({ error: 'Método no permitido.' }, 405);

  const CLIENT_ID = Deno.env.get('GOOGLE_CLIENT_ID') || '';
  const CLIENT_SECRET = Deno.env.get('GOOGLE_CLIENT_SECRET') || '';
  const REFRESH = Deno.env.get('GOOGLE_REFRESH_TOKEN') || '';
  const CARPETA = Deno.env.get('DRIVE_CARPETA_PARTES') || '';
  if (!CLIENT_ID || !CLIENT_SECRET || !REFRESH || !CARPETA) {
    return json({ error: 'Faltan secretos de Google en Supabase (revisa DRIVE_CARPETA_PARTES).' }, 500);
  }

  // Repaso nocturno (v9): cron con x-clave, PDF generado en el servidor.
  if (req.headers.get('x-clave')) return repaso(req, { id: CLIENT_ID, secreto: CLIENT_SECRET, refresh: REFRESH, carpeta: CARPETA });
  // --- quién llama ------------------------------------------------------------
  const autorizacion = req.headers.get('Authorization') || '';
  if (!autorizacion) return json({ error: 'Falta la sesión.' }, 401);
  const comoUsuario = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, {
    global: { headers: { Authorization: autorizacion } },
  });
  const { data: { user } } = await comoUsuario.auth.getUser();
  if (!user) return json({ error: 'Sesión no válida.' }, 401);
  const { data: yo } = await comoUsuario.from('empleados').select('id, rol').eq('user_id', user.id).maybeSingle();
  if (!yo) return json({ error: 'No se encuentra tu ficha de empleado.' }, 403);

  let b: Record<string, unknown>;
  try { b = await req.json(); } catch { return json({ error: 'Petición mal formada.' }, 400); }
  const parteId = String(b.parte_id || '');
  if (!/^[0-9a-f-]{36}$/i.test(parteId)) return json({ error: 'Falta el id del parte.' }, 400);
  const pdf = typeof b.pdf_base64 === 'string' ? b.pdf_base64 : '';
  if (!pdf) return json({ error: 'Falta el PDF.' }, 400);
  if (pdf.length > 14_000_000) return json({ error: 'El PDF es demasiado grande (más de 10 MB).' }, 413);
  const sustituir = b.sustituir === true;

  const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
    auth: { persistSession: false },
  });
  // Ojo: `ref` no es una columna, la calcula la app a partir de la fecha y el id.
  const { data: parte, error: errParte } = await admin.from('partes')
    .select('id, fecha, autor_id, obra_id, drive_id').eq('id', parteId).maybeSingle();
  if (errParte) return json({ error: 'No se pudo leer el parte: ' + errParte.message }, 500);
  if (!parte) return json({ error: 'Ese parte no existe.' }, 404);
  if (!['jefe', 'admin'].includes(yo.rol) && parte.autor_id !== yo.id) {
    return json({ error: 'Solo el autor del parte, un jefe o Administración pueden subirlo.' }, 403);
  }

  const { data: obra } = await admin.from('obras')
    .select('id, nombre, cliente, drive_carpeta_id').eq('id', parte.obra_id).maybeSingle();
  const nombreObra = limpiar(obra?.nombre || obra?.cliente || 'Sin obra') || 'Sin obra';

  // --- a Drive ------------------------------------------------------------------
  let token: string;
  try { token = await tokenDeGoogle(CLIENT_ID, CLIENT_SECRET, REFRESH); }
  catch (e) { return json({ error: (e as Error).message }, 502); }

  let carpetaObra: string;
  try { carpetaObra = await carpetaDeObra(token, CARPETA, nombreObra, (obra?.drive_carpeta_id as string) || null); }
  catch (e) { return json({ error: 'Drive: ' + (e as Error).message }, 502); }
  if (obra && carpetaObra !== obra.drive_carpeta_id) {
    await admin.from('obras').update({ drive_carpeta_id: carpetaObra }).eq('id', obra.id);
  }

  // base64 -> bytes
  const bin = atob(pdf);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);

  // Corrección: nueva versión del mismo archivo (mismo nombre, mismo enlace).
  if (sustituir && parte.drive_id) {
    const previo = await archivoVivo(token, String(parte.drive_id));
    if (previo) {
      const r = await fetch(
        `https://www.googleapis.com/upload/drive/v3/files/${encodeURIComponent(previo.id)}?uploadType=media&supportsAllDrives=true&fields=id,name`,
        { method: 'PATCH', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/pdf' }, body: bytes });
      const res = await r.json().catch(() => ({}));
      if (!r.ok || !res.id) {
        return json({ error: 'Drive rechazó la sustitución: ' + (res.error?.message || r.status) }, 502);
      }
      await admin.from('partes').update({ drive_at: new Date().toISOString() }).eq('id', parte.id);
      return json({ ok: true, sustituido: true, archivo: `${nombreObra}/${res.name || previo.name}`, drive_id: res.id, carpeta: carpetaObra });
    }
  }

  const fecha = String(parte.fecha || '').slice(0, 10);
  // Misma referencia que enseña la app: PT-MMDD-XXXX.
  const refCalculada = `PT-${fecha.slice(5, 7)}${fecha.slice(8, 10)}-${String(parte.id).slice(0, 4).toUpperCase()}`;
  const ref = typeof b.ref === 'string' && b.ref.trim() ? limpiar(b.ref) : refCalculada;
  const nombre = await nombreLibre(token, carpetaObra, `${fecha} · ${ref}.pdf`);

  const limite = '-----bensol' + crypto.randomUUID();
  const cabecera = new TextEncoder().encode(
    `--${limite}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n` +
    `${JSON.stringify({ name: nombre, parents: [carpetaObra] })}\r\n` +
    `--${limite}\r\nContent-Type: application/pdf\r\n\r\n`);
  const cierre = new TextEncoder().encode(`\r\n--${limite}--`);
  const cuerpo = new Uint8Array(cabecera.length + bytes.length + cierre.length);
  cuerpo.set(cabecera, 0); cuerpo.set(bytes, cabecera.length); cuerpo.set(cierre, cabecera.length + bytes.length);

  const r = await fetch(
    'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&supportsAllDrives=true&fields=id,name',
    {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': `multipart/related; boundary=${limite}` },
      body: cuerpo,
    });
  const res = await r.json().catch(() => ({}));
  if (!r.ok || !res.id) {
    return json({ error: 'Drive rechazó la subida: ' + (res.error?.message || r.status) }, 502);
  }

  await admin.from('partes')
    .update({ drive_id: res.id, drive_at: new Date().toISOString() })
    .eq('id', parte.id);

  return json({ ok: true, archivo: `${nombreObra}/${res.name || nombre}`, drive_id: res.id, carpeta: carpetaObra });
});
