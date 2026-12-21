// Marès Fachadas · CRM: resumen diario para Administración (MAR-SIS-MEM-001 §3 A5, iteración I3).
// Lo llama solo pg_cron (cabecera x-clave = secreto AVISOS_CLAVE, igual que recordatorio-citas); verify_jwt false.
// L-V a las 8:00 de Madrid: el cron dispara a las 6:00 y 7:00 UTC y aquí solo se sigue si en Madrid son las 8
// (así vale en horario de invierno y de verano). Solo datos de marca MARES. Destinatario: email_avisos del
// empleado admin que es admin en MARES (no se escribe en el código). Solo se manda si hay algo que contar.
// S10 (etapa215): también respuestas nuevas del mismo contacto, próxima fecha cumplida, contactado o presupuesto enviado sin
// respuesta en DIAS_SIN_RESPUESTA días (mismo criterio que comercial.jsx) y administradores con seguimiento hoy.
// Cuerpo: {"cron": true} (comprueba la hora) · {"solo_ver": true} (no envía, devuelve el resumen) · {"forzar": true} (sin mirar la hora).
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.0';

const ZONA = 'Europe/Madrid';
const MARCA = 'MARES';
const DIAS_SIN_RESPUESTA = 7;   // igual que admin/src/comercial.jsx
const PRESUPUESTO = 1500;   // presupuesto de campaña (v_crm_kpi)
const REMITENTE = (Deno.env.get('MARES_REMITENTE') || '').trim() || 'Marès Fachadas · CRM <noreply@bensolic.es>';
const ERP = 'https://app.bensolic.es/admin/#/comercial/';
const VERDE = '#1E5A44', OCRE = '#B98B4E';
const EMAIL = /^[^\s@<>,;"]+@[^\s@<>,;"]+\.[^\s@<>,;"]{2,}$/;

const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { 'Content-Type': 'application/json' } });
function mismaClave(a: string, b: string) {
  const x = new TextEncoder().encode(a), y = new TextEncoder().encode(b);
  let dif = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i++) dif |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return dif === 0;
}
const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
const diaEnZona = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: ZONA }).format(d);
const horaEnZona = (d: Date) => Number(new Intl.DateTimeFormat('en-GB', { timeZone: ZONA, hour: '2-digit', hourCycle: 'h23' }).format(d));
// Inicio (00:00 de Madrid) de un día AAAA-MM-DD, en ISO UTC
function inicioDia(dia: string) {
  const mediodia = new Date(dia + 'T12:00:00Z');
  const h = horaEnZona(mediodia);   // 13 en invierno, 14 en verano
  return new Date(mediodia.getTime() - (h * 3600000)).toISOString();
}
const sumaDias = (dia: string, n: number) => { const d = new Date(dia + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const diaSemana = (dia: string) => new Date(dia + 'T12:00:00Z').getUTCDay();   // 0 domingo … 6 sábado
const hora = (t: string) => new Date(t).toLocaleTimeString('es-ES', { timeZone: ZONA, hour: '2-digit', minute: '2-digit' });
const fechaCorta = (t: string) => new Date(t.length === 10 ? t + 'T12:00:00Z' : t).toLocaleDateString('es-ES', { timeZone: ZONA, weekday: 'short', day: 'numeric', month: 'short' }).replace(/\./g, '');
const eur = (n: number) => new Intl.NumberFormat('es-ES', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 }).format(n);
const nombre = (o: any) => o.titulo || o.direccion || 'Sin título';

Deno.serve(async (req) => {
  if (req.method !== 'POST') return json({ error: 'Método no permitido.' }, 405);
  const CLAVE = Deno.env.get('AVISOS_CLAVE') || '';
  if (CLAVE.length < 24) return json({ error: 'Falta el secreto AVISOS_CLAVE (mínimo 24 caracteres).' }, 500);
  if (!mismaClave(req.headers.get('x-clave') || '', CLAVE)) return json({ error: 'No autorizado.' }, 401);
  let b: Record<string, unknown> = {};
  try { b = await req.json(); } catch { /* cuerpo vacío */ }
  const soloVer = b.solo_ver === true;
  const ahora = new Date();
  const hoy = diaEnZona(ahora);
  if (!soloVer && b.forzar !== true) {
    if (horaEnZona(ahora) !== 8) return json({ saltado: 'no son las 8:00 en Madrid', hora: horaEnZona(ahora) });
    if ([0, 6].includes(diaSemana(hoy))) return json({ saltado: 'fin de semana' });
  }
  const RESEND = Deno.env.get('RESEND_API_KEY') || '';
  if (!soloVer && !RESEND) return json({ error: 'Falta el secreto RESEND_API_KEY.' }, 500);
  const sb = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });

  // «Ayer» = desde el día laborable anterior (el lunes cuenta viernes, sábado y domingo) hasta hoy 00:00.
  const desdeDia = sumaDias(hoy, diaSemana(hoy) === 1 ? -3 : -1);
  const [hoy0, desde0, pasado0] = [inicioDia(hoy), inicioDia(desdeDia), inicioDia(sumaDias(hoy, 2))];
  const SEL = 'id,codigo,titulo,direccion,municipio,origen,etapa,creado_en,visita_at,presupuesto_limite,novedad_at,proxima_fecha,proxima_accion,contactado_at,presupuesto_enviado_at,contacto:crm_contactos(nombre,telefono)';
  const ABIERTAS = '(ganado,perdido)';
  const q = () => sb.from('crm_oportunidades').select(SEL).eq('marca', MARCA);
  const [rN, rS, rV, rH, rG, rR, rF, rP, rE, rX] = await Promise.all([
    q().gte('creado_en', desde0).lt('creado_en', hoy0).order('creado_en'),
    q().eq('etapa', 'nuevo').lt('creado_en', new Date(ahora.getTime() - 24 * 3600000).toISOString()).order('creado_en'),
    q().in('etapa', ['visita_agendada', 'visitado']).lt('presupuesto_limite', hoy).order('presupuesto_limite'),
    q().neq('etapa', 'perdido').gte('visita_at', hoy0).lt('visita_at', pasado0).order('visita_at'),
    sb.from('crm_gastos').select('importe').eq('marca', MARCA),
    q().not('novedad_at', 'is', null).not('etapa', 'in', ABIERTAS).order('novedad_at'),
    q().lte('proxima_fecha', hoy).not('etapa', 'in', ABIERTAS).order('proxima_fecha'),
    q().in('etapa', ['contactado', 'presupuesto_enviado']).is('proxima_fecha', null).order('creado_en'),
    sb.from('crm_empresas').select('id,nombre,municipio,telefono,telefono_norm,email_norm,proximo_seguimiento').eq('marca', MARCA).lte('proximo_seguimiento', hoy)
      .neq('estado', 'descartado').order('proximo_seguimiento').limit(100),
    sb.from('crm_exclusiones').select('telefono_norm,email_norm').eq('marca', MARCA),
  ]);
  const err = [rN, rS, rV, rH, rG, rR, rF, rP, rE, rX].find((r) => r.error);
  if (err) return json({ error: err.error!.message }, 500);
  const nuevas = rN.data as any[], sinContactar = rS.data as any[], vencidos = rV.data as any[], visitas = rH.data as any[];
  const respuestas = rR.data as any[];
  const vistas = new Set(respuestas.map((o) => o.id));
  const seguimientos = (rF.data as any[]).filter((o) => !vistas.has(o.id));
  seguimientos.forEach((o) => vistas.add(o.id));
  const limite = ahora.getTime() - DIAS_SIN_RESPUESTA * 24 * 3600000;
  const sinRespuesta = (rP.data as any[]).filter((o) => !vistas.has(o.id)
    && new Date((o.etapa === 'presupuesto_enviado' ? o.presupuesto_enviado_at : o.contactado_at) || ahora).getTime() < limite);
  // Administradores con baja RGPD: no se proponen para llamar
  const bajas = new Set((rX.data as any[]).flatMap((x) => [x.telefono_norm && 't:' + x.telefono_norm, x.email_norm && 'e:' + x.email_norm]).filter(Boolean));
  const admins = (rE.data as any[]).filter((e) => !(e.telefono_norm && bajas.has('t:' + e.telefono_norm)) && !(e.email_norm && bajas.has('e:' + e.email_norm)));
  const gasto = (rG.data as any[]).reduce((s, g) => s + Number(g.importe || 0), 0);
  const pct = Math.round(gasto * 1000 / PRESUPUESTO) / 10;
  const avisoGasto = pct >= 100 ? 'Presupuesto de campaña agotado' : pct >= 80 ? 'Gasto por encima del 80 %' : pct >= 50 ? 'Gasto por encima del 50 %' : '';
  const hayAlgo = nuevas.length + sinContactar.length + vencidos.length + visitas.length + respuestas.length + seguimientos.length
    + sinRespuesta.length + admins.length > 0 || !!avisoGasto;
  const cuenta = { nuevas: nuevas.length, sin_contactar: sinContactar.length, vencidos: vencidos.length, visitas: visitas.length,
    respuestas: respuestas.length, seguimientos: seguimientos.length, sin_respuesta: sinRespuesta.length, administradores: admins.length, gasto, pct };
  if (!hayAlgo) return json({ saltado: 'nada que contar', ...cuenta });

  // Destinatario: Administración en MARES (usuario_marcas admin + empleados admin activo y sin baja, email_avisos)
  const { data: ums, error: eU } = await sb.from('usuario_marcas').select('user_id').eq('marca', MARCA).eq('rol', 'admin');
  if (eU) return json({ error: eU.message }, 500);
  const { data: emps, error: eE } = await sb.from('empleados').select('email_avisos,activo,fecha_baja').in('user_id', (ums || []).map((u) => u.user_id)).eq('rol', 'admin');
  if (eE) return json({ error: eE.message }, 500);
  // activo NULL cuenta como activo (como en el resto de la app); con fecha de baja, no
  const para = [...new Set((emps || []).filter((e) => e.activo !== false && !e.fecha_baja).map((e) => String(e.email_avisos || '').trim().toLowerCase()).filter((e) => EMAIL.test(e)))];
  if (!para.length) return json({ error: 'Sin destinatario: Administración en MARES no tiene correo de avisos.' }, 500);

  const linea = (o: any, extra: string) => ({ texto: `${o.codigo} · ${nombre(o)}${o.municipio ? ' (' + o.municipio + ')' : ''} · ${extra}`, url: ERP + 'oportunidad/' + o.id });
  const bloques: { titulo: string; filas: { texto: string; url: string }[] }[] = [
    { titulo: `Visitas de hoy y mañana (${visitas.length})`, filas: visitas.map((o) => linea(o, `${fechaCorta(o.visita_at)} ${hora(o.visita_at)}${o.contacto?.nombre ? ' · ' + o.contacto.nombre : ''}${o.contacto?.telefono ? ' · ' + o.contacto.telefono : ''}`)) },
    { titulo: `Sin contactar más de 24 h (${sinContactar.length})`, filas: sinContactar.map((o) => linea(o, `entró el ${fechaCorta(o.creado_en)}${o.contacto?.telefono ? ' · ' + o.contacto.telefono : ''}`)) },
    { titulo: `Presupuestos vencidos (${vencidos.length})`, filas: vencidos.map((o) => linea(o, `límite ${fechaCorta(o.presupuesto_limite)}`)) },
    { titulo: `Respuestas nuevas del mismo contacto (${respuestas.length})`, filas: respuestas.map((o) => linea(o, `entró el ${fechaCorta(o.novedad_at)} ${hora(o.novedad_at)}`)) },
    { titulo: `Seguimientos con fecha cumplida (${seguimientos.length})`, filas: seguimientos.map((o) => linea(o, `${fechaCorta(o.proxima_fecha)}${o.proxima_accion ? ' · ' + o.proxima_accion : ''}`)) },
    { titulo: `Sin respuesta en ${DIAS_SIN_RESPUESTA} días (${sinRespuesta.length})`, filas: sinRespuesta.map((o) => linea(o, o.etapa === 'presupuesto_enviado' ? `presupuesto enviado el ${fechaCorta(o.presupuesto_enviado_at)}` : `contactado el ${fechaCorta(o.contactado_at)}`)) },
    { titulo: `Administradores a llamar (${admins.length})`, filas: admins.map((e) => ({ texto: `${e.nombre}${e.municipio ? ' (' + e.municipio + ')' : ''} · seguimiento ${fechaCorta(e.proximo_seguimiento)}${e.telefono ? ' · ' + e.telefono : ''}`, url: ERP + 'administradores/' + e.id })) },
    { titulo: `Entradas nuevas desde el ${fechaCorta(desdeDia)} (${nuevas.length})`, filas: nuevas.map((o) => linea(o, `${o.origen} · ${fechaCorta(o.creado_en)} ${hora(o.creado_en)}`)) },
  ].filter((x) => x.filas.length);
  const gastoTxt = `Gasto en campañas: ${eur(gasto)} de ${eur(PRESUPUESTO)} (${pct.toLocaleString('es-ES')} %)${avisoGasto ? ' · ' + avisoGasto : ''}`;
  const asunto = `Marès CRM · ${[visitas.length && `${visitas.length} visita${visitas.length > 1 ? 's' : ''}`, sinContactar.length && `${sinContactar.length} sin contactar`,
    vencidos.length && `${vencidos.length} presupuesto${vencidos.length > 1 ? 's' : ''} vencido${vencidos.length > 1 ? 's' : ''}`, nuevas.length && `${nuevas.length} nueva${nuevas.length > 1 ? 's' : ''}`,
    respuestas.length && `${respuestas.length} respuesta${respuestas.length > 1 ? 's' : ''}`, (seguimientos.length + sinRespuesta.length + admins.length) && `${seguimientos.length + sinRespuesta.length + admins.length} seguimiento${seguimientos.length + sinRespuesta.length + admins.length > 1 ? 's' : ''}`,
    avisoGasto].filter(Boolean).join(' · ')}`;
  const texto = [...bloques.map((x) => `${x.titulo}\n${x.filas.map((f) => `· ${f.texto}\n  ${f.url}`).join('\n')}`), gastoTxt, `CRM: ${ERP}bandeja`].join('\n\n');
  const colorGasto = pct >= 100 ? '#B3261E' : pct >= 80 ? OCRE : VERDE;
  const html = `<!doctype html><html lang="es"><body style="margin:0;background:#f2f2f2;font-family:Arial,Helvetica,sans-serif">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:20px 12px">
<table role="presentation" width="100%" style="max-width:600px;background:#fff" cellpadding="0" cellspacing="0">
<tr><td style="padding:18px 24px;border-bottom:4px solid ${VERDE}"><div style="font-size:12px;letter-spacing:2px;color:${VERDE};font-weight:700">MARÈS FACHADAS · CRM</div>
<div style="font-size:22px;font-weight:700;color:#1a1a1a;margin-top:6px">Resumen del ${esc(fechaCorta(hoy))}</div></td></tr>
${bloques.map((x) => `<tr><td style="padding:16px 24px 4px"><div style="font-size:12px;text-transform:uppercase;letter-spacing:1px;color:${OCRE};font-weight:700;border-bottom:1px solid #1a1a1a;padding-bottom:4px">${esc(x.titulo)}</div>
${x.filas.map((f) => `<div style="padding:8px 0;border-bottom:1px solid #e5e5e5;font-size:14px"><a href="${esc(f.url)}" style="color:#1a1a1a;text-decoration:none">${esc(f.texto)}</a></div>`).join('')}</td></tr>`).join('')}
<tr><td style="padding:16px 24px"><div style="font-size:14px;color:${colorGasto};font-weight:700">${esc(gastoTxt)}</div></td></tr>
<tr><td style="padding:4px 24px 24px"><a href="${ERP}bandeja" style="display:inline-block;background:${VERDE};color:#fff;text-decoration:none;font-weight:700;padding:12px 18px;border-radius:4px">Abrir el CRM</a></td></tr>
</table></td></tr></table></body></html>`;
  if (soloVer) return json({ solo_ver: true, destinatarios: para.length, asunto, texto, ...cuenta });
  const r = await fetch('https://api.resend.com/emails', {
    method: 'POST', headers: { Authorization: 'Bearer ' + RESEND, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from: REMITENTE, to: para, subject: asunto, text: texto, html }),
  });
  const res = await r.json().catch(() => ({}));
  if (!r.ok) { console.error('Resend', r.status, JSON.stringify(res)); return json({ error: 'Resend ' + r.status }, 502); }
  console.log('crm-resumen enviado', JSON.stringify({ id: (res as any).id, ...cuenta }));
  return json({ enviado: true, id: (res as any).id, ...cuenta });
});
