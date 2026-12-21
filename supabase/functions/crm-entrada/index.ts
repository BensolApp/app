// Marès Fachadas · CRM: entradas externas (MAR-SIS-MEM-001 §3 A2 Famulor y A3 correo de info@; iteración I4).
// verify_jwt false: la autentica la cabecera x-crm-key, comparada en tiempo constante con el secreto CRM_ENTRADA_KEY.
// POST JSON de hasta 64 KB. La fuente va en el cuerpo ("fuente") o en la URL (?fuente=famulor | ?fuente=email).
// Toda la lógica (marca MARES, dedupe, idempotencia por externo_id, exclusiones RGPD) está en SQL:
// private.crm_entrada(jsonb) (etapa196), llamada por public.crm_entrada(jsonb), que solo puede ejecutar service_role.
//
// fuente=famulor (fin de llamada). Formato propio (recomendado, se configura en Famulor con variables):
//   { call_id, nombre, telefono, email, direccion, municipio, resumen, grabacion_url, resultado }
//   También se aceptan los nombres habituales del webhook de Famulor: id / call.id, customer_phone, summary,
//   recording_url, status, y extracted_variables / variables { nombre|name, telefono|phone, direccion|address,
//   municipio|city, email }. No se usan phone_number / from / to: según la dirección de la llamada pueden ser el
//   número de Marès y juntarían a todos los clientes en una sola oportunidad.
// fuente=email: { from, nombre, asunto, cuerpo, message_id }  (cuerpo se recorta a 4.000 caracteres)
// Respuesta: { estado: nueva | actividad | repetida | excluido | excluido_sin_ficha, codigo? }. Sin datos personales en logs.
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.0';

const MAX = 64 * 1024;
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { 'Content-Type': 'application/json' } });
function mismaClave(a: string, b: string) {
  const x = new TextEncoder().encode(a), y = new TextEncoder().encode(b);
  let dif = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i++) dif |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return dif === 0;
}
const txt = (v: unknown, n = 300) => (typeof v === 'string' || typeof v === 'number' ? String(v).trim().slice(0, n) : '');
const primero = (...v: unknown[]) => { for (const x of v) { const t = txt(x, 4000); if (t) return t; } return ''; };
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : {});

// Lee el cuerpo con tope de tamaño (aunque no venga Content-Length o mienta)
async function leerCuerpo(req: Request): Promise<Uint8Array | null> {
  if (!req.body) return new Uint8Array();
  const r = req.body.getReader(); const partes: Uint8Array[] = []; let n = 0;
  for (;;) {
    const { done, value } = await r.read();
    if (done) break;
    n += value.length;
    if (n > MAX) { await r.cancel(); return null; }
    partes.push(value);
  }
  const out = new Uint8Array(n); let o = 0;
  for (const p of partes) { out.set(p, o); o += p.length; }
  return out;
}

function famulor(b: Record<string, unknown>) {
  const d = obj(b.data), call = obj(b.call ?? d.call);
  const v = { ...obj(d.extracted_variables ?? d.variables), ...obj(b.extracted_variables ?? b.variables) };
  const resumen = primero(b.resumen, b.summary, b.call_summary, d.summary, call.summary);
  const url = primero(b.grabacion_url, b.recording_url, d.recording_url, call.recording_url);
  const resultado = primero(b.resultado, b.status, b.outcome, d.status, call.status);
  return {
    fuente: 'famulor',
    externo_id: primero(b.call_id, d.call_id, call.id, b.id),
    nombre: primero(b.nombre, v.nombre, v.name, b.customer_name),
    telefono: primero(b.telefono, v.telefono, v.phone, b.customer_phone, d.customer_phone, call.customer_phone),
    email: primero(b.email, v.email),
    direccion: primero(b.direccion, v.direccion, v.address),
    municipio: primero(b.municipio, v.municipio, v.city),
    titulo: primero(v.lesion, v.motivo),
    texto: [resultado && `Resultado: ${resultado}`, resumen, url && `Grabación: ${url}`].filter(Boolean).join('\n').slice(0, 4000),
  };
}

function correo(b: Record<string, unknown>) {
  const from = txt(b.from, 500);
  const m = from.match(/<([^<>\s]+@[^<>\s]+)>/) || from.match(/([^\s<>"]+@[^\s<>"]+)/);
  const nombre = primero(b.nombre, from.replace(/<[^>]*>/, '').replace(/"/g, '').trim());
  return {
    fuente: 'email',
    externo_id: txt(b.message_id, 300),
    nombre: nombre.includes('@') ? '' : nombre.slice(0, 200),
    email: m ? m[1] : '',
    telefono: '',
    titulo: txt(b.asunto, 200),
    texto: txt(b.cuerpo, 4000),
  };
}

Deno.serve(async (req) => {
  if (req.method !== 'POST') return json({ error: 'Método no permitido.' }, 405);
  const CLAVE = Deno.env.get('CRM_ENTRADA_KEY') || '';
  if (CLAVE.length < 32) return json({ error: 'Servicio sin configurar.' }, 500);
  if (!mismaClave(req.headers.get('x-crm-key') || '', CLAVE)) return json({ error: 'No autorizado.' }, 401);
  if (Number(req.headers.get('content-length') || 0) > MAX) return json({ error: 'Demasiado grande (máximo 64 KB).' }, 413);
  const bruto = await leerCuerpo(req);
  if (!bruto) return json({ error: 'Demasiado grande (máximo 64 KB).' }, 413);
  let b: Record<string, unknown>;
  try { b = obj(JSON.parse(new TextDecoder().decode(bruto))); } catch { return json({ error: 'JSON no válido.' }, 400); }
  const fuente = txt(b.fuente, 20) || new URL(req.url).searchParams.get('fuente') || '';
  if (!['famulor', 'email'].includes(fuente)) return json({ error: 'fuente debe ser famulor o email.' }, 400);
  const p = fuente === 'famulor' ? famulor(b) : correo(b);
  if (!p.externo_id) return json({ error: fuente === 'famulor' ? 'Falta call_id.' : 'Falta message_id.' }, 400);

  const sb = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });
  const { data, error } = await sb.rpc('crm_entrada', { p });
  if (error) {
    const malo = error.code === '22023';
    console.error(JSON.stringify({ fn: 'crm-entrada', fuente, error: error.code, msg: malo ? error.message : 'error interno' }));
    return json({ error: malo ? error.message.replace(/^crm_entrada: /, '') : 'Error interno.' }, malo ? 400 : 500);
  }
  const r = obj(data);
  console.log(JSON.stringify({ fn: 'crm-entrada', fuente, estado: r.estado, codigo: r.codigo ?? null }));
  return json({ estado: r.estado, codigo: r.codigo ?? null });
});
