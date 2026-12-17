// =============================================================================
// BENSOL · Edge Function `entrar` (etapa186) · INF-006
//
// Entrada por PIN sin que la app conozca el email del empleado. Cuerpo:
// { empleado_id, pin, marca? }. Busca el email con service role (cuenta de
// Auth vinculada por empleados.user_id; si no hay, empleados.email), hace el
// login por contraseña en el servidor y devuelve la sesión para
// supabase.auth.setSession en la app.
//
// Límite (tabla public.login_intentos, solo service_role): 5 fallos por
// empleado o 20 por IP en 15 min → 429. El error no distingue si el empleado
// existe, está de baja o es de otra marca.
//
// SECRETOS: los de serie (SUPABASE_URL, SUPABASE_ANON_KEY,
// SUPABASE_SERVICE_ROLE_KEY). DESPLIEGUE: verify_jwt false.
// =============================================================================

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.0';

const VENTANA_MIN = 15, MAX_EMP = 5, MAX_IP = 20;
const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (c: unknown, s = 200) => new Response(JSON.stringify(c), { status: s, headers: { ...CORS, 'Content-Type': 'application/json' } });
const MAL = () => json({ error: 'PIN incorrecto.' }, 401);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return json({ error: 'Método no permitido.' }, 405);

  let body: { empleado_id?: string; pin?: string; marca?: string };
  try { body = await req.json(); } catch { return json({ error: 'Petición no válida.' }, 400); }
  const empId = String(body.empleado_id || '');
  const pin = String(body.pin || '').trim();
  const marca = String(body.marca || 'BENSOL');
  if (!UUID.test(empId) || !/^\d{4}$/.test(pin)) return MAL();

  const URL_SB = Deno.env.get('SUPABASE_URL')!;
  const ANON = Deno.env.get('SUPABASE_ANON_KEY')!;
  const sb = createClient(URL_SB, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });
  const ip = (req.headers.get('x-forwarded-for') || '').split(',')[0].trim() || 'desconocida';

  // ¿Bloqueado? Fallos recientes por empleado y por IP.
  const desde = new Date(Date.now() - VENTANA_MIN * 60000).toISOString();
  const [porEmp, porIp] = await Promise.all([
    sb.from('login_intentos').select('id', { count: 'exact', head: true }).eq('empleado_id', empId).eq('ok', false).gte('creado_en', desde),
    sb.from('login_intentos').select('id', { count: 'exact', head: true }).eq('ip', ip).eq('ok', false).gte('creado_en', desde),
  ]);
  if (porEmp.error || porIp.error) return json({ error: 'No se pudo entrar. Prueba otra vez.' }, 500);
  if ((porEmp.count || 0) >= MAX_EMP || (porIp.count || 0) >= MAX_IP) {
    return json({ error: `Demasiados intentos. Espera ${VENTANA_MIN} minutos.` }, 429);
  }
  const anotar = (ok: boolean) => sb.from('login_intentos').insert({ empleado_id: empId, ip, ok });

  // Email de la cuenta: el de Auth (el de verdad) y, si no hay cuenta vinculada, el de la ficha.
  const { data: emp } = await sb.from('empleados').select('user_id, email, activo, rol, marca').eq('id', empId).maybeSingle();
  let email = '';
  if (emp && emp.activo !== false && emp.rol !== 'admin' && emp.marca === marca) {
    if (emp.user_id) {
      const { data } = await sb.auth.admin.getUserById(emp.user_id);
      email = data?.user?.email || '';
    }
    email = (email || emp.email || '').trim().toLowerCase();
  }
  if (!email) { await anotar(false); return MAL(); }

  const r = await fetch(`${URL_SB}/auth/v1/token?grant_type=password`, {
    method: 'POST',
    headers: { apikey: ANON, 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password: pin + 'bensol' }),
  });
  const s = await r.json().catch(() => ({}));
  if (!r.ok || !s.access_token) {
    await anotar(false);
    if (r.status === 400 || r.status === 401) return MAL();
    console.error('entrar: auth', r.status, s?.error_code || s?.msg || '');
    return json({ error: 'No se pudo entrar. Prueba otra vez.' }, 502);
  }
  await anotar(true);
  // Entrar bien pone a cero los fallos de ese empleado; lo de más de un día sobra.
  await sb.from('login_intentos').delete().eq('empleado_id', empId).eq('ok', false);
  await sb.from('login_intentos').delete().lt('creado_en', new Date(Date.now() - 86400000).toISOString());
  return json({ access_token: s.access_token, refresh_token: s.refresh_token });
});
