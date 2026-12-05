// =============================================================================
// BENSOL · Edge Function `parte-drive`
//
// v7 (BORRADOR, sin desplegar). Cambio respecto a la v6 (= v5 del repo):
// los partes van al árbol SGD de la unidad compartida BENSOL, en la carpeta de
// su obra, con nombre IT-01. Volver a la v6 = desplegar el index.ts de main.
//
//   Unidad BENSOL → 07 OBRAS → OB-008 Finca Llimonada → 04 Partes y planning
//     → «261204 BEN-OB008-ACT-012 Parte PT-1204-1A2B R00.pdf»
//
//   · OB-NNN = obras.numero (IT-01 §2). La carpeta de la obra se busca por el
//     código; si no existe se crea «OB-NNN <nombre en la app>».
//   · Carpetas «07 OBRAS» y «04 Partes y planning»: se buscan por nombre exacto
//     y solo se crean si faltan (igual que GRP-SIS-SCR-005: nunca duplica).
//   · NNN: correlativo de BEN-OB008-ACT dentro de «04 Partes y planning».
//   · Corrección (`sustituir: true`): nueva versión del MISMO archivo y la
//     revisión sube (R00 → R01). Drive guarda la anterior en su historial.
//   · `obras.drive_carpeta_id` NO se toca: lo sigue usando `factura-recibida`.
//
// Carga inicial (`{ "migrar": true }`, solo admin): mueve los PDF que ya están
// en la carpeta antigua de partes (partes.drive_id) a su carpeta SGD y los
// renombra según IT-01. Los partes sin drive_id se vuelven a subir desde la
// app (corregir parte o «Reintentar Drive»): el PDF se dibuja en el móvil.
//
// El PDF llega en base64 desde la app, igual que en `enviar-parte`.
//
// SECRETOS (Supabase → Edge Functions → Secrets). Nunca en el código ni en Git:
//   GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, GOOGLE_REFRESH_TOKEN   los mismos
//   que usa `planilla-drive`. La cuenta de ese token debe ser «Gestor de
//   contenido» de la unidad compartida BENSOL.
//   DRIVE_UNIDAD_BENSOL (opcional) id de la unidad; por defecto la de BENSOL.
//
// DESPLIEGUE: verify_jwt false. La sesión se valida aquí dentro.
// QUIÉN PUEDE: jefe y Administración, y el autor del parte. Migrar: solo admin.
//
// USO (POST con JSON):
//   { "parte_id": "uuid", "pdf_base64": "JVBERi0...", "ref": "PT-0916-1A2B", "sustituir": false }
//   { "migrar": true }
// =============================================================================

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.0';

const UNIDAD_BENSOL = '0AAf7ZAW3O-_OUk9PVA'; // id de la unidad compartida (no es un secreto)

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (cuerpo: unknown, status = 200) =>
  new Response(JSON.stringify(cuerpo), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });

const limpiar = (s: string) => s.replace(/[\\/:*?"<>|]/g, '-').replace(/\s+/g, ' ').trim();
const esc = (s: string) => s.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
const API = 'https://www.googleapis.com/drive/v3/files';
const TODAS = 'supportsAllDrives=true&includeItemsFromAllDrives=true';
const CARPETA_MIME = 'application/vnd.google-apps.folder';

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

// Lista archivos con una consulta de Drive (en todas las unidades).
async function buscar(token: string, q: string, campos = 'id,name') {
  const r = await fetch(`${API}?q=${encodeURIComponent(q)}&fields=files(${campos})&pageSize=1000&${TODAS}`,
    { headers: { Authorization: 'Bearer ' + token } });
  if (!r.ok) throw new Error('Drive no deja leer la carpeta: ' + r.status);
  const d = await r.json().catch(() => ({}));
  return (d.files || []) as { id: string; name: string }[];
}

async function crearCarpeta(token: string, padre: string, nombre: string) {
  const r = await fetch(`${API}?fields=id&supportsAllDrives=true`, {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: nombre, mimeType: CARPETA_MIME, parents: [padre] }),
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok || !d.id) throw new Error(`no se pudo crear «${nombre}»: ` + (d.error?.message || r.status));
  return d.id as string;
}

const carpetasEn = (padre: string) => `'${padre}' in parents and mimeType = '${CARPETA_MIME}' and trashed = false`;

// Busca por nombre EXACTO antes de crear (como GRP-SIS-SCR-005): nunca duplica.
async function carpetaHija(token: string, padre: string, nombre: string) {
  const hay = await buscar(token, `${carpetasEn(padre)} and name = '${esc(nombre)}'`);
  return hay.length ? hay[0].id : crearCarpeta(token, padre, nombre);
}

// Unidad BENSOL → «07 OBRAS» → «OB-NNN …» (por código) → «04 Partes y planning».
async function carpetaPartesSGD(token: string, unidad: string, codigo: string, nombreObra: string) {
  const obras = await carpetaHija(token, unidad, '07 OBRAS');
  const hay = await buscar(token, `${carpetasEn(obras)} and name contains '${codigo}'`);
  const obra = hay.find((c) => c.name === codigo || c.name.startsWith(codigo + ' '));
  const obraId = obra ? obra.id : await crearCarpeta(token, obras, `${codigo} ${nombreObra}`);
  return carpetaHija(token, obraId, '04 Partes y planning');
}

// Siguiente NNN de «BEN-OB008-ACT-» en la carpeta (IT-01: correlativo, no se reutiliza).
async function siguienteNumero(token: string, carpeta: string, prefijo: string) {
  const hay = await buscar(token, `'${carpeta}' in parents and name contains '${prefijo}'`, 'name');
  let max = 0;
  for (const f of hay) {
    const m = f.name.match(new RegExp(prefijo + '(\\d{3,})'));
    if (m) max = Math.max(max, Number(m[1]));
  }
  return String(max + 1).padStart(3, '0');
}

// ¿Sigue en Drive (y no en la papelera) el archivo de la subida anterior?
async function archivoVivo(token: string, id: string) {
  const r = await fetch(`${API}/${encodeURIComponent(id)}?fields=id,name,trashed,parents&supportsAllDrives=true`,
    { headers: { Authorization: 'Bearer ' + token } });
  if (!r.ok) return null;
  const d = await r.json().catch(() => ({}));
  return d.id && !d.trashed
    ? { id: d.id as string, name: (d.name as string) || '', parents: (d.parents || []) as string[] }
    : null;
}

// Cuerpo multipart (metadatos + PDF) para crear o actualizar un archivo.
function multipart(meta: Record<string, unknown>, bytes: Uint8Array) {
  const limite = '-----bensol' + crypto.randomUUID();
  const cabecera = new TextEncoder().encode(
    `--${limite}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(meta)}\r\n` +
    `--${limite}\r\nContent-Type: application/pdf\r\n\r\n`);
  const cierre = new TextEncoder().encode(`\r\n--${limite}--`);
  const cuerpo = new Uint8Array(cabecera.length + bytes.length + cierre.length);
  cuerpo.set(cabecera, 0); cuerpo.set(bytes, cabecera.length); cuerpo.set(cierre, cabecera.length + bytes.length);
  return { cuerpo, tipo: `multipart/related; boundary=${limite}` };
}

const codigoObra = (numero: number | null) => numero ? `OB-${String(numero).padStart(3, '0')}` : 'OB-SIN';
// PT-MMDD-XXXX: misma referencia que enseña la app.
const refDe = (fecha: string, id: string) => `PT-${fecha.slice(5, 7)}${fecha.slice(8, 10)}-${id.slice(0, 4).toUpperCase()}`;
const aammdd = (fecha: string) => fecha.slice(2, 4) + fecha.slice(5, 7) + fecha.slice(8, 10);
const siguienteRev = (nombre: string) => {
  const m = nombre.match(/ R(\d{2})\.pdf$/i);
  return m ? nombre.replace(/ R\d{2}\.pdf$/i, ` R${String(Number(m[1]) + 1).padStart(2, '0')}.pdf`) : nombre;
};

// REGLA FIJA: el parte que sale de aquí (PDF, correo, Drive) NUNCA lleva
// importes ni costes. Los costes viven en obra_costes / empleado_costes y solo
// los ve quien tiene ve_costes() dentro de la app. No añadir precios aquí.
Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return json({ error: 'Método no permitido.' }, 405);

  const CLIENT_ID = Deno.env.get('GOOGLE_CLIENT_ID') || '';
  const CLIENT_SECRET = Deno.env.get('GOOGLE_CLIENT_SECRET') || '';
  const REFRESH = Deno.env.get('GOOGLE_REFRESH_TOKEN') || '';
  const UNIDAD = Deno.env.get('DRIVE_UNIDAD_BENSOL') || UNIDAD_BENSOL;
  if (!CLIENT_ID || !CLIENT_SECRET || !REFRESH) {
    return json({ error: 'Faltan secretos de Google en Supabase.' }, 500);
  }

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

  const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
    auth: { persistSession: false },
  });

  let token: string;
  try { token = await tokenDeGoogle(CLIENT_ID, CLIENT_SECRET, REFRESH); }
  catch (e) { return json({ error: (e as Error).message }, 502); }

  // Carpeta «04 Partes y planning» de cada obra (una búsqueda por obra y llamada).
  type Destino = { carpeta: string; codigo: string };
  const cache = new Map<string, Destino>();
  async function dest(obraId: string): Promise<Destino> {
    if (cache.has(obraId)) return cache.get(obraId)!;
    const { data: obra } = await admin.from('obras').select('numero, nombre, cliente').eq('id', obraId).maybeSingle();
    const codigo = codigoObra((obra?.numero as number) ?? null);
    const nombreObra = limpiar(obra?.nombre || obra?.cliente || 'Sin obra') || 'Sin obra';
    const res = { carpeta: await carpetaPartesSGD(token, UNIDAD, codigo, nombreObra), codigo };
    cache.set(obraId, res);
    return res;
  }
  const nombreIT01 = async (carpeta: string, codigo: string, fecha: string, ref: string) => {
    const prefijo = `BEN-${codigo.replace('-', '')}-ACT-`;
    return `${aammdd(fecha)} ${prefijo}${await siguienteNumero(token, carpeta, prefijo)} Parte ${ref} R00.pdf`;
  };

  // --- carga inicial: mover los PDF ya subidos a la carpeta antigua -----------
  if (b.migrar === true) {
    if (yo.rol !== 'admin') return json({ error: 'Solo Administración puede migrar.' }, 403);
    const { data: partes, error } = await admin.from('partes')
      .select('id, fecha, obra_id, drive_id').not('drive_id', 'is', null).order('fecha');
    if (error) return json({ error: 'No se pudieron leer los partes: ' + error.message }, 500);
    const hecho: unknown[] = [];
    for (const p of partes || []) {
      try {
        const vivo = await archivoVivo(token, String(p.drive_id));
        if (!vivo) { hecho.push({ parte: p.id, estado: 'no está en Drive: súbelo desde la app' }); continue; }
        const d = await dest(String(p.obra_id));
        if (vivo.parents.includes(d.carpeta)) { hecho.push({ parte: p.id, estado: 'ya estaba', archivo: vivo.name }); continue; }
        const fecha = String(p.fecha || '').slice(0, 10);
        const nombre = await nombreIT01(d.carpeta, d.codigo, fecha, refDe(fecha, String(p.id)));
        const r = await fetch(
          `${API}/${encodeURIComponent(vivo.id)}?addParents=${d.carpeta}&removeParents=${vivo.parents.join(',')}` +
          '&supportsAllDrives=true&fields=id,name',
          { method: 'PATCH', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
            body: JSON.stringify({ name: nombre }) });
        const res = await r.json().catch(() => ({}));
        if (!r.ok) { hecho.push({ parte: p.id, estado: 'error', error: res.error?.message || r.status }); continue; }
        hecho.push({ parte: p.id, estado: 'movido', archivo: `${d.codigo}/${res.name}` });
      } catch (e) { hecho.push({ parte: p.id, estado: 'error', error: (e as Error).message }); }
    }
    const { data: sinDrive } = await admin.from('partes').select('id, fecha, obra_id').is('drive_id', null);
    return json({ ok: true, migrados: hecho, sin_drive: sinDrive || [] });
  }

  // --- subida normal de un parte -----------------------------------------------
  const parteId = String(b.parte_id || '');
  if (!/^[0-9a-f-]{36}$/i.test(parteId)) return json({ error: 'Falta el id del parte.' }, 400);
  const pdf = typeof b.pdf_base64 === 'string' ? b.pdf_base64 : '';
  if (!pdf) return json({ error: 'Falta el PDF.' }, 400);
  if (pdf.length > 14_000_000) return json({ error: 'El PDF es demasiado grande (más de 10 MB).' }, 413);
  const sustituir = b.sustituir === true;

  // Ojo: `ref` no es una columna, la calcula la app a partir de la fecha y el id.
  const { data: parte, error: errParte } = await admin.from('partes')
    .select('id, fecha, autor_id, obra_id, drive_id').eq('id', parteId).maybeSingle();
  if (errParte) return json({ error: 'No se pudo leer el parte: ' + errParte.message }, 500);
  if (!parte) return json({ error: 'Ese parte no existe.' }, 404);
  if (!['jefe', 'admin'].includes(yo.rol) && parte.autor_id !== yo.id) {
    return json({ error: 'Solo el autor del parte, un jefe o Administración pueden subirlo.' }, 403);
  }

  let d: Destino;
  try { d = await dest(String(parte.obra_id)); }
  catch (e) { return json({ error: 'Drive: ' + (e as Error).message }, 502); }

  // base64 -> bytes
  const bin = atob(pdf);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);

  // Corrección: nueva versión del mismo archivo, con la revisión siguiente (R00 → R01).
  // Solo si ese archivo ya está en la carpeta SGD; si sigue en la antigua, se sube nuevo.
  if (sustituir && parte.drive_id) {
    const previo = await archivoVivo(token, String(parte.drive_id));
    if (previo && previo.parents.includes(d.carpeta)) {
      const { cuerpo, tipo } = multipart({ name: siguienteRev(previo.name) }, bytes);
      const r = await fetch(
        `https://www.googleapis.com/upload/drive/v3/files/${encodeURIComponent(previo.id)}?uploadType=multipart&supportsAllDrives=true&fields=id,name`,
        { method: 'PATCH', headers: { Authorization: 'Bearer ' + token, 'Content-Type': tipo }, body: cuerpo });
      const res = await r.json().catch(() => ({}));
      if (!r.ok || !res.id) {
        return json({ error: 'Drive rechazó la sustitución: ' + (res.error?.message || r.status) }, 502);
      }
      await admin.from('partes').update({ drive_at: new Date().toISOString() }).eq('id', parte.id);
      return json({ ok: true, sustituido: true, archivo: `${d.codigo}/${res.name}`, drive_id: res.id, carpeta: d.carpeta });
    }
  }

  const fecha = String(parte.fecha || '').slice(0, 10);
  const ref = typeof b.ref === 'string' && b.ref.trim() ? limpiar(b.ref) : refDe(fecha, String(parte.id));
  let nombre: string;
  try { nombre = await nombreIT01(d.carpeta, d.codigo, fecha, ref); }
  catch (e) { return json({ error: 'Drive: ' + (e as Error).message }, 502); }

  const { cuerpo, tipo } = multipart({ name: nombre, parents: [d.carpeta] }, bytes);
  const r = await fetch(
    'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&supportsAllDrives=true&fields=id,name',
    { method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': tipo }, body: cuerpo });
  const res = await r.json().catch(() => ({}));
  if (!r.ok || !res.id) {
    return json({ error: 'Drive rechazó la subida: ' + (res.error?.message || r.status) }, 502);
  }

  await admin.from('partes')
    .update({ drive_id: res.id, drive_at: new Date().toISOString() })
    .eq('id', parte.id);

  return json({ ok: true, archivo: `${d.codigo}/${res.name || nombre}`, drive_id: res.id, carpeta: d.carpeta });
});
