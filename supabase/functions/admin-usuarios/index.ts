// =============================================================================
// BENSOL · Edge Function `admin-usuarios`
//
// Deja que la cuenta de Administración cambie el PIN de cualquier persona y dé
// de alta el acceso de un empleado nuevo, SIN que la clave maestra
// (service_role) salga nunca de Supabase.
//
// Cómo funciona la seguridad, de fuera hacia dentro:
//   1. Aquí se comprueba QUIÉN es el JWT que llega y que su fila en `empleados`
//      tiene rol = 'admin'. Un operario con sesión válida se queda aquí.
//   2. Solo entonces se usa la clave service_role, que Supabase inyecta como
//      variable de entorno.
//
// El PIN de los empleados se guarda como huella en el servidor
// (public.entrar_pin_guardar, etapa203) y se comprueba en la Edge `entrar`.
// DESPLIEGUE: verify_jwt false.
// =============================================================================

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.0';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const json = (cuerpo: unknown, status = 200) =>
  new Response(JSON.stringify(cuerpo), {
    status,
    headers: { ...CORS, 'Content-Type': 'application/json' },
  });

const pinValido = (pin: unknown) => typeof pin === 'string' && /^\d{4}$/.test(pin.trim());
// Contraseña interna de Auth: aleatoria y sin guardar (la cuenta entra por `entrar`).
const claveAleatoria = () => btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32))));

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return json({ error: 'Método no permitido.' }, 405);

  const URL_SB = Deno.env.get('SUPABASE_URL')!;
  const ANON = Deno.env.get('SUPABASE_ANON_KEY')!;
  const SERVICE = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;

  const autorizacion = req.headers.get('Authorization') || '';
  if (!autorizacion) return json({ error: 'Falta la sesión.' }, 401);

  // --- 1 · quién llama -------------------------------------------------------
  const comoUsuario = createClient(URL_SB, ANON, {
    global: { headers: { Authorization: autorizacion } },
  });
  const { data: { user }, error: errUser } = await comoUsuario.auth.getUser();
  if (errUser || !user) return json({ error: 'Sesión no válida.' }, 401);

  // --- 2 · ¿es Administración? ----------------------------------------------
  // es_admin() con la sesión de quien llama: respeta el segundo paso si se exige.
  const { data: esAdmin } = await comoUsuario.rpc('es_admin');
  if (esAdmin !== true) return json({ error: 'Solo Administración puede hacer esto.' }, 403);
  const admin = createClient(URL_SB, SERVICE, { auth: { persistSession: false } });

  // --- 3 · qué hay que hacer -------------------------------------------------
  let cuerpo: Record<string, unknown>;
  try { cuerpo = await req.json(); } catch { return json({ error: 'Petición mal formada.' }, 400); }
  const accion = String(cuerpo.accion || '');
  const pin = cuerpo.pin;

  if (!pinValido(pin)) return json({ error: 'El PIN son 4 números.' }, 400);

  // Cambiar el PIN de una persona que ya tiene acceso: misma regla que la RPC.
  if (accion === 'cambiar_pin') {
    const empleadoId = String(cuerpo.empleado_id || '');
    if (!empleadoId) return json({ error: 'Falta el empleado.' }, 400);
    const { data, error } = await comoUsuario.rpc('admin_cambiar_pin', { p_empleado: empleadoId, p_pin: String(pin).trim() });
    if (error) return json({ error: error.message }, 400);
    return json({ ok: true, nombre: data });
  }

  // Crear el acceso de un empleado que ya tiene perfil pero no puede entrar.
  if (accion === 'crear_acceso') {
    const empleadoId = String(cuerpo.empleado_id || '');
    if (!empleadoId) return json({ error: 'Falta el empleado.' }, 400);

    const { data: emp } = await admin
      .from('empleados').select('id, nombre, user_id, email, rol')
      .eq('id', empleadoId).maybeSingle();
    // Solo empleados de una marca de quien llama (RLS por marca con su sesión).
    const { data: visible } = await comoUsuario.from('empleados').select('id').eq('id', empleadoId).maybeSingle();
    if (!emp || !visible) return json({ error: 'Ese empleado no existe.' }, 404);
    if (emp.user_id) {
      return json({ error: 'Esa persona ya tiene acceso. Usa "cambiar PIN".' }, 409);
    }
    if (emp.rol === 'admin') return json({ error: 'El acceso de Administración no se crea con PIN.' }, 400);
    const email = String(cuerpo.email || emp.email || '').trim().toLowerCase();
    if (!email) return json({ error: 'Falta el email de acceso.' }, 400);

    const { data: creado, error } = await admin.auth.admin.createUser({
      email,
      password: claveAleatoria(),
      email_confirm: true,
    });
    if (error || !creado?.user) return json({ error: error?.message || 'No se pudo crear el acceso.' }, 400);

    // Vincular el usuario de Auth con el perfil, y guardar el email si faltaba.
    const { error: errLink } = await admin
      .from('empleados')
      .update({ user_id: creado.user.id, email })
      .eq('id', emp.id);
    const { error: errPin } = errLink ? { error: null } : await admin.rpc('entrar_pin_guardar', { p_empleado: emp.id, p_pin: String(pin).trim() });
    if (errLink || errPin) {
      // Se deshace para no dejar un acceso a medias que nadie ve desde la app.
      if (!errLink) await admin.from('empleados').update({ user_id: null }).eq('id', emp.id);
      await admin.auth.admin.deleteUser(creado.user.id);
      return json({ error: 'No se pudo completar el acceso: ' + (errLink || errPin)!.message }, 400);
    }
    return json({ ok: true, nombre: emp.nombre, email });
  }

  return json({ error: 'Acción desconocida.' }, 400);
});
