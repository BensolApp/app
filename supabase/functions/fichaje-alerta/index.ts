// =============================================================================
// BENSOL · Edge Function `fichaje-alerta` (etapa130) · desplegada 11-12-2026
//
// Correo a Administración cuando un fichaje queda «pendiente de validar»
// (fuera del radio de la obra, sin GPS o sin obra con ubicación). La llama el
// trigger trg_fichajes_z_alerta con pg_net y la cabecera x-clave (Vault
// avisos_clave = secreto AVISOS_CLAVE). Cuerpo: { fichaje_id, momento }.
//
// Destinatario: ajustes.fichajes_alerta_correo (uno o varios separados por
// comas); si está vacío, ajustes.correo_oficina. Una sola alerta por momento
// (alerta_entrada_en / alerta_salida_en). Sin datos personales en el asunto
// más allá del nombre corto del trabajador.
//
// SECRETOS: RESEND_API_KEY, AVISOS_CLAVE. DESPLIEGUE: verify_jwt false.
// =============================================================================

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.0';

const ZONA = 'Europe/Madrid';
const APP = 'https://app.bensolic.es/';
const DE = 'BENSOL <noreply@bensolic.es>';
const MOTIVO: Record<string, string> = {
  fuera_radio: 'Fuera del radio de la obra',
  sin_gps: 'Sin ubicación (GPS apagado, permiso denegado o sin señal)',
  sin_obra: 'Sin obra con ubicación con la que comparar (no planificado o la obra no tiene punto)',
  sin_conexion: 'Fichado sin conexión (dentro del radio; se revisa siempre)',
};

const json = (c: unknown, s = 200) => new Response(JSON.stringify(c), { status: s, headers: { 'Content-Type': 'application/json' } });
const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (t) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[t]!));
const hora = (iso: string) => new Date(iso).toLocaleString('es-ES', { timeZone: ZONA, day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
const fecha = (iso: string) => new Date(iso).toLocaleDateString('es-ES', { timeZone: ZONA, day: '2-digit', month: '2-digit', year: 'numeric' });
const dist = (m: number | null) => (m == null ? '—' : m >= 1000 ? (m / 1000).toLocaleString('es-ES', { maximumFractionDigits: 1 }) + ' km' : m + ' m');
const codigo = (n: number | null) => (n == null ? '' : 'OB-' + String(n).padStart(3, '0'));
const correoOk = (s: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s);

function igualSeguro(a: string, b: string) {
  const x = new TextEncoder().encode(a), y = new TextEncoder().encode(b);
  if (!x.length || x.length !== y.length) return false;
  let d = 0;
  for (let i = 0; i < x.length; i++) d |= x[i] ^ y[i];
  return d === 0;
}

Deno.serve(async (req) => {
  if (req.method !== 'POST') return json({ error: 'Método no permitido.' }, 405);
  const CLAVE = Deno.env.get('AVISOS_CLAVE') || '';
  if (!CLAVE || !igualSeguro(req.headers.get('x-clave') || '', CLAVE)) return json({ error: 'Clave no válida.' }, 401);
  const RESEND = Deno.env.get('RESEND_API_KEY') || '';
  if (!RESEND) return json({ error: 'Falta RESEND_API_KEY.' }, 500);

  let b: Record<string, unknown> = {};
  try { b = await req.json(); } catch { /* vacío */ }
  const id = String(b.fichaje_id || '');
  const momento = b.momento === 'salida' ? 'salida' : 'entrada';
  if (!/^[0-9a-f-]{36}$/i.test(id)) return json({ error: 'fichaje_id no válido.' }, 400);

  const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });
  const { data: f, error } = await db.from('fichajes').select('*').eq('id', id).maybeSingle();
  if (error || !f) return json({ error: 'Fichaje no encontrado.' }, 404);
  if (f.estado !== 'pendiente_validar') return json({ ok: true, omitido: 'ya no está pendiente' });
  const marca = momento === 'salida' ? 'alerta_salida_en' : 'alerta_entrada_en';
  if (f[marca]) return json({ ok: true, omitido: 'ya avisado' });

  const s = momento === 'salida';
  const lat = s ? f.salida_lat : f.lat, lng = s ? f.salida_lng : f.lng;
  const obraId = s ? f.salida_geo_obra_id : f.geo_obra_id;
  const motivo = s ? f.salida_geo_motivo : f.geo_motivo;
  const cuando = s ? f.salida : f.entrada;
  const diferido = s ? f.salida_diferida : f.diferido;

  const [{ data: emp }, { data: obra }, { data: aj }] = await Promise.all([
    db.from('empleados').select('nombre, nombre_completo').eq('id', f.empleado_id).maybeSingle(),
    obraId ? db.from('obras').select('nombre, cliente, numero, direccion, poblacion, lat, lng, radio_m').eq('id', obraId).maybeSingle() : Promise.resolve({ data: null }),
    db.from('ajustes').select('clave, valor').in('clave', ['fichajes_alerta_correo', 'correo_oficina']),
  ]);
  const ajuste = (k: string) => String((aj || []).find((x: { clave: string }) => x.clave === k)?.valor || '');
  const para = (ajuste('fichajes_alerta_correo') || ajuste('correo_oficina')).split(/[,;\s]+/).map((x) => x.trim()).filter(correoOk).slice(0, 5);
  if (!para.length) return json({ error: 'No hay destinatario (ajustes.fichajes_alerta_correo / correo_oficina).' }, 500);

  const nombre = emp?.nombre_completo || emp?.nombre || 'Trabajador';
  const nombreObra = obra ? [codigo(obra.numero), obra.nombre || obra.cliente].filter(Boolean).join(' · ') : 'Sin obra de referencia';
  const mapa = lat != null && lng != null
    ? `https://www.openstreetmap.org/directions?route=${lat}%2C${lng}${obra?.lat != null ? '%3B' + obra.lat + '%2C' + obra.lng : ''}#map=16/${lat}/${lng}`
    : '';
  const asunto = `[BENSOL] Fichaje pendiente de validar · ${obra ? codigo(obra.numero) || obra.nombre : 'sin obra'} · ${fecha(cuando)}`;
  const filas: [string, string][] = [
    ['Trabajador', nombre],
    ['Fichaje', (s ? 'Salida' : 'Entrada') + ' · ' + hora(cuando) + (diferido ? ' (hecho sin conexión, subido después)' : '')],
    ['Obra', nombreObra + (obra?.direccion ? ' — ' + obra.direccion : '')],
    ['Motivo', MOTIVO[motivo] || motivo || '—'],
    ['Distancia', dist(s ? f.salida_distancia_m : f.distancia_m) + (obra ? ' (radio ' + obra.radio_m + ' m)' : '')],
    ['Precisión GPS', (s ? f.salida_precision_m : f.precision_m) != null ? '± ' + (s ? f.salida_precision_m : f.precision_m) + ' m' : '—'],
  ];
  const html = `<div style="background:#f2f2f2;padding:24px 12px;font-family:Arial,Helvetica,sans-serif;color:#1a1a1a">
  <div style="max-width:600px;margin:0 auto;background:#fff">
    <div style="padding:22px 26px 16px"><img src="${APP}logo-email.png" alt="BENSOL INGENIERIA SL" style="height:40px;display:block"></div>
    <div style="height:4px;background:#FABF10"></div>
    <div style="padding:22px 26px">
      <div style="font:bold 18px 'Arial Narrow',Arial,sans-serif;text-transform:uppercase;letter-spacing:.5px;border-bottom:1px solid #1a1a1a;padding-bottom:6px">Fichaje pendiente de validar</div>
      <table style="width:100%;border-collapse:collapse;margin-top:14px;font-size:14px">
        ${filas.map(([k, v]) => `<tr><td style="background:#f2f2f2;padding:7px 10px;width:130px;font-weight:bold">${esc(k)}</td><td style="padding:7px 10px;border-bottom:1px solid #e5e5e5">${esc(v)}</td></tr>`).join('')}
      </table>
      ${mapa ? `<p style="margin:18px 0 0"><a href="${mapa}" style="color:#1a1a1a;font-weight:bold">Ver el punto en el mapa</a></p>` : ''}
      <p style="margin:18px 0 0"><a href="${APP}#control-horario" style="display:inline-block;background:#FABF10;color:#1a1a1a;padding:11px 18px;text-decoration:none;font-weight:bold;border-radius:2px">Validar o rechazar en la app</a></p>
      <p style="font-size:12px;color:#5c5c5c;margin-top:18px">El fichaje se ha guardado igualmente. Validarlo o rechazarlo queda registrado con quién y cuándo; el fichaje original no se borra.</p>
      <p style="font-size:11px;color:#5c5c5c;margin-top:14px;border-top:1px solid #e5e5e5;padding-top:8px">BENSOL INGENIERIA SL · CIF B56564701</p>
    </div>
  </div></div>`;

  const r = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + RESEND, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from: DE, to: para, reply_to: 'info@bensolic.es', subject: asunto, html }),
  });
  if (!r.ok) {
    const e = await r.json().catch(() => ({}));
    console.error('fichaje-alerta: Resend', r.status, e?.message);
    return json({ error: 'No se pudo enviar el correo: ' + (e?.message || r.status) }, 502);
  }
  await db.from('fichajes').update({ [marca]: new Date().toISOString() }).eq('id', id);
  return json({ ok: true });
});
