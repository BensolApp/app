// =============================================================================
// BENSOL · Edge Function `drive-planos-sync` (etapa157, diseño BEN-SIS-MEM-013)
//
// Da a cada jefe asignado a una obra no cerrada permiso de LECTURA en la
// subcarpeta «Planos» de la carpeta de la obra en Drive, y se lo quita al
// desasignarlo, al cerrar la obra o al dejar de ser jefe/activo.
// Por RECONCILIACIÓN: compara v_planos_acceso_deseado con obra_drive_permisos.
// Idempotente: se puede llamar las veces que haga falta.
//
// SALVAGUARDAS: solo comparte una carpeta llamada «Planos» cuyo padre es
// obras.drive_carpeta_id, que a su vez cuelga de DRIVE_CARPETA_PARTES y en la
// misma unidad. Solo role=reader, type=user, sin correo de Google
// (sendNotificationEmail=false). Nunca enlaces «cualquiera con el enlace».
// Si la carpeta deja de cumplir las salvaguardas, se QUITA el permiso ya dado.
// Sin cuenta de Google → estado sin_cuenta y correo a Administración.
// Dos ejecuciones a la vez (triggers + cron) no crean dos «Planos»: tras crear,
// se queda la más antigua, se papelea la propia si sobra y se guarda en la
// obra solo si aún está vacía.
//
// QUIÉN LLAMA: triggers y cron con cabecera x-clave (Vault avisos_clave =
// secreto AVISOS_CLAVE), o Administración desde la app con su sesión.
// Cuerpo: { obra_id?: uuid (solo esa obra), informe?: true (lista permisos no
// gestionados en las carpetas Planos), origen?: texto }.
//
// SECRETOS: GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, GOOGLE_REFRESH_TOKEN,
// DRIVE_CARPETA_PARTES (los mismos que parte-drive), AVISOS_CLAVE, RESEND_API_KEY.
// DESPLIEGUE: verify_jwt false (la clave o la sesión se validan aquí dentro).
// =============================================================================

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.0';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (c: unknown, s = 200) =>
  new Response(JSON.stringify(c), { status: s, headers: { ...CORS, 'Content-Type': 'application/json' } });
const API = 'https://www.googleapis.com/drive/v3';
const CARPETA = 'application/vnd.google-apps.folder';
const APP = 'https://app.bensolic.es/';

function igualSeguro(a: string, b: string) {
  const x = new TextEncoder().encode(a), y = new TextEncoder().encode(b);
  if (!x.length || x.length !== y.length) return false;
  let d = 0;
  for (let i = 0; i < x.length; i++) d |= x[i] ^ y[i];
  return d === 0;
}
const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (t) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[t]!));

async function tokenDeGoogle() {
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
  return res.access_token as string;
}

type Obra = { id: string; nombre: string | null; numero: number | null; drive_carpeta_id: string; drive_planos_id: string | null };
type Fila = { id: string; obra_id: string | null; empleado_id: string | null; email: string; carpeta_id: string; permiso_id: string | null; estado: string };

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return json({ error: 'Método no permitido.' }, 405);
  const RAIZ = Deno.env.get('DRIVE_CARPETA_PARTES') || '';
  if (!RAIZ) return json({ error: 'Falta DRIVE_CARPETA_PARTES.' }, 500);

  const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });

  // --- quién llama: clave de cron/trigger o Administración con sesión ----------
  const CLAVE = Deno.env.get('AVISOS_CLAVE') || '';
  const clave = req.headers.get('x-clave') || '';
  if (!(CLAVE && clave && igualSeguro(clave, CLAVE))) {
    const auth = req.headers.get('Authorization') || '';
    if (!auth) return json({ error: 'Falta la sesión.' }, 401);
    const u = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, { global: { headers: { Authorization: auth } } });
    const { data: { user } } = await u.auth.getUser();
    if (!user) return json({ error: 'Sesión no válida.' }, 401);
    const { data: yo } = await db.from('empleados').select('rol, activo').eq('user_id', user.id).maybeSingle();
    if (!yo || yo.rol !== 'admin' || !yo.activo) return json({ error: 'Solo Administración.' }, 403);
  }

  let b: Record<string, unknown> = {};
  try { b = await req.json(); } catch { /* vacío */ }
  const soloObra = typeof b.obra_id === 'string' && /^[0-9a-f-]{36}$/i.test(b.obra_id) ? b.obra_id : null;
  const informe = b.informe === true;

  let token: string;
  try { token = await tokenDeGoogle(); } catch (e) { console.error('drive-planos-sync:', (e as Error).message); return json({ error: (e as Error).message }, 502); }
  const H = { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' };
  const g = async (ruta: string, init: RequestInit = {}) => {
    const r = await fetch(API + ruta, { ...init, headers: H });
    const d = r.status === 204 ? {} : await r.json().catch(() => ({}));
    return { ok: r.ok, status: r.status, d: d as Record<string, any> };
  };
  const meta = (id: string) => g(`/files/${encodeURIComponent(id)}?fields=id,name,mimeType,parents,driveId,trashed&supportsAllDrives=true`);

  const res = { otorgados: 0, revocados: 0, sin_cuenta: 0, errores: 0, errores_bd: 0, sin_cambios: 0, no_gestionados: [] as unknown[] };
  // Escritura en BD comprobada: si falla, se cuenta y se registra (no se da por hecha)
  const w = async (q: PromiseLike<{ error: { message: string } | null }>, que: string) => {
    const { error } = await q;
    if (error) { res.errores_bd++; console.error('drive-planos-sync: BD (' + que + '):', error.message); return false; }
    return true;
  };

  // --- lo deseado y lo actual ---------------------------------------------------
  let qd = db.from('v_planos_acceso_deseado').select('obra_id, empleado_id, email');
  let qa = db.from('obra_drive_permisos').select('id, obra_id, empleado_id, email, carpeta_id, permiso_id, estado').neq('estado', 'revocado');
  if (soloObra) { qd = qd.eq('obra_id', soloObra); qa = qa.eq('obra_id', soloObra); }
  const [{ data: deseado, error: e1 }, { data: actual, error: e2 }] = await Promise.all([qd, qa]);
  if (e1 || e2) return json({ error: 'BD: ' + (e1 || e2)!.message }, 500);
  const obraIds = [...new Set((deseado || []).map((x) => x.obra_id as string))];
  const { data: obras, error: e3 } = obraIds.length
    ? await db.from('obras').select('id, nombre, numero, drive_carpeta_id, drive_planos_id').in('id', obraIds)
    : { data: [] as Obra[], error: null };
  if (e3) return json({ error: 'BD: ' + e3.message }, 500);

  // --- carpeta Planos de cada obra, con salvaguardas -------------------------------
  const raiz = await meta(RAIZ);
  if (!raiz.ok) return json({ error: 'Drive: no se puede leer DRIVE_CARPETA_PARTES (' + raiz.status + ')' }, 502);
  const unidad = raiz.d.driveId || null;
  const planos = new Map<string, { id?: string; error?: string }>();
  const hijasPlanos = async (padre: string) => {
    const q = encodeURIComponent(`'${padre}' in parents and name = 'Planos' and mimeType = '${CARPETA}' and trashed = false`);
    const r = await g(`/files?q=${q}&fields=files(id)&orderBy=createdTime&pageSize=10&supportsAllDrives=true&includeItemsFromAllDrives=true`);
    if (!r.ok) throw new Error('no se pudo buscar Planos (' + r.status + ')');
    return (r.d.files || []).map((f: { id: string }) => f.id) as string[];
  };
  for (const o of (obras || []) as Obra[]) {
    try {
      const padre = await meta(o.drive_carpeta_id);
      if (!padre.ok || padre.d.trashed || padre.d.mimeType !== CARPETA) throw new Error('la carpeta de la obra no existe o no es una carpeta');
      if (!(padre.d.parents || []).includes(RAIZ) || (padre.d.driveId || null) !== unidad) throw new Error('la carpeta de la obra no cuelga de la carpeta de obras de BENSOL');
      let id = o.drive_planos_id;
      if (!id) {
        const antes = await hijasPlanos(o.drive_carpeta_id);
        if (antes.length > 1) throw new Error('hay más de una carpeta «Planos» en la obra');
        id = antes[0] || null;
        if (!id) {
          const crea = await g('/files?fields=id&supportsAllDrives=true', { method: 'POST', body: JSON.stringify({ name: 'Planos', mimeType: CARPETA, parents: [o.drive_carpeta_id] }) });
          if (!crea.ok || !crea.d.id) throw new Error('no se pudo crear Planos: ' + (crea.d.error?.message || crea.status));
          // Carrera con otra ejecución: se queda la más antigua; la nuestra, recién creada y vacía, a la papelera
          const despues = await hijasPlanos(o.drive_carpeta_id);
          id = despues[0] || crea.d.id;
          if (id !== crea.d.id) await g(`/files/${encodeURIComponent(crea.d.id)}?supportsAllDrives=true`, { method: 'PATCH', body: JSON.stringify({ trashed: true }) });
        }
        // Solo si la obra aún no tiene Planos guardada; después se usa la que quede guardada
        if (!(await w(db.from('obras').update({ drive_planos_id: id }).eq('id', o.id).is('drive_planos_id', null), 'guardar Planos'))) throw new Error('no se pudo guardar la carpeta Planos en la obra');
        const { data: ob, error: e4 } = await db.from('obras').select('drive_planos_id').eq('id', o.id).maybeSingle();
        if (e4 || !ob?.drive_planos_id) throw new Error('no se pudo releer la carpeta Planos de la obra');
        id = ob.drive_planos_id as string;
      }
      const p = await meta(id!);
      if (!p.ok || p.d.trashed) throw new Error('la carpeta Planos guardada no existe');
      if (p.d.name !== 'Planos' || p.d.mimeType !== CARPETA) throw new Error('la carpeta guardada no se llama «Planos»');
      if (!(p.d.parents || []).includes(o.drive_carpeta_id)) throw new Error('la carpeta Planos no está dentro de la carpeta de la obra');
      if ((p.d.driveId || null) !== unidad) throw new Error('la carpeta Planos no está en la unidad de BENSOL');
      planos.set(o.id, { id: id! });
    } catch (e) {
      planos.set(o.id, { error: (e as Error).message });
    }
  }

  const ahora = () => new Date().toISOString();
  const avisos: { email: string; obra: string }[] = [];
  const clave2 = (o: unknown, e: unknown) => `${o}|${e}`;
  const porClave = new Map<string, Fila>();
  for (const f of (actual || []) as Fila[]) porClave.set(clave2(f.obra_id, f.empleado_id), f);

  const quitar = async (f: Fila) => {
    if (f.estado === 'otorgado' && f.permiso_id) {
      const r = await g(`/files/${encodeURIComponent(f.carpeta_id)}/permissions/${encodeURIComponent(f.permiso_id)}?supportsAllDrives=true`, { method: 'DELETE' });
      if (!r.ok && r.status !== 404) {
        await w(db.from('obra_drive_permisos').update({ error: 'No se pudo quitar: ' + (r.d.error?.message || r.status), actualizado: ahora() }).eq('id', f.id), 'error al quitar');
        res.errores++;
        return false;
      }
    }
    if (!(await w(db.from('obra_drive_permisos').update({ estado: 'revocado', revocado_en: ahora(), error: null, actualizado: ahora() }).eq('id', f.id), 'revocado'))) return false;
    res.revocados++;
    return true;
  };

  // 1) Sobra: está en la tabla (no revocado) y ya no es deseado
  const deseadas = new Set((deseado || []).map((x) => clave2(x.obra_id, x.empleado_id)));
  for (const f of (actual || []) as Fila[]) {
    if (!deseadas.has(clave2(f.obra_id, f.empleado_id))) await quitar(f);
  }

  // 2) Falta: deseado sin permiso vigente con ese email y esa carpeta
  for (const x of deseado || []) {
    const pl = planos.get(x.obra_id as string)!;
    const previa = porClave.get(clave2(x.obra_id, x.empleado_id));
    if (pl.error) {
      // La carpeta ya no cumple las salvaguardas: fuera el permiso dado (si no se puede quitar, queda con su error)
      if (previa?.estado === 'otorgado' && !(await quitar(previa))) { res.errores++; continue; }
      await w(db.from('obra_drive_permisos').upsert({ obra_id: x.obra_id, empleado_id: x.empleado_id, email: x.email, carpeta_id: previa?.carpeta_id || '-', permiso_id: null, estado: 'error', error: pl.error, actualizado: ahora() }, { onConflict: 'obra_id,empleado_id' }), 'error salvaguarda');
      res.errores++;
      continue;
    }
    if (previa?.estado === 'otorgado' && previa.email === x.email && previa.carpeta_id === pl.id) { res.sin_cambios++; continue; }
    if (previa?.estado === 'otorgado' && !(await quitar(previa))) continue; // email o carpeta cambiados: fuera el viejo
    const r = await g(`/files/${encodeURIComponent(pl.id!)}/permissions?sendNotificationEmail=false&supportsAllDrives=true&fields=id`, {
      method: 'POST', body: JSON.stringify({ role: 'reader', type: 'user', emailAddress: x.email }),
    });
    const base = { obra_id: x.obra_id, empleado_id: x.empleado_id, email: x.email, carpeta_id: pl.id, actualizado: ahora() };
    if (r.ok && r.d.id) {
      if (await w(db.from('obra_drive_permisos').upsert({ ...base, permiso_id: r.d.id, estado: 'otorgado', otorgado_en: ahora(), revocado_en: null, error: null }, { onConflict: 'obra_id,empleado_id' }), 'otorgado')) {
        res.otorgados++;
      } else {
        // Sin registro no hay forma de revocarlo después: se deshace en Drive
        await g(`/files/${encodeURIComponent(pl.id!)}/permissions/${encodeURIComponent(r.d.id)}?supportsAllDrives=true`, { method: 'DELETE' });
      }
      continue;
    }
    const msg = String(r.d.error?.message || r.status);
    // Drive responde 400 o 403 según el caso, con el texto en el idioma de la cuenta
    const sinCuenta = (r.status === 400 || r.status === 403) && /google account|cuenta de google/i.test(msg);
    await w(db.from('obra_drive_permisos').upsert({ ...base, permiso_id: null, estado: sinCuenta ? 'sin_cuenta' : 'error', error: msg.slice(0, 500) }, { onConflict: 'obra_id,empleado_id' }), 'fallo Drive');
    if (sinCuenta) {
      res.sin_cuenta++;
      if (previa?.estado !== 'sin_cuenta') {
        const o = ((obras || []) as Obra[]).find((y) => y.id === x.obra_id);
        avisos.push({ email: x.email, obra: [o?.numero != null ? 'OB-' + String(o.numero).padStart(3, '0') : '', o?.nombre].filter(Boolean).join(' · ') });
      }
    } else {
      res.errores++;
    }
  }

  // 3) Informe: permisos directos en Planos que no gestiona esta función (no se tocan)
  if (informe) {
    const { data: vivos } = await db.from('obra_drive_permisos').select('carpeta_id, permiso_id').eq('estado', 'otorgado');
    const nuestros = new Set((vivos || []).map((v) => v.permiso_id));
    for (const [obraId, pl] of planos) {
      if (!pl.id) continue;
      const r = await g(`/files/${encodeURIComponent(pl.id)}/permissions?supportsAllDrives=true&fields=permissions(id,type,role,emailAddress,permissionDetails(inherited))`);
      for (const p of r.d.permissions || []) {
        const heredado = (p.permissionDetails || []).some((d: { inherited?: boolean }) => d.inherited);
        if (heredado || p.role === 'owner' || nuestros.has(p.id)) continue;
        res.no_gestionados.push({ obra_id: obraId, tipo: p.type, rol: p.role, email: p.emailAddress || null });
      }
    }
  }

  // 4) Aviso a Administración: jefes sin cuenta de Google
  if (avisos.length) {
    const RESEND = Deno.env.get('RESEND_API_KEY') || '';
    const { data: aj } = await db.from('ajustes').select('valor').eq('clave', 'correo_oficina').maybeSingle();
    const para = String(aj?.valor || '').split(/[,;\s]+/).filter((s) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s)).slice(0, 5);
    if (RESEND && para.length) {
      const filas = avisos.map((a) => `<tr><td style="background:#f2f2f2;padding:7px 10px;font-weight:bold">${esc(a.email)}</td><td style="padding:7px 10px;border-bottom:1px solid #e5e5e5">${esc(a.obra)}</td></tr>`).join('');
      const html = `<div style="background:#f2f2f2;padding:24px 12px;font-family:Arial,Helvetica,sans-serif;color:#1a1a1a"><div style="max-width:600px;margin:0 auto;background:#fff">
<div style="padding:22px 26px 16px"><img src="${APP}logo-email.png" alt="BENSOL INGENIERIA SL" style="height:40px;display:block"></div><div style="height:4px;background:#FABF10"></div>
<div style="padding:22px 26px"><div style="font:bold 18px 'Arial Narrow',Arial,sans-serif;text-transform:uppercase;border-bottom:1px solid #1a1a1a;padding-bottom:6px">Planos: jefe sin cuenta de Google</div>
<p style="font-size:14px">No se ha podido dar acceso de lectura a la carpeta «Planos» porque el email no tiene cuenta de Google. Crear o asociar una cuenta de Google a ese email; el acceso se dará solo en la siguiente sincronización.</p>
<table style="width:100%;border-collapse:collapse;font-size:14px">${filas}</table>
<p style="font-size:11px;color:#5c5c5c;margin-top:14px;border-top:1px solid #e5e5e5;padding-top:8px">BENSOL INGENIERIA SL · CIF B56564701</p></div></div></div>`;
      const r = await fetch('https://api.resend.com/emails', {
        method: 'POST', headers: { Authorization: 'Bearer ' + RESEND, 'Content-Type': 'application/json' },
        body: JSON.stringify({ from: 'BENSOL <noreply@bensolic.es>', to: para, reply_to: 'info@bensolic.es', subject: '[BENSOL] Planos: jefe sin cuenta de Google', html }),
      });
      if (!r.ok) console.error('drive-planos-sync: Resend', r.status);
    } else console.error('drive-planos-sync: sin RESEND_API_KEY o sin correo_oficina para el aviso');
  }

  console.log('drive-planos-sync', JSON.stringify({ origen: b.origen || null, obra: soloObra, ...res, no_gestionados: res.no_gestionados.length }));
  return json({ ok: res.errores_bd === 0, ...res, obras_con_error: [...planos].filter(([, p]) => p.error).map(([id, p]) => ({ obra_id: id, error: p.error })) });
});
