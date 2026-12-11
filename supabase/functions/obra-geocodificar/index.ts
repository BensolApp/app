// =============================================================================
// BENSOL · Edge Function `obra-geocodificar` (etapa129) · desplegada 11-12-2026
//
// Pone el punto de una obra a partir de su dirección y población con
// Nominatim (OpenStreetMap): sin clave ni coste. Política de uso de
// Nominatim: como mucho 1 petición por segundo y un User-Agent propio; aquí
// se llama solo al crear o cambiar la dirección de una obra, o cuando
// Administración pulsa «Buscar desde la dirección».
//
// QUIÉN: sesión de la app (Authorization: Bearer <jwt>) con rol que puede
// editar obras (admin, jefe, presupuestos). Cuerpo: { obra_id, forzar? }.
//   · Sin forzar: solo si la obra no tiene punto y no es 'manual' (escribe con
//     service_role; el trigger obras_geo_guardia nunca pisa un punto manual).
//   · forzar (solo admin): vuelve a geocodificar aunque haya punto o sea manual.
// Devuelve { ok, lat, lng, encontrado, direccion_osm }.
//
// SECRETOS: ninguno propio. DESPLIEGUE: verify_jwt false.
// =============================================================================

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.0';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (c: unknown, s = 200) => new Response(JSON.stringify(c), { status: s, headers: { ...CORS, 'Content-Type': 'application/json' } });
const ROLES = ['admin', 'jefe', 'presupuestos'];

async function buscar(q: string) {
  const url = 'https://nominatim.openstreetmap.org/search?' + new URLSearchParams({
    q, format: 'jsonv2', limit: '1', countrycodes: 'es', 'accept-language': 'es',
  });
  const r = await fetch(url, { headers: { 'User-Agent': 'BENSOL-ControlObra/1.0 (+https://app.bensolic.es)' } });
  if (!r.ok) throw new Error('Nominatim ' + r.status);
  const a = await r.json();
  return Array.isArray(a) && a.length ? { lat: Number(a[0].lat), lng: Number(a[0].lon), nombre: String(a[0].display_name || '') } : null;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return json({ error: 'Método no permitido.' }, 405);
  const autorizacion = req.headers.get('Authorization') || '';
  if (!autorizacion) return json({ error: 'Falta la sesión.' }, 401);
  const comoUsuario = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, { global: { headers: { Authorization: autorizacion } } });
  const { data: { user } } = await comoUsuario.auth.getUser();
  if (!user) return json({ error: 'Sesión no válida.' }, 401);
  const { data: yo } = await comoUsuario.from('empleados').select('id, rol, activo').eq('user_id', user.id).maybeSingle();
  if (!yo || yo.activo === false || !ROLES.includes(yo.rol)) return json({ error: 'Sin permiso.' }, 403);

  let b: Record<string, unknown> = {};
  try { b = await req.json(); } catch { /* vacío */ }
  const obraId = String(b.obra_id || '');
  const forzar = !!b.forzar && yo.rol === 'admin';
  if (!/^[0-9a-f-]{36}$/i.test(obraId)) return json({ error: 'obra_id no válido.' }, 400);

  // Leer como el usuario: si no ve la obra (RLS ve_obra), no la toca.
  const { data: o } = await comoUsuario.from('obras').select('id, direccion, poblacion, lat, lng, geo_origen').eq('id', obraId).maybeSingle();
  if (!o) return json({ error: 'Obra no encontrada.' }, 404);
  if (!forzar && (o.lat != null || o.geo_origen === 'manual')) return json({ ok: true, lat: o.lat, lng: o.lng, encontrado: o.lat != null, omitido: true });
  const dir = String(o.direccion || '').trim(), pob = String(o.poblacion || '').trim();
  if (!dir && !pob) return json({ ok: true, encontrado: false, error: 'La obra no tiene dirección.' });

  let r = null;
  try {
    r = await buscar([dir, pob, 'España'].filter(Boolean).join(', '));
    if (!r && dir && pob) { await new Promise((ok) => setTimeout(ok, 1100)); r = await buscar(pob + ', España'); }
  } catch (e) {
    console.error('obra-geocodificar', (e as Error).message);
    return json({ error: 'El servicio de mapas no responde. Pon el punto a mano en el mapa.' }, 502);
  }
  if (!r) return json({ ok: true, encontrado: false });

  // forzar (admin): como el usuario, así el trigger deja cambiar un punto manual.
  const cliente = forzar ? comoUsuario
    : createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });
  const { error } = await cliente.from('obras').update({ lat: r.lat, lng: r.lng, geo_origen: 'auto' }).eq('id', obraId);
  if (error) return json({ error: error.message }, 500);
  return json({ ok: true, encontrado: true, lat: r.lat, lng: r.lng, direccion_osm: r.nombre });
});
