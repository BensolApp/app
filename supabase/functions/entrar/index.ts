// =============================================================================
// BENSOL · Edge Function `entrar` (etapa186, etapa203)
//
// Entrada de empleados por PIN. Cuerpo: { empleado_id | email, pin, marca?,
// captcha_token? }. El PIN se comprueba en la base (public.entrar_pin_comprobar,
// solo service_role; etapa203-204) y la sesión se crea aquí (enlace de un solo
// uso generado con service role y verificado al momento). Devuelve
// { access_token, refresh_token } para supabase.auth.setSession.
//
// Cambio de PIN propio: { accion: 'cambiar_pin', pin, pin_nuevo } con la
// sesión en Authorization. La cuenta de Administración no entra por aquí.
//
// Límite (tabla public.login_intentos, solo service_role): 5 fallos por
// empleado o 20 por IP en 15 min, o 20 por empleado en 24 h → 429. El error no
// distingue si el empleado existe, está de baja o es de otra marca.
//
// SECRETOS: los de serie (SUPABASE_URL, SUPABASE_ANON_KEY,
// SUPABASE_SERVICE_ROLE_KEY) y, opcional, TURNSTILE_SECRET (si está, se exige
// captcha_token). DESPLIEGUE: verify_jwt false.
// =============================================================================

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.0';

const VENTANA_MIN = 15, MAX_EMP = 5, MAX_IP = 20, MAX_EMP_DIA = 20;
const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (c: unknown, s = 200) => new Response(JSON.stringify(c), { status: s, headers: { ...CORS, 'Content-Type': 'application/json' } });
const MAL = () => json({ error: 'PIN incorrecto.' }, 401);
const REINTENTAR = () => json({ error: 'No se pudo entrar. Prueba otra vez.' }, 500);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PIN = /^\d{4}$/;

const URL_SB = Deno.env.get('SUPABASE_URL')!;
const ANON = Deno.env.get('SUPABASE_ANON_KEY')!;
const TURNSTILE = Deno.env.get('TURNSTILE_SECRET') || '';
const sb = createClient(URL_SB, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false, autoRefreshToken: false } });

type Emp = { id: string; user_id: string | null; activo: boolean | null; rol: string | null; marca: string | null };

async function captchaValido(token: string, ip: string) {
  if (!TURNSTILE) return true;
  if (!token) return false;
  const f = new FormData();
  f.append('secret', TURNSTILE); f.append('response', token);
  if (ip !== 'desconocida') f.append('remoteip', ip);
  try {
    const r = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', { method: 'POST', body: f });
    const d = await r.json();
    return !!d.success;
  } catch { return false; }
}

// ¿Bloqueado? Fallos recientes por empleado (15 min y 24 h) y por IP (15 min).
async function bloqueado(empId: string | null, ip: string): Promise<string | null> {
  const ahora = Date.now();
  const desde = new Date(ahora - VENTANA_MIN * 60000).toISOString();
  const dia = new Date(ahora - 86400000).toISOString();
  const cuenta = (col: string, val: string, d: string) =>
    sb.from('login_intentos').select('id', { count: 'exact', head: true }).eq(col, val).eq('ok', false).gte('creado_en', d);
  const [porIp, porEmp, porEmpDia] = await Promise.all([
    cuenta('ip', ip, desde),
    empId ? cuenta('empleado_id', empId, desde) : Promise.resolve({ count: 0, error: null }),
    empId ? cuenta('empleado_id', empId, dia) : Promise.resolve({ count: 0, error: null }),
  ]);
  if (porIp.error || porEmp.error || porEmpDia.error) return 'error';
  if ((porEmpDia.count || 0) >= MAX_EMP_DIA) return 'Demasiados intentos. Pide a Administración que te cambie el PIN o espera a mañana.';
  if ((porEmp.count || 0) >= MAX_EMP || (porIp.count || 0) >= MAX_IP) return `Demasiados intentos. Espera ${VENTANA_MIN} minutos.`;
  return null;
}
const anotar = (empId: string | null, ip: string, ok: boolean) => sb.from('login_intentos').insert({ empleado_id: empId, ip, ok });

async function emailDe(userId: string) {
  const { data } = await sb.auth.admin.getUserById(userId);
  return (data?.user?.email || '').trim().toLowerCase();
}

// Sesión creada en el servidor, sin contraseña.
async function sesionServidor(email: string) {
  const { data, error } = await sb.auth.admin.generateLink({ type: 'magiclink', email });
  const hash = data?.properties?.hashed_token;
  if (error || !hash) { console.error('entrar: enlace', error?.status || '', error?.code || ''); return null; }
  const anon = createClient(URL_SB, ANON, { auth: { persistSession: false, autoRefreshToken: false } });
  const v = await anon.auth.verifyOtp({ token_hash: hash, type: 'magiclink' });
  if (v.error || !v.data?.session) { console.error('entrar: verificar', v.error?.status || '', v.error?.code || ''); return null; }
  return { access_token: v.data.session.access_token, refresh_token: v.data.session.refresh_token };
}

// Comprueba el PIN de un empleado: 'ok' | 'mal' | 'error'.
async function comprobar(emp: Emp, pin: string) {
  const c = await sb.rpc('entrar_pin_comprobar', { p_empleado: emp.id, p_pin: pin });
  if (c.error) { console.error('entrar: comprobar', c.error.code || ''); return 'error'; }
  return c.data === 'ok' ? 'ok' : 'mal';
}

const vale = (emp: Emp | null, marca: string): emp is Emp =>
  !!emp && emp.activo !== false && emp.rol !== 'admin' && emp.marca === marca && !!emp.user_id;

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return json({ error: 'Método no permitido.' }, 405);

  let body: { empleado_id?: string; email?: string; pin?: string; pin_nuevo?: string; marca?: string; captcha_token?: string; accion?: string };
  try { body = await req.json(); } catch { return json({ error: 'Petición no válida.' }, 400); }
  const pin = String(body.pin || '').trim();
  const marca = String(body.marca || 'BENSOL');
  const captcha = String(body.captcha_token || '');
  const ip = (req.headers.get('x-forwarded-for') || '').split(',')[0].trim() || 'desconocida';
  const cols = 'id, user_id, activo, rol, marca';

  // ---- Cambio de PIN propio (con sesión) ----
  if (body.accion === 'cambiar_pin') {
    const jwt = (req.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
    const { data: u } = jwt ? await sb.auth.getUser(jwt) : { data: { user: null } };
    if (!u?.user) return json({ error: 'No hay sesión abierta.' }, 401);
    const nuevo = String(body.pin_nuevo || '').trim();
    if (!PIN.test(nuevo)) return json({ error: 'El PIN nuevo son 4 números.' }, 400);
    if (!PIN.test(pin)) return json({ error: 'El PIN actual no es correcto.' }, 401);
    if (nuevo === pin) return json({ error: 'El PIN nuevo es igual al actual.' }, 400);
    const { data: emp } = await sb.from('empleados').select(cols).eq('user_id', u.user.id).maybeSingle();
    if (!emp || emp.activo === false || emp.rol === 'admin') return json({ error: 'Esta cuenta no cambia el PIN por aquí.' }, 403);
    const b = await bloqueado(emp.id, ip);
    if (b === 'error') return REINTENTAR();
    if (b) return json({ error: b }, 429);
    const c = await comprobar(emp, pin);
    if (c === 'error') return REINTENTAR();
    if (c === 'mal') { await anotar(emp.id, ip, false); return json({ error: 'El PIN actual no es correcto.' }, 401); }
    const g = await sb.rpc('entrar_pin_guardar', { p_empleado: emp.id, p_pin: nuevo });
    if (g.error) { console.error('entrar: guardar', g.error.code || ''); return REINTENTAR(); }
    return json({ ok: true });
  }

  // ---- Entrada ----
  const empId = String(body.empleado_id || '');
  const email = String(body.email || '').trim().toLowerCase();
  if ((!UUID.test(empId) && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) || !PIN.test(pin)) return MAL();
  if (!(await captchaValido(captcha, ip))) return json({ error: 'No se pudo comprobar que no eres un robot. Prueba otra vez.', captcha: true }, 400);

  const q = sb.from('empleados').select(cols);
  const { data: fila, error: errEmp } = await (UUID.test(empId) ? q.eq('id', empId)
    : q.ilike('email', email.replace(/[\\%_]/g, '\\$&')).eq('marca', marca).order('activo', { ascending: false }).limit(1)).maybeSingle();
  if (errEmp) return REINTENTAR();
  const emp = fila as Emp | null;
  const clave = emp ? emp.id : (UUID.test(empId) ? empId : null);

  const b = await bloqueado(clave, ip);
  if (b === 'error') return REINTENTAR();
  if (b) return json({ error: b }, 429);

  const correo = vale(emp, marca) ? await emailDe(emp.user_id!) : '';
  if (!vale(emp, marca) || !correo) { await anotar(clave, ip, false); return MAL(); }

  const c = await comprobar(emp, pin);
  if (c === 'error') return REINTENTAR();
  if (c === 'mal') { await anotar(emp.id, ip, false); return MAL(); }
  const sesion = await sesionServidor(correo);
  if (!sesion) return json({ error: 'No se pudo entrar. Prueba otra vez.' }, 502);

  await anotar(emp.id, ip, true);
  // Entrar bien quita el bloqueo corto de ese empleado (el de 24 h sigue contando); lo de más de un día sobra.
  await sb.from('login_intentos').delete().eq('empleado_id', emp.id).eq('ok', false).gte('creado_en', new Date(Date.now() - VENTANA_MIN * 60000).toISOString());
  await sb.from('login_intentos').delete().lt('creado_en', new Date(Date.now() - 86400000).toISOString());
  return json(sesion);
});
