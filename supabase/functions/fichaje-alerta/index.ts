// =============================================================================
// BENSOL · Edge Function `fichaje-alerta` (etapa130, tandas en la etapa224)
//
// Correo a Administración cuando un fichaje queda «pendiente de validar»
// (fuera del radio de la obra, sin GPS, fichado por otro…). La llama la base con
// pg_net y la cabecera x-clave (Vault avisos_clave = secreto AVISOS_CLAVE).
// Cuerpo: { avisos: [{ fichaje_id, momento }] } → UN correo con toda la tanda de
// una obra. Se admite también el formato antiguo, { fichaje_id, momento }.
//
// Destinatario: ajustes.fichajes_alerta_correo (uno o varios separados por
// comas); si está vacío, ajustes.correo_oficina. Una sola alerta por momento
// (alerta_entrada_en / alerta_salida_en): se marca antes de enviar, para no
// repetir correos, y se desmarca si el envío falla. Sin datos personales en el asunto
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
  mala_precision: 'Ubicación poco precisa',
  por_otro: 'Fichado por otra persona',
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
  // Formato nuevo (tanda) o antiguo (uno suelto). Sin repetidos y con tope: lo que sobre sale en la tanda siguiente.
  type Aviso = { id: string; salida: boolean };
  const pedidos = (Array.isArray(b.avisos) ? b.avisos : [b]).slice(0, 100) as Record<string, unknown>[];
  const avisos = new Map<string, Aviso>();
  for (const p of pedidos) {
    const id = String(p?.fichaje_id || '').toLowerCase();
    if (!/^[0-9a-f-]{36}$/.test(id)) return json({ error: 'fichaje_id no válido.' }, 400);
    const salida = p.momento === 'salida';
    avisos.set(id + salida, { id, salida });
  }
  if (!avisos.size) return json({ error: 'Sin avisos.' }, 400);

  const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });
  const { data: aj } = await db.from('ajustes').select('clave, valor').in('clave', ['fichajes_alerta_correo', 'correo_oficina']);
  const ajuste = (k: string) => String((aj || []).find((x: { clave: string }) => x.clave === k)?.valor || '');
  const para = (ajuste('fichajes_alerta_correo') || ajuste('correo_oficina')).split(/[,;\s]+/).map((x) => x.trim()).filter(correoOk).slice(0, 5);
  if (!para.length) return json({ error: 'No hay destinatario (ajustes.fichajes_alerta_correo / correo_oficina).' }, 500);

  // Se reservan de golpe los que siguen pendientes y sin avisar: dos llamadas a la vez no mandan dos correos.
  // deno-lint-ignore no-explicit-any
  type Fila = Record<string, any>;
  const filas: { f: Fila; s: boolean }[] = [];
  const marcaDe = (s: boolean) => (s ? 'alerta_salida_en' : 'alerta_entrada_en');
  const soltar = async () => {
    for (const s of [false, true]) {
      const ids = filas.filter((x) => x.s === s).map((x) => x.f.id);
      if (!ids.length) continue;
      const { error } = await db.from('fichajes').update({ [marcaDe(s)]: null }).in('id', ids);
      if (error) console.error('fichaje-alerta: no se pudo desmarcar', error.message);
    }
  };
  for (const s of [false, true]) {
    const ids = [...avisos.values()].filter((x) => x.salida === s).map((x) => x.id);
    if (!ids.length) continue;
    const { data, error } = await db.from('fichajes').update({ [marcaDe(s)]: new Date().toISOString() })
      .in('id', ids).eq('estado', 'pendiente_validar').is(marcaDe(s), null).select('*');
    if (error) { await soltar(); return json({ error: 'No se pudieron leer los fichajes.' }, 500); }
    (data || []).forEach((f: Fila) => filas.push({ f, s }));
  }
  if (!filas.length) return json({ ok: true, omitido: 'ya avisado o ya no está pendiente' });

  const obraDe = (x: { f: Fila; s: boolean }) => (x.s ? x.f.salida_geo_obra_id : x.f.geo_obra_id) || x.f.obra_id;
  const obraId = filas.map(obraDe).find(Boolean);
  const [{ data: emps }, { data: obra }] = await Promise.all([
    db.from('empleados').select('id, nombre, nombre_completo').in('id', [...new Set(filas.map((x) => x.f.empleado_id))]),
    obraId ? db.from('obras').select('nombre, cliente, numero, direccion, lat, lng, radio_m').eq('id', obraId).maybeSingle() : Promise.resolve({ data: null }),
  ]);
  const nombre = (id: string) => { const e = (emps || []).find((x: Fila) => x.id === id); return e?.nombre_completo || e?.nombre || 'Trabajador'; };
  const cuando = (x: { f: Fila; s: boolean }): string => (x.s ? x.f.salida : x.f.entrada);
  filas.sort((a, c) => cuando(a).localeCompare(cuando(c)));

  const n = filas.length;
  const titulo = n === 1 ? 'Fichaje pendiente de validar' : `${n} fichajes pendientes de validar`;
  const nombreObra = obra ? [codigo(obra.numero), obra.nombre || obra.cliente].filter(Boolean).join(' · ') : 'Sin obra de referencia';
  const asunto = `[BENSOL] ${titulo} · ${obra ? codigo(obra.numero) || obra.nombre : 'sin obra'} · ${fecha(cuando(filas[0]))}`;
  const celda = 'padding:7px 10px;border-bottom:1px solid #e5e5e5;vertical-align:top';
  const filaHtml = (x: { f: Fila; s: boolean }) => {
    const { f, s } = x;
    const lat = s ? f.salida_lat : f.lat, lng = s ? f.salida_lng : f.lng, prec = s ? f.salida_precision_m : f.precision_m;
    const motivo = s ? f.salida_geo_motivo : f.geo_motivo;
    const mapa = lat != null && lng != null
      ? `https://www.openstreetmap.org/directions?route=${lat}%2C${lng}${obra?.lat != null ? '%3B' + obra.lat + '%2C' + obra.lng : ''}#map=16/${lat}/${lng}`
      : '';
    return `<tr><td style="${celda}"><b>${esc(nombre(f.empleado_id))}</b><br>${s ? 'Salida' : 'Entrada'} · ${esc(hora(cuando(x)))}${(s ? f.salida_diferida : f.diferido) ? '<br>(hecho sin conexión, subido después)' : ''}</td>` +
      `<td style="${celda}">${esc(MOTIVO[motivo] || motivo || '—')}<br>${esc(dist(s ? f.salida_distancia_m : f.distancia_m))}${prec != null ? ' (± ' + esc(prec) + ' m)' : ''}${mapa ? ` · <a href="${mapa}" style="color:#1a1a1a">mapa</a>` : ''}</td></tr>`;
  };
  const html = `<div style="background:#f2f2f2;padding:24px 12px;font-family:Arial,Helvetica,sans-serif;color:#1a1a1a">
  <div style="max-width:600px;margin:0 auto;background:#fff">
    <div style="padding:22px 26px 16px"><img src="${APP}logo-email.png" alt="BENSOL INGENIERIA SL" style="height:40px;display:block"></div>
    <div style="height:4px;background:#FABF10"></div>
    <div style="padding:22px 26px">
      <div style="font:bold 18px 'Arial Narrow',Arial,sans-serif;text-transform:uppercase;letter-spacing:.5px;border-bottom:1px solid #1a1a1a;padding-bottom:6px">${esc(titulo)}</div>
      <p style="margin:14px 0 0;font-size:14px"><b>Obra:</b> ${esc(nombreObra + (obra?.direccion ? ' — ' + obra.direccion : ''))}${obra ? ' (radio ' + esc(obra.radio_m) + ' m)' : ''}</p>
      <table style="width:100%;border-collapse:collapse;margin-top:14px;font-size:14px">
        <tr><th align="left" style="background:#f2f2f2;padding:7px 10px">Trabajador</th><th align="left" style="background:#f2f2f2;padding:7px 10px">Motivo y distancia</th></tr>
        ${filas.map(filaHtml).join('')}
      </table>
      <p style="margin:18px 0 0"><a href="${APP}#control-horario" style="display:inline-block;background:#FABF10;color:#1a1a1a;padding:11px 18px;text-decoration:none;font-weight:bold;border-radius:2px">Validar o rechazar en la app</a></p>
      <p style="font-size:12px;color:#5c5c5c;margin-top:18px">Los fichajes se han guardado igualmente. Validar o rechazar queda registrado con quién y cuándo; el fichaje original no se borra.</p>
      <p style="font-size:11px;color:#5c5c5c;margin-top:14px;border-top:1px solid #e5e5e5;padding-top:8px">BENSOL INGENIERIA SL · CIF B56564701</p>
    </div>
  </div></div>`;

  let r: Response;
  try {
    r = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + RESEND, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: DE, to: para, reply_to: 'info@bensolic.es', subject: asunto, html }),
    });
  } catch (e) {
    await soltar();
    console.error('fichaje-alerta: Resend sin respuesta', e instanceof Error ? e.message : e);
    return json({ error: 'No se pudo enviar el correo.' }, 502);
  }
  if (!r.ok) {
    await soltar();
    const e = await r.json().catch(() => ({}));
    console.error('fichaje-alerta: Resend', r.status, e?.message);
    return json({ error: 'No se pudo enviar el correo: ' + (e?.message || r.status) }, 502);
  }
  return json({ ok: true, fichajes: n });
});
