// =============================================================================
// BENSOL · Edge Function `planos` (etapa158, diseño BEN-SIS-MEM-013 anexo A)
//
// Los jefes ven los planos de su obra DENTRO de la app, sin cuenta de Google.
// Solo lee de Drive. Cuerpo JSON:
//   { accion: 'listar', obra_id }           → archivos de la carpeta «Planos»
//                                             (hasta 3 niveles de subcarpetas),
//                                             sin enlaces de Drive.
//   { accion: 'abrir', obra_id, file_id }   → el archivo en streaming. Los
//                                             Google Docs/Hojas/Presentaciones
//                                             se exportan a PDF.
//
// AUTORIZACIÓN en cada petición (nada en caché): sesión válida (JWT comprobado
// aquí dentro) y, o bien Administración activa, o bien rol jefe activo,
// asignado en obra_empleados a esa obra y obra no cerrada.
// SALVAGUARDAS (anexo B): la carpeta obras.drive_planos_id debe llamarse
// «Planos», estar en la unidad compartida BENSOL y no estar en la papelera
// (si no, 403). Si Drive no deja leerla (403/404): error y aviso a
// Administración (correo_oficina, 1 al día por obra). «abrir» recorre la cadena
// de padres del archivo hasta obras.drive_planos_id: un id de fuera → 403.
// LÍMITES: 60 peticiones/minuto por persona; archivos > 100 MB no se sirven.
// AUDITORÍA: planos_accesos (cada listar/abrir, también los rechazados).
//
// SECRETOS: GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, GOOGLE_REFRESH_TOKEN, RESEND_API_KEY
// (los mismos que parte-drive y drive-planos-sync).
// DESPLIEGUE: verify_jwt false (la sesión se valida aquí dentro).
// =============================================================================

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.0';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Expose-Headers': 'Content-Disposition, Content-Length, Content-Type',
};
const json = (c: unknown, s = 200) =>
  new Response(JSON.stringify(c), { status: s, headers: { ...CORS, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
const API = 'https://www.googleapis.com/drive/v3';
const CARPETA = 'application/vnd.google-apps.folder';
const MAX_BYTES = 100 * 1024 * 1024;
const MAX_POR_MINUTO = 60;
const NIVELES = 3; // subcarpetas bajo Planos
const ID = /^[A-Za-z0-9_-]{10,100}$/;
const UUID = /^[0-9a-f-]{36}$/i;
// Unidad compartida de BENSOL en Drive (la app es solo de BENSOL; Marès va aparte)
const UNIDAD_BENSOL = '0AAf7ZAW3O-_OUk9PVA';
const APP = 'https://app.bensolic.es/';

// Aviso a Administración si la app no puede leer la carpeta (como mucho 1 al día por obra)
async function avisarSinAcceso(db: any, obraId: string, status: number) {
  const { count } = await db.from('planos_accesos').select('id', { count: 'exact', head: true })
    .eq('obra_id', obraId).eq('motivo', 'drive_sin_acceso').gte('en', new Date(Date.now() - 86400000).toISOString());
  if ((count || 0) > 0) return;
  const RESEND = Deno.env.get('RESEND_API_KEY') || '';
  const { data: aj } = await db.from('ajustes').select('valor').eq('clave', 'correo_oficina').maybeSingle();
  const para = String(aj?.valor || '').split(/[,;\s]+/).filter((s: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s)).slice(0, 5);
  if (!RESEND || !para.length) { console.error('planos: sin RESEND_API_KEY o sin correo_oficina para el aviso'); return; }
  const { data: o } = await db.from('obras').select('numero, nombre').eq('id', obraId).maybeSingle();
  const obra = [o?.numero != null ? 'OB-' + String(o.numero).padStart(3, '0') : '', o?.nombre].filter(Boolean).join(' · ').replace(/[&<>"']/g, '');
  const html = `<div style="background:#f2f2f2;padding:24px 12px;font-family:Arial,Helvetica,sans-serif;color:#1a1a1a"><div style="max-width:600px;margin:0 auto;background:#fff">
<div style="padding:22px 26px 16px"><img src="${APP}logo-email.png" alt="BENSOL INGENIERIA SL" style="height:40px;display:block"></div><div style="height:4px;background:#FABF10"></div>
<div style="padding:22px 26px"><div style="font:bold 18px 'Arial Narrow',Arial,sans-serif;text-transform:uppercase;border-bottom:1px solid #1a1a1a;padding-bottom:6px">Planos: la app no puede leer la carpeta</div>
<p style="font-size:14px">Obra <b>${obra}</b>: los jefes no pueden ver los planos en la app porque la cuenta de Drive de la app no tiene acceso a la carpeta «Planos» (Drive responde ${status}). Revisar que la cuenta de la app sea miembro de la unidad BENSOL.</p>
<p style="font-size:11px;color:#5c5c5c;margin-top:14px;border-top:1px solid #e5e5e5;padding-top:8px">BENSOL INGENIERIA SL · CIF B56564701</p></div></div></div>`;
  const r = await fetch('https://api.resend.com/emails', {
    method: 'POST', headers: { Authorization: 'Bearer ' + RESEND, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from: 'BENSOL <noreply@bensolic.es>', to: para, reply_to: 'info@bensolic.es', subject: '[BENSOL] Planos: la app no puede leer la carpeta', html }),
  });
  if (!r.ok) console.error('planos: Resend', r.status);
}

// El token de Google se reutiliza mientras el proceso siga vivo (dura ~1 h)
let tok: { v: string; hasta: number } | null = null;
async function tokenDeGoogle() {
  if (tok && tok.hasta > Date.now()) return tok.v;
  const r = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: Deno.env.get('GOOGLE_CLIENT_ID') || '', client_secret: Deno.env.get('GOOGLE_CLIENT_SECRET') || '',
      refresh_token: Deno.env.get('GOOGLE_REFRESH_TOKEN') || '', grant_type: 'refresh_token',
    }),
  });
  const res = await r.json().catch(() => ({}));
  if (!r.ok || !res.access_token) throw new Error('Google no aceptó las credenciales: ' + (res.error_description || res.error || r.status));
  tok = { v: res.access_token, hasta: Date.now() + (Number(res.expires_in) || 3600) * 1000 - 120000 };
  return tok.v;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return json({ error: 'Método no permitido.' }, 405);

  // --- sesión -------------------------------------------------------------------
  const auth = req.headers.get('Authorization') || '';
  if (!auth.startsWith('Bearer ')) return json({ error: 'Falta la sesión.' }, 401);
  const u = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, { global: { headers: { Authorization: auth } } });
  const { data: { user } } = await u.auth.getUser();
  if (!user) return json({ error: 'Sesión no válida.' }, 401);
  const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });
  const { data: yo } = await db.from('empleados').select('id, rol, activo').eq('user_id', user.id).maybeSingle();
  if (!yo || !yo.activo || !['admin', 'jefe'].includes(yo.rol)) return json({ error: 'Sin acceso a planos.' }, 403);

  let b: Record<string, unknown> = {};
  try { b = await req.json(); } catch { /* vacío */ }
  const accion = b.accion === 'abrir' ? 'abrir' : b.accion === 'listar' ? 'listar' : null;
  const obraId = typeof b.obra_id === 'string' && UUID.test(b.obra_id) ? b.obra_id : null;
  const fileId = typeof b.file_id === 'string' && ID.test(b.file_id) ? b.file_id : null;
  if (!accion || !obraId || (accion === 'abrir' && !fileId)) return json({ error: 'Petición incompleta.' }, 400);

  // Auditoría: cada petición deja fila (también las rechazadas)
  const anotar = async (ok: boolean, motivo: string | null, nombre: string | null = null) => {
    const { error } = await db.from('planos_accesos').insert({ empleado_id: yo.id, obra_id: obraId, file_id: fileId, nombre, accion, ok, motivo });
    if (error) console.error('planos: auditoría:', error.message);
  };
  const no = async (s: number, msg: string, motivo: string, nombre: string | null = null) => { await anotar(false, motivo, nombre); return json({ error: msg }, s); };

  // --- límite por persona --------------------------------------------------------
  const { count } = await db.from('planos_accesos').select('id', { count: 'exact', head: true })
    .eq('empleado_id', yo.id).gte('en', new Date(Date.now() - 60000).toISOString());
  if ((count || 0) >= MAX_POR_MINUTO) return json({ error: 'Demasiadas peticiones: espera un minuto.' }, 429);

  // --- autorización (en cada petición) -------------------------------------------
  const { data: obra } = await db.from('obras').select('id, estado, drive_planos_id').eq('id', obraId).maybeSingle();
  if (!obra) return no(404, 'Obra no encontrada.', 'obra');
  if (yo.rol !== 'admin') {
    if (obra.estado === 'cerrada') return no(403, 'La obra está cerrada.', 'obra_cerrada');
    const { data: asig } = await db.from('obra_empleados').select('obra_id').eq('obra_id', obraId).eq('empleado_id', yo.id).maybeSingle();
    if (!asig) return no(403, 'No estás asignado a esta obra.', 'no_asignado');
  }
  if (!obra.drive_planos_id) return no(404, 'Esta obra aún no tiene carpeta de planos.', 'sin_carpeta');

  let token: string;
  try { token = await tokenDeGoogle(); } catch (e) { console.error('planos:', (e as Error).message); return no(502, 'Drive no responde.', 'google'); }
  const H = { Authorization: 'Bearer ' + token };
  const g = async (ruta: string) => {
    const r = await fetch(API + ruta, { headers: H });
    return { ok: r.ok, status: r.status, d: (await r.json().catch(() => ({}))) as Record<string, any> };
  };
  const meta = (id: string) => g(`/files/${encodeURIComponent(id)}?fields=id,name,mimeType,parents,driveId,size,modifiedTime,trashed&supportsAllDrives=true`);

  // Salvaguarda de la carpeta Planos (anexo B): se llama «Planos», está en la
  // unidad compartida de BENSOL y no está en la papelera. Puede estar en
  // cualquier sitio de la unidad (p. ej. el expediente 07-obras/OB-NNN …).
  const pl = await meta(obra.drive_planos_id);
  if (pl.status === 403 || pl.status === 404) {
    // La cuenta de la app no ve la carpeta: error y aviso a Administración
    console.error('planos: la app no puede leer la carpeta Planos', obraId, pl.status);
    await avisarSinAcceso(db, obraId, pl.status);
    return no(502, 'La app no puede leer la carpeta de planos de esta obra. Se ha avisado a Administración.', 'drive_sin_acceso');
  }
  if (!pl.ok) { console.error('planos: Drive', pl.status); return no(502, 'Drive no responde.', 'google'); }
  if (pl.d.trashed || pl.d.mimeType !== CARPETA || pl.d.name !== 'Planos' || pl.d.driveId !== UNIDAD_BENSOL) {
    console.error('planos: carpeta Planos no válida', obraId);
    return no(403, 'La carpeta de planos de esta obra no es válida. Avisa a Administración.', 'carpeta_invalida');
  }

  // --- listar -------------------------------------------------------------------
  if (accion === 'listar') {
    const archivos: unknown[] = [];
    let cola: { id: string; ruta: string; nivel: number }[] = [{ id: obra.drive_planos_id, ruta: '', nivel: 0 }];
    while (cola.length) {
      const sig: typeof cola = [];
      for (const c of cola) {
        let pageToken = '';
        do {
          const q = encodeURIComponent(`'${c.id}' in parents and trashed = false`);
          const r = await g(`/files?q=${q}&fields=nextPageToken,files(id,name,mimeType,size,modifiedTime)&pageSize=1000&orderBy=folder,name&supportsAllDrives=true&includeItemsFromAllDrives=true${pageToken ? '&pageToken=' + encodeURIComponent(pageToken) : ''}`);
          if (!r.ok) { console.error('planos: listar', r.status); return no(502, 'Drive no responde.', 'google'); }
          for (const f of r.d.files || []) {
            if (f.mimeType === CARPETA) { if (c.nivel < NIVELES) sig.push({ id: f.id, ruta: c.ruta ? c.ruta + ' / ' + f.name : f.name, nivel: c.nivel + 1 }); continue; }
            const google = String(f.mimeType || '').startsWith('application/vnd.google-apps.');
            archivos.push({ id: f.id, nombre: f.name, carpeta: c.ruta, tipo: google ? 'application/pdf' : f.mimeType, tamano: f.size ? Number(f.size) : null, modificado: f.modifiedTime, grande: !!f.size && Number(f.size) > MAX_BYTES });
          }
          pageToken = r.d.nextPageToken || '';
        } while (pageToken);
      }
      cola = sig;
    }
    await anotar(true, null);
    return json({ archivos });
  }

  // --- abrir: el archivo debe colgar de Planos (cadena de padres) ------------------
  const f = await meta(fileId!);
  if (!f.ok || f.d.trashed) return no(404, 'Archivo no encontrado.', 'no_existe');
  let dentro = false;
  let padres: string[] = f.d.parents || [];
  for (let i = 0; i <= NIVELES && padres.length && !dentro; i++) {
    if (padres.includes(obra.drive_planos_id)) { dentro = true; break; }
    const p = await meta(padres[0]);
    if (!p.ok) break;
    padres = p.d.parents || [];
  }
  if (!dentro) return no(403, 'Ese archivo no está en los planos de esta obra.', 'fuera_de_planos', f.d.name || null);
  if (f.d.mimeType === CARPETA) return no(400, 'Es una carpeta.', 'carpeta', f.d.name);

  const google = String(f.d.mimeType || '').startsWith('application/vnd.google-apps.');
  if (!google && Number(f.d.size || 0) > MAX_BYTES) return no(413, 'El archivo pasa de 100 MB: pídelo a Administración.', 'grande', f.d.name);
  const nombre = google ? String(f.d.name).replace(/\.pdf$/i, '') + '.pdf' : String(f.d.name);
  const url = google
    ? `${API}/files/${encodeURIComponent(fileId!)}/export?mimeType=application%2Fpdf&supportsAllDrives=true`
    : `${API}/files/${encodeURIComponent(fileId!)}?alt=media&supportsAllDrives=true`;
  const r = await fetch(url, { headers: H });
  if (!r.ok || !r.body) { console.error('planos: abrir', r.status); return no(502, 'Drive no pudo entregar el archivo.', 'google', f.d.name); }
  await anotar(true, null, f.d.name);
  const cab: Record<string, string> = {
    ...CORS,
    'Content-Type': google ? 'application/pdf' : (f.d.mimeType || 'application/octet-stream'),
    'Content-Disposition': `inline; filename*=UTF-8''${encodeURIComponent(nombre)}`,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  };
  const largo = r.headers.get('Content-Length');
  if (largo) cab['Content-Length'] = largo;
  return new Response(r.body, { status: 200, headers: cab });
});
