import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.0';
const ZONA = 'Europe/Madrid';
const REMITENTE = 'BENSOL <noreply@bensolic.es>';
const APP_URL = 'https://app.bensolic.es/';
const LOGO_URL = APP_URL + 'logo-email.png';
const FIRMA_URL = (Deno.env.get('FIRMA_URL') || (APP_URL + 'firmar.html')).replace(/\/$/, '');
const enlaceFirma = (t: string) => (FIRMA_URL.endsWith('.html') ? FIRMA_URL : FIRMA_URL + '/') + '?t=' + encodeURIComponent(t);
const TEL = 'info@bensolic.es'; // cambiar por el teléfono de BENSOL cuando esté
const TEL_LINK = 'mailto:info@bensolic.es';
const CATEGORIAS: Record<string, string> = {
  aerotermia: 'aerotermia',
  solar: 'paneles solares',
  electricidad: 'electricidad',
  aire_acondicionado: 'aire acondicionado',
  obra: 'visita de obra e instalaciones',
  instalaciones: 'visita de obra e instalaciones',
};
const CATS_HEREDADAS = ['aerotermia', 'solar', 'electricidad', 'aire_acondicionado'];
const motivoCats = (cats: string[]) => {
  const l = (cats || []).filter(Boolean);
  if (!l.length) return '';
  return (l.every((c) => CATS_HEREDADAS.includes(c)) ? 'instalación de ' : '') + listaCategorias(l);
};
const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-clave',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (cuerpo: unknown, status = 200) =>
  new Response(JSON.stringify(cuerpo), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });
const esEmail = (s: unknown) => typeof s === 'string' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s.trim());
function mismaClave(a: string, b: string) {
  const x = new TextEncoder().encode(a), y = new TextEncoder().encode(b);
  let dif = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i++) dif |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return dif === 0;
}
const fechaEnZona = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: ZONA }).format(d);
function desfase(fecha: string) {
  const d = new Date(fecha + 'T12:00:00Z');
  const txt = d.toLocaleString('en-US', { timeZone: ZONA, timeZoneName: 'longOffset' });
  const m = txt.match(/GMT([+-]\d{2}:\d{2})/);
  return m ? m[1] : '+01:00';
}
const hora = (iso: string) =>
  new Date(iso).toLocaleTimeString('es-ES', { timeZone: ZONA, hour: '2-digit', minute: '2-digit' });
const diaLargo = (iso: string) =>
  new Date(iso).toLocaleDateString('es-ES', { timeZone: ZONA, weekday: 'long', day: 'numeric', month: 'long' });
const sumaDias = (iso: string, n: number) => fechaEnZona(new Date(new Date(iso + 'T12:00:00Z').getTime() + n * 86400_000));
async function festivosDesde(sb: any, iso: string): Promise<Set<string>> {
  try {
    const { data } = await sb.from('festivos').select('fecha').gte('fecha', iso).lte('fecha', sumaDias(iso, 40));
    return new Set((data || []).map((f: { fecha: string }) => String(f.fecha)));
  } catch (_) { return new Set(); }
}
const esFinde = (iso: string) => { const d = new Date(iso + 'T12:00:00Z').getUTCDay(); return d === 0 || d === 6; };
const esLaborable = (iso: string, festivos: Set<string>) => !esFinde(iso) && !festivos.has(iso);
function siguienteLaborable(iso: string, festivos: Set<string>) {
  let d = sumaDias(iso, 1);
  for (let i = 0; i < 30 && !esLaborable(d, festivos); i++) d = sumaDias(d, 1);
  return d;
}
/** Para qué día va el resumen y cómo se dice: {dia, esManana, ref ('mañana' | 'el lunes 20 de octubre'), saltar}. */
async function diaDelResumen(sb: any, fechaPedida: unknown) {
  if (typeof fechaPedida === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(fechaPedida)) {
    const manana = fechaEnZona(new Date(Date.now() + 24 * 3600 * 1000));
    return { dia: fechaPedida, esManana: fechaPedida === manana, saltar: false };
  }
  const hoy = fechaEnZona(new Date());
  const festivos = await festivosDesde(sb, hoy);
  if (!esLaborable(hoy, festivos)) return { dia: hoy, esManana: false, saltar: true };   // sábado, domingo o festivo: nada
  const dia = siguienteLaborable(hoy, festivos);
  return { dia, esManana: dia === sumaDias(hoy, 1), saltar: false };
}
function cuando(iso: string, ahora: Date) {
  const dia = fechaEnZona(new Date(iso));
  if (dia === fechaEnZona(ahora)) return 'hoy';
  if (dia === fechaEnZona(new Date(ahora.getTime() + 24 * 3600 * 1000))) return 'mañana, ' + diaLargo(iso);
  return diaLargo(iso);
}
function cuandoCorto(iso: string, ahora: Date) {
  const c = cuando(iso, ahora);
  return c.startsWith('mañana') ? 'mañana' : c;
}
const listaCategorias = (cats: string[]) => {
  const n = (cats || []).map((c) => CATEGORIAS[c] || 'visita');
  return n.length <= 1 ? (n[0] || '') : n.slice(0, -1).join(', ') + ' y ' + n[n.length - 1];
};
const COLOR = {
  tinta: '#1a1a1a', verde: '#1a1a1a', papel: '#f2f2f2', amarillo: '#fabf10',
  suave: '#5c5c5c', linea: '#d9d9d9', blanco: '#ffffff', rojo: '#c62828',
};
const FUENTE = 'Arial,Helvetica,sans-serif';
function escHtml(s: unknown) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' } as Record<string, string>)[c]);
}
function marcoCorreo({ logoUrl, preheader, cuerpo, pie }: { logoUrl: string; preheader: string; cuerpo: string; pie: string }) {
  return `<!doctype html>
<html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light"><title>BENSOL</title></head>
<body style="margin:0;padding:0;background:${COLOR.papel};">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent;">${escHtml(preheader)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:${COLOR.papel};">
  <tr><td align="center" style="padding:28px 14px;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:600px;background:${COLOR.blanco};border-radius:2px;overflow:hidden;">
      <tr><td style="background:#ffffff;padding:22px 32px 18px;"><img src="https://app.bensolic.es/logo-email.png" width="170" alt="BENSOL Ingeniería · Construcción" style="display:block;width:170px;max-width:60%;height:auto;border:0;"></td></tr>
      <tr><td style="height:4px;background:#fabf10;font-size:0;line-height:0;">&nbsp;</td></tr>
      <tr><td style="padding:28px 32px 8px;font-family:${FUENTE};color:${COLOR.tinta};">${cuerpo}</td></tr>
      <tr><td style="padding:22px 32px 28px;font-family:${FUENTE};">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-top:1px solid ${COLOR.linea};">
          <tr><td style="padding-top:16px;font-size:13px;line-height:19px;color:#1a1a1a;font-weight:700;letter-spacing:.5px;text-transform:uppercase;">BENSOL Ingeniería · Construcción</td></tr>
          <tr><td style="padding-top:4px;font-size:12px;line-height:18px;color:#5c5c5c;">C/ Can Calafat 21, Nave 1 · Pol. Ind. Son Oms · 07199 Palma (Illes Balears)<br><a href="mailto:info@bensolic.es" style="color:#1a1a1a;text-decoration:none;">info@bensolic.es</a> · <a href="https://www.bensolic.es" style="color:#1a1a1a;text-decoration:none;">www.bensolic.es</a></td></tr>
          <tr><td style="padding-top:10px;font-size:12px;line-height:18px;color:#5c5c5c;">${pie}</td></tr>
          <tr><td style="padding-top:10px;font-size:10px;line-height:15px;color:#8c8c8c;">BENSOL Ingeniería, S.R.L. · CIF B56564701. Sus datos se tratan para gestionar la relación comercial y la prestación del servicio. Puede ejercer sus derechos de acceso, rectificación, supresión y demás escribiendo a info@bensolic.es. Más información en <a href="https://app.bensolic.es/privacidad.html" style="color:#8c8c8c;">app.bensolic.es/privacidad.html</a>.</td></tr>
        </table>
      </td></tr>
    </table>
  </td></tr>
</table>
</body></html>`;
}
function filaDato(etiqueta: string, valor: string | null | undefined) {
  if (!valor) return '';
  return `<tr>
    <td style="padding:10px 0;border-bottom:1px solid ${COLOR.linea};font-size:11px;line-height:16px;letter-spacing:1px;text-transform:uppercase;color:${COLOR.suave};width:36%;vertical-align:top;">${escHtml(etiqueta)}</td>
    <td style="padding:10px 0;border-bottom:1px solid ${COLOR.linea};font-size:15px;line-height:21px;color:${COLOR.tinta};vertical-align:top;">${escHtml(valor)}</td>
  </tr>`;
}
function bloqueCuando({ etiqueta, dia, hora, apagado }: { etiqueta: string; dia: string; hora: string; apagado?: boolean }) {
  const acento = apagado ? COLOR.suave : COLOR.verde;
  const tachado = apagado ? 'text-decoration:line-through;' : '';
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:${COLOR.papel};border:1px solid ${COLOR.tinta};border-radius:0;">
    <tr>
      <td style="padding:18px 20px;width:112px;vertical-align:middle;border-right:1px solid ${COLOR.linea};">
        <div style="font-size:34px;line-height:36px;font-weight:700;color:${COLOR.tinta};letter-spacing:-1px;${tachado}">${escHtml(hora)}</div>
        <div style="font-size:11px;line-height:16px;color:${COLOR.suave};letter-spacing:1px;text-transform:uppercase;">horas</div>
      </td>
      <td style="padding:18px 20px;vertical-align:middle;">
        <div style="font-size:11px;line-height:16px;font-weight:700;color:${acento};letter-spacing:1.5px;text-transform:uppercase;">${escHtml(etiqueta)}</div>
        <div style="font-size:18px;line-height:24px;font-weight:600;color:${COLOR.tinta};padding-top:2px;${tachado}">${escHtml(dia)}</div>
      </td>
    </tr>
  </table>`;
}
const eyebrow = (txt: string) => `<div style="font-size:11px;line-height:16px;font-weight:700;letter-spacing:2px;text-transform:uppercase;color:${COLOR.verde};">${escHtml(txt)}</div>`;
const titular = (txt: string) => `<h1 style="margin:8px 0 10px;font-size:24px;line-height:30px;font-weight:700;color:${COLOR.tinta};">${escHtml(txt)}</h1>`;
const parrafo = (txt: string) => `<p style="margin:0 0 20px;font-size:15px;line-height:23px;color:${COLOR.tinta};">${escHtml(txt)}</p>`;
/**
 * Correo al cliente.
 * d = { logoUrl, nombre, etiqueta: 'Mañana', dia: 'Miércoles, 16 de septiembre', hora: '10:00',
 *       direccion, motivo, tecnico, duracion }
 */
function correoClienteHTML(d: any) {
  const cuerpo = `
    ${eyebrow(d.anulada ? 'Cita anulada' : d.confirmacion ? 'Cita confirmada' : d.antes ? 'Cambio de cita' : 'Recordatorio de cita')}
    ${titular('Hola, ' + d.nombre)}
    ${parrafo(d.anulada
      ? 'Le informamos de que su cita' + (d.motivo ? ' para la ' + d.motivo : ' con BENSOL') + ' ha quedado anulada. Disculpe las molestias.'
      : d.confirmacion
        ? 'Hemos agendado su cita' + (d.motivo ? ' para la ' + d.motivo : ' con BENSOL') + '. Le enviaremos un recordatorio el día antes.'
        : d.antes
          ? 'Le informamos de que su cita' + (d.motivo ? ' para la ' + d.motivo : ' con BENSOL') + ' ha cambiado de día y hora. Queda así:'
          : 'Le recordamos su cita' + (d.motivo ? ' para la ' + d.motivo : ' con BENSOL') + '.')}
    ${bloqueCuando({ etiqueta: d.anulada ? 'Estaba prevista' : d.antes ? 'Nueva fecha · ' + d.etiqueta : d.etiqueta, dia: d.dia, hora: d.hora, apagado: d.anulada })}
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin-top:14px;">
      ${filaDato('Antes era', d.antes)}
      ${filaDato('Dirección', d.direccion)}
      ${filaDato('Motivo', d.motivo ? d.motivo.charAt(0).toUpperCase() + d.motivo.slice(1) : '')}
      ${filaDato('Le atenderá', d.tecnico)}
      ${filaDato('Duración aprox.', d.duracion)}
    </table>
    ${d.calendario ? `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin-top:20px;">
      <tr><td style="border:1.5px solid ${COLOR.verde};border-radius:2px;">
        <a href="${escHtml(d.calendario)}" style="display:inline-block;padding:12px 24px;font-family:${FUENTE};font-size:13px;font-weight:700;letter-spacing:.5px;color:${COLOR.verde};text-decoration:none;">${d.calendarioQuitar ? 'Quitarla de mi calendario' : 'Añadir a mi calendario'}</a>
      </td></tr>
    </table>` : ''}
    <p style="margin:22px 0 0;font-size:14px;line-height:22px;color:${COLOR.suave};">${d.anulada
      ? 'Si desea concertar una nueva cita, puede escribirnos a'
      : 'Si usted lo desea, puede cambiar su cita escribiéndonos a'} <a href="${TEL_LINK}" style="color:${COLOR.verde};text-decoration:none;font-weight:700;">${escHtml(TEL)}</a>.</p>`;
  return marcoCorreo({
    logoUrl: d.logoUrl,
    preheader: d.anulada
      ? `Cita anulada · ${d.dia} a las ${d.hora}`
      : `${d.etiqueta} a las ${d.hora}${d.direccion ? ' · ' + d.direccion : ''}`,
    cuerpo,
    pie: 'Este correo se envía automáticamente. Por favor, no responda a esta dirección.',
  });
}
/**
 * Correo a quien va.
 * d = { logoUrl, appUrl, nombre, citas: [{ etiqueta, dia, hora, duracion, cliente, direccion, motivo }] }
 */
function correoTecnicoHTML(d: any) {
  const n = d.citas.length;
  const bloques = d.citas.map((c: any, i: number) => `
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin-top:${i ? 12 : 0}px;border:1px solid ${COLOR.linea};border-radius:0;">
      <tr>
        <td style="padding:16px 18px;width:84px;vertical-align:top;">
          <div style="font-size:24px;line-height:28px;font-weight:700;color:${COLOR.tinta};">${escHtml(c.hora)}</div>
          <div style="font-size:11px;line-height:16px;color:${COLOR.suave};">${escHtml(c.duracion || '')}</div>
        </td>
        <td style="padding:16px 18px 16px 0;vertical-align:top;">
          <div style="font-size:11px;line-height:16px;font-weight:700;color:${COLOR.verde};letter-spacing:1.5px;text-transform:uppercase;">${escHtml(c.etiqueta)} · ${escHtml(c.dia)}</div>
          <div style="font-size:16px;line-height:22px;font-weight:700;color:${COLOR.tinta};padding-top:4px;">${escHtml(c.cliente)}</div>
          ${c.direccion ? `<div style="font-size:14px;line-height:20px;color:${COLOR.tinta};padding-top:2px;">${escHtml(c.direccion)}</div>` : ''}
          ${c.motivo ? `<div style="font-size:13px;line-height:19px;color:${COLOR.suave};padding-top:2px;">${escHtml(c.motivo)}</div>` : ''}
        </td>
      </tr>
    </table>`).join('');
  const rotulo = d.aviso === 'nueva' ? 'Cita nueva'
    : d.aviso === 'cambio' ? 'Cita cambiada'
    : d.aviso === 'anulada' ? 'Cita anulada'
    : d.resumen ? (d.cuandoTitulo || 'Citas de mañana')
    : (n === 1 ? 'Próxima cita' : 'Tus próximas citas');
  const entradilla = d.aviso === 'nueva' ? 'Se te ha asignado una cita nueva.'
    : d.aviso === 'cambio' ? 'Una de tus citas ha cambiado de día y hora. Queda así:'
    : d.aviso === 'anulada' ? 'Esta cita se ha anulado. Ya no tienes que ir.'
    : d.resumen
      ? (n === 1 ? `${d.cuandoTxt || 'Mañana'} tienes una cita.` : `${d.cuandoTxt || 'Mañana'} tienes ${n} citas.`)
      : (n === 1 ? 'Tienes esta cita en las próximas horas.' : `Tienes ${n} citas en las próximas horas.`);
  const cuerpo = `
    ${eyebrow(rotulo)}
    ${titular('Hola, ' + d.nombre)}
    ${parrafo(entradilla)}
    ${bloques}
    <table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin-top:22px;">
      <tr><td style="background:${COLOR.amarillo};border-radius:2px;">
        <a href="${escHtml(d.appUrl)}" style="display:inline-block;padding:13px 26px;font-family:${FUENTE};font-size:14px;font-weight:700;letter-spacing:1px;text-transform:uppercase;color:${COLOR.tinta};text-decoration:none;">Abrir la agenda</a>
      </td></tr>
    </table>
    ${d.calendario ? `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin-top:10px;">
      <tr><td style="border:1.5px solid ${COLOR.verde};border-radius:2px;">
        <a href="${escHtml(d.calendario)}" style="display:inline-block;padding:12px 24px;font-family:${FUENTE};font-size:13px;font-weight:700;letter-spacing:.5px;color:${COLOR.verde};text-decoration:none;">${d.calendarioQuitar ? 'Quitarla de mi calendario' : 'Añadir a mi calendario'}</a>
      </td></tr>
    </table>` : ''}`;
  return marcoCorreo({
    logoUrl: d.logoUrl,
    preheader: n === 1 ? `${d.citas[0].etiqueta} a las ${d.citas[0].hora} · ${d.citas[0].cliente}` : `${n} citas en las próximas horas`,
    cuerpo,
    pie: 'Aviso automático de la agenda de BENSOL.',
  });
}
async function firmaDe(clave: string, dato: string) {
  const key = await crypto.subtle.importKey(
    'raw', new TextEncoder().encode(clave), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const mac = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(dato));
  return Array.from(new Uint8Array(mac)).map((b) => b.toString(16).padStart(2, '0')).join('').slice(0, 32);
}
async function urlCalendario(clave: string, citaId: string, quien: string) {
  const base = (Deno.env.get('SUPABASE_URL') || '') + '/functions/v1/cita-ics';
  const k = await firmaDe(clave, citaId + '.' + quien);
  return `${base}?c=${encodeURIComponent(citaId)}&q=${quien}&k=${k}`;
}
const mayus = (s: string) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);
const diaCorto = (iso: string) =>
  new Date(iso).toLocaleDateString('es-ES', { timeZone: ZONA, weekday: 'short', day: 'numeric', month: 'short' }).replace(/\./g, '');
const duracionTxt = (m: number) => (m >= 60 ? (m % 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : (m === 60 ? '1 hora' : `${m / 60} horas`)) : `${m} minutos`);
Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return json({ error: 'Método no permitido.' }, 405);
  const CLAVE = Deno.env.get('AVISOS_CLAVE') || '';
  if (CLAVE.length < 24) return json({ error: 'Falta el secreto AVISOS_CLAVE (mínimo 24 caracteres).' }, 500);
  const esElCron = mismaClave(req.headers.get('x-clave') || '', CLAVE);
  let b: Record<string, unknown> = {};
  try { b = await req.json(); } catch { /* cuerpo vacío: valores por defecto */ }
  const soloVer = b.solo_ver === true;
  const otraVez = b.otra_vez === true;
  const citaSuelta = typeof b.cita_id === 'string' ? b.cita_id : '';
  const presuVencimiento = typeof b.vencimiento_presupuesto_id === 'string' ? b.vencimiento_presupuesto_id : '';
  if (!esElCron) {
    if (!citaSuelta && !presuVencimiento) return json({ error: 'No autorizado.' }, 401);
    const autorizacion = req.headers.get('Authorization') || '';
    if (!autorizacion) return json({ error: 'Falta la sesión.' }, 401);
    const comoUsuario = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, {
      global: { headers: { Authorization: autorizacion } },
    });
    const { data: { user } } = await comoUsuario.auth.getUser();
    if (!user) return json({ error: 'Sesión no válida.' }, 401);
    const { data: yo } = await comoUsuario.from('empleados').select('id, rol').eq('user_id', user.id).maybeSingle();
    if (!yo || !['presupuestos', 'jefe', 'admin', 'colaborador'].includes(yo.rol)) {
      return json({ error: 'Solo presupuestos, jefes, colaboradores y Administración.' }, 403);
    }
    if (presuVencimiento && !['presupuestos', 'admin'].includes(String(yo.rol))) return json({ error: 'Solo presupuestos y Administración avisan al cliente.' }, 403);
    if (String(yo.rol) === 'colaborador') {
      const { data: ct } = await comoUsuario.from('citas').select('id').eq('id', citaSuelta).maybeSingle();
      if (!ct) return json({ error: 'Como colaborador solo puedes trabajar con los clientes que te han asignado.' }, 403);
    }
  }
  const RESEND = Deno.env.get('RESEND_API_KEY') || '';
  if (!soloVer && !RESEND) return json({ error: 'Falta el secreto RESEND_API_KEY.' }, 500);
  const sb = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
    auth: { persistSession: false },
  });
  if (esElCron && !citaSuelta && !(typeof b.fecha === 'string')) {
    const hoy0 = fechaEnZona(new Date());
    const fest0 = await festivosDesde(sb, hoy0);
    if (!esLaborable(hoy0, fest0)) return json({ saltado: 'fin de semana o festivo: sin correos', dia: hoy0 });
  }
  const mandar = async (para: string, asunto: string, texto: string, html: string) => {
    const r = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + RESEND, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: REMITENTE, to: [para], subject: asunto, text: texto, html }),
    });
    if (!r.ok) {
      const res = await r.json().catch(() => ({}));
      throw new Error((res as { message?: string }).message || String(r.status));
    }
  };
  const avisarDeUnaCita = async (citaSuelta: string) => {
    const { data: c, error: errU } = await sb.from('citas')
      .select(`*, cliente:clientes_cache(nombre, email, direccion, poblacion),
        empleado:empleados!citas_empleado_id_fkey(nombre, email_avisos)`)
      .eq('id', citaSuelta).maybeSingle();
    if (errU) return { error: errU.message };
    if (!c) return { error: 'Esa cita no existe.' };
    if (c.marca === 'MARES') return { ok: true, nada: 'cita de Marès: no se avisa con correo de BENSOL' };
    if (!c.inicio) return { ok: true, nada: 'la cita todavía no tiene día y hora' };
    let tipo = '';
    if (c.estado === 'anulada') {
      if (c.anulacion_enviada_at && !otraVez) return { ok: true, tipo: 'anulada', nada: 'ya avisada' };
      if (!c.confirmacion_enviada_at && !c.aviso_enviado_at && !otraVez) {
        if (!soloVer) await sb.from('citas').update({ anulacion_enviada_at: new Date().toISOString() }).eq('id', c.id);
        return { ok: true, tipo: 'anulada', nada: 'nunca se avisó de esta cita' };
      }
      tipo = 'anulada';
    } else if (c.estado !== 'pendiente') {
      return { ok: true, nada: 'la cita ya no está pendiente' };
    } else if (c.cambio_desde) {
      tipo = 'cambio';
    } else if (!c.confirmacion_enviada_at || otraVez) {
      tipo = 'nueva';
    } else {
      return { ok: true, nada: 'ya avisada' };
    }
    const ahoraU = new Date();
    const dondeU = [c.direccion || c.cliente?.direccion, c.poblacion || c.cliente?.poblacion].filter(Boolean).join(', ');
    const motivoU = c.categorias?.length ? motivoCats(c.categorias) : '';
    const diaU = mayus(diaLargo(c.inicio));
    const horaU = hora(c.inicio);
    const rotuloU = tipo === 'anulada' ? 'Cita anulada' : tipo === 'cambio' ? 'Cambio de cita' : 'Cita confirmada';
    const correos: { para: string; asunto: string; texto: string; html: string; quien: string }[] = [];
    if (esEmail(c.cliente?.email)) {
      const asunto = `${rotuloU}${motivoU && tipo !== 'anulada' ? ` para la ${motivoU}` : ''} · ${diaU} a las ${horaU}`;
      const texto =
        `Hola ${c.cliente.nombre}:\n\n` +
        (tipo === 'anulada'
          ? `Le informamos de que su cita${motivoU ? ` para la ${motivoU}` : ' con BENSOL'} del ${diaU} a las ${horaU} ha quedado anulada. Disculpe las molestias.\n\n` +
            `Si desea concertar una nueva cita, puede escribirnos a ${TEL}.`
          : tipo === 'cambio'
            ? `Le informamos de que su cita${motivoU ? ` para la ${motivoU}` : ' con BENSOL'} ha cambiado de día y hora.\n` +
              (c.cambio_desde ? `Antes era: ${mayus(diaLargo(c.cambio_desde))}, a las ${hora(c.cambio_desde)}.\n` : '') +
              `Queda así: ${diaU}, a las ${horaU}${dondeU ? `, en ${dondeU}` : ''}.` +
              `${c.empleado?.nombre ? `\nLe atenderá ${c.empleado.nombre}.` : ''}\n\n` +
              `Si usted lo desea, puede cambiar su cita escribiéndonos a ${TEL}.`
            : `Hemos agendado su cita${motivoU ? ` para la ${motivoU}` : ' con BENSOL'}: ` +
              `${diaU}, a las ${horaU}${dondeU ? `, en ${dondeU}` : ''}.` +
              `${c.empleado?.nombre ? `\nLe atenderá ${c.empleado.nombre}.` : ''}\n\n` +
              `Le enviaremos un recordatorio el día antes.\n` +
              `Si usted lo desea, puede cambiar su cita escribiéndonos a ${TEL}.`) +
        `\n\nUn saludo,\nBENSOL Ingeniería y Construcción\n\n` +
        `(Este correo se envía automáticamente. Por favor, no responda a esta dirección.)`;
      const enlaceCliente = await urlCalendario(CLAVE, c.id, 'c');
      correos.push({
        quien: 'cliente', para: String(c.cliente.email).trim(), asunto, texto,
        html: correoClienteHTML({
          calendario: enlaceCliente, calendarioQuitar: tipo === 'anulada',
          logoUrl: LOGO_URL, nombre: c.cliente.nombre,
          etiqueta: tipo === 'nueva' ? 'Su cita' : mayus(cuandoCorto(c.inicio, ahoraU)),
          dia: diaU, hora: horaU, direccion: dondeU, motivo: motivoU,
          tecnico: c.empleado?.nombre || '', duracion: duracionTxt(c.duracion_min || 60),
          confirmacion: tipo === 'nueva', anulada: tipo === 'anulada',
          antes: tipo === 'cambio' && c.cambio_desde ? `${mayus(diaLargo(c.cambio_desde))}, ${hora(c.cambio_desde)}` : '',
        }),
      });
    }
    if (esEmail(c.empleado?.email_avisos)) {
      const quienCli = c.cliente?.nombre || 'Cliente';
      const asunto = `${tipo === 'anulada' ? 'Cita anulada' : tipo === 'cambio' ? 'Cita cambiada' : 'Cita nueva'} · ${diaCorto(c.inicio)} a las ${horaU} · ${quienCli}`;
      const texto =
        `Hola ${c.empleado.nombre}:\n\n` +
        (tipo === 'anulada' ? 'Se ha anulado esta cita. Ya no tienes que ir.\n\n'
          : tipo === 'cambio' ? 'Una de tus citas ha cambiado de día y hora. Queda así:\n\n'
            : 'Se te ha asignado una cita nueva:\n\n') +
        `· ${diaU}, ${horaU} (${duracionTxt(c.duracion_min || 60)}) — ${quienCli}\n` +
        `  ${dondeU || 'Sin dirección'}` +
        `${motivoU ? `\n  ${mayus(motivoU)}` : ''}` +
        `${tipo === 'cambio' && c.cambio_desde ? `\n  Antes era: ${mayus(diaLargo(c.cambio_desde))}, ${hora(c.cambio_desde)}` : ''}` +
        `${c.nota ? `\n  Nota: ${c.nota}` : ''}` +
        `\n\nLo tienes todo en la Agenda de la app: ${APP_URL}`;
      const enlaceTecnico = await urlCalendario(CLAVE, c.id, 't');
      correos.push({
        quien: 'instalador', para: String(c.empleado.email_avisos).trim(), asunto, texto,
        html: correoTecnicoHTML({
          logoUrl: LOGO_URL, appUrl: APP_URL, nombre: c.empleado.nombre, aviso: tipo,
          calendario: enlaceTecnico, calendarioQuitar: tipo === 'anulada',
          citas: [{
            etiqueta: tipo === 'anulada' ? 'Anulada' : mayus(cuandoCorto(c.inicio, ahoraU)),
            dia: diaCorto(c.inicio), hora: horaU, duracion: duracionTxt(c.duracion_min || 60),
            cliente: quienCli, direccion: dondeU, motivo: mayus(motivoU),
          }],
        }),
      });
    }
    if (soloVer) return { modo: 'cita', tipo, correos: correos.map((m) => ({ a: m.quien, para: m.para, asunto: m.asunto })) };
    const sinCorreo = !correos.length;
    const falloU: string[] = [];
    let okU = 0;
    for (const m of correos) {
      try { await mandar(m.para, m.asunto, m.texto, m.html); okU++; }
      catch (e) { falloU.push(`${m.quien} ${m.para}: ${(e as Error).message}`); console.error('recordatorio-citas: fallo de envío, cita ' + c.id + ' (' + m.quien + '): ' + (e as Error).message); }
    }
    const ahoraTxt = new Date().toISOString();
    const dentro24U = new Date(Date.now() + 24 * 3600 * 1000).toISOString();
    const marca: Record<string, unknown> = tipo === 'anulada'
      ? { anulacion_enviada_at: ahoraTxt }
      : { confirmacion_enviada_at: ahoraTxt, cambio_desde: null };
    if (tipo !== 'anulada' && c.inicio <= dentro24U) marca.aviso_enviado_at = ahoraTxt;
    const errM = falloU.length ? null : (await sb.from('citas').update(marca).eq('id', c.id)).error;
    return {
      modo: 'cita', tipo, enviados: okU, sin_correo: sinCorreo,
      cliente_sin_email: !esEmail(c.cliente?.email),
      a: correos.map((m) => m.quien),
      errores: falloU.concat(errM ? ['marcar: ' + errM.message] : []),
    };
  };
  if (citaSuelta) {
    const r = await avisarDeUnaCita(citaSuelta);
    return json(r, (r as { error?: string }).error ? 400 : 200);
  }
  if (b.planificacion_manana === true) {
    const dr = await diaDelResumen(sb, b.fecha);
    if (dr.saltar) return json({ modo: 'planificacion', saltado: 'hoy no es laborable: sin aviso', dia: dr.dia });
    const dia = dr.dia;
    const esManana = dr.esManana;
    const [{ data: plan, error: errP }, { data: gente, error: errG }, { data: sinNadie, error: errS }] = await Promise.all([
      sb.from('v_planificacion_dia').select('*').eq('fecha', dia).order('hora_prevista', { nullsFirst: false }),
      sb.from('empleados').select('id, nombre, rol, email_avisos, activo').eq('activo', true),
      sb.from('v_obras_sin_planificar').select('codigo, cliente, poblacion, estado').eq('fecha', dia),
    ]);
    if (errP || errG || errS) return json({ error: (errP || errG || errS)!.message }, 500);
    const filas = (plan || []) as any[];
    const diaTxt = mayus(new Date(dia + 'T12:00:00').toLocaleDateString('es-ES', { timeZone: ZONA, weekday: 'long', day: 'numeric', month: 'long' }));
    const ref = esManana ? 'mañana' : 'el ' + diaTxt.toLowerCase();      // «mañana» o «el lunes 20 de octubre»
    const Ref = esManana ? 'Mañana' : 'El ' + diaTxt.toLowerCase();
    const etiq = esManana ? 'Mañana' : diaTxt.split(',')[0];               // etiqueta de las tarjetas
    const horaTxt = (h: string | null) => (h ? String(h).slice(0, 5) : '');
    const donde = (f: any) => [f.direccion, f.poblacion].filter(Boolean).join(', ');
    const correos: { para: string; asunto: string; texto: string; html: string }[] = [];
    const porPersona = new Map<string, any[]>();
    for (const f of filas) { if (!porPersona.has(f.empleado_id)) porPersona.set(f.empleado_id, []); porPersona.get(f.empleado_id)!.push(f); }
    for (const [empId, mias] of porPersona) {
      const e = (gente || []).find((g: any) => g.id === empId);
      if (!e || !esEmail(e.email_avisos)) continue;
      correos.push({
        para: String(e.email_avisos).trim(),
        asunto: `${Ref} vas a ${mias.length === 1 ? mias[0].codigo + ' · ' + (mias[0].cliente || mias[0].obra) : mias.length + ' obras'} · ${diaTxt}`,
        texto: `Hola ${e.nombre}, ${esManana ? 'mañana (' + diaTxt + ')' : ref} ${mias.length === 1 ? 'vas a esta obra' : 'vas a ' + mias.length + ' obras'}:\n\n` +
          mias.map((f) => `· ${f.codigo} · ${f.cliente || f.obra}${horaTxt(f.hora_prevista) ? ' · ' + horaTxt(f.hora_prevista) : ''}\n  ${donde(f) || 'Sin dirección'}${f.nota ? '\n  Nota: ' + f.nota : ''}`).join('\n\n') +
          `\n\nLo tienes en «Hoy» en la app: ${APP_URL}`,
        html: correoTecnicoHTML({
          logoUrl: LOGO_URL, appUrl: APP_URL, nombre: e.nombre, resumen: true, cuandoTitulo: 'Planificación de ' + ref, cuandoTxt: Ref,
          citas: mias.map((f) => ({
            etiqueta: etiq, dia: f.codigo, hora: horaTxt(f.hora_prevista) || '—', duracion: (f.categorias || []).join(' · '),
            cliente: f.cliente || f.obra || 'Obra', direccion: donde(f), motivo: f.nota ? 'Nota: ' + f.nota : '',
          })),
        }),
      });
    }
    const enSiete = fechaEnZona(new Date(Date.now() + 8 * 24 * 3600 * 1000));
    let segLineas: string[] = [];
    try {
      const { data: segs } = await sb.from('clientes_cache')
        .select('nombre, proxima_accion, proxima_accion_at, aplazado_hasta, aplazado_motivo')
        .or(`proxima_accion_at.lte.${dia},and(aplazado_hasta.gte.${dia},aplazado_hasta.lte.${enSiete})`)
        .order('proxima_accion_at', { nullsFirst: false }).limit(40);
      for (const c of (segs || []) as any[]) {
        if (c.proxima_accion && c.proxima_accion_at && c.proxima_accion_at <= dia) segLineas.push(`· ${c.nombre}: ${c.proxima_accion} (${c.proxima_accion_at <= fechaEnZona(new Date()) ? 'vencida' : 'mañana'}, ${c.proxima_accion_at})`);
        else if (c.aplazado_hasta) segLineas.push(`· ${c.nombre}: aplazado hasta ${c.aplazado_hasta}${c.aplazado_motivo ? ' · ' + c.aplazado_motivo : ''}: toca retomarlo`);
      }
    } catch { /* sin la etapa 71, sin repaso de seguimientos */ }
    const sinObra = (gente || []).filter((g: any) => ['operario', 'jefe'].includes(g.rol) && !porPersona.has(g.id)).map((g: any) => g.nombre);
    const obrasSolas = (sinNadie || []) as any[];
    const comerciales = (gente || []).filter((g: any) => ['presupuestos', 'admin'].includes(g.rol) && esEmail(g.email_avisos));
    if (comerciales.length && (filas.length || sinObra.length || obrasSolas.length || segLineas.length)) {
      const lineas = [
        `Planificación de ${ref}${esManana ? ', ' + diaTxt : ''}:`,
        '',
        ...(filas.length ? filas.map((f) => `· ${f.empleado} → ${f.codigo} · ${f.cliente || f.obra}${horaTxt(f.hora_prevista) ? ' · ' + horaTxt(f.hora_prevista) : ''}`) : ['· Nadie planificado todavía.']),
        '',
        sinObra.length ? `Sin obra ${ref}: ${sinObra.join(', ')}.` : 'Todo el mundo tiene obra.',
        obrasSolas.length ? `Obras en marcha sin nadie: ${obrasSolas.map((o) => o.codigo + ' · ' + (o.cliente || '')).join(' / ')}.` : 'Todas las obras en marcha tienen a alguien.',
        ...(segLineas.length ? ['', 'Clientes que tocan:', ...segLineas] : []),
        '',
        `Tablero: ${APP_URL}`,
      ];
      const texto = lineas.join('\n');
      const html = correoTecnicoHTML({
        logoUrl: LOGO_URL, appUrl: APP_URL, nombre: 'equipo', resumen: true, cuandoTitulo: 'Planificación de ' + ref, cuandoTxt: Ref,
        citas: [
          ...filas.map((f) => ({ etiqueta: etiq, dia: f.codigo, hora: horaTxt(f.hora_prevista) || '—', duracion: '', cliente: `${f.empleado} → ${f.cliente || f.obra}`, direccion: donde(f), motivo: f.nota || '' })),
          { etiqueta: 'Repaso', dia: diaTxt, hora: String(sinObra.length), duracion: 'sin obra', cliente: sinObra.length ? sinObra.join(', ') : 'Todo el mundo tiene obra', direccion: '', motivo: '' },
          { etiqueta: 'Repaso', dia: diaTxt, hora: String(obrasSolas.length), duracion: 'obras sin nadie', cliente: obrasSolas.length ? obrasSolas.map((o) => o.codigo + ' · ' + (o.cliente || '')).join(' / ') : 'Todas tienen a alguien', direccion: '', motivo: '' },
          ...segLineas.map((l) => ({ etiqueta: 'Cliente', dia: diaTxt, hora: '—', duracion: '', cliente: l.replace(/^· /, ''), direccion: '', motivo: '' })),
        ],
      });
      for (const c of comerciales) correos.push({ para: String(c.email_avisos).trim(), asunto: `Planificación de ${esManana ? 'mañana' : diaTxt} · ${sinObra.length} sin obra · ${obrasSolas.length} obras sin nadie${segLineas.length ? ' · ' + segLineas.length + ' clientes que tocan' : ''}`, texto, html });
    }
    if (soloVer) return json({ modo: 'planificacion', dia, filas: filas.length, sin_obra: sinObra, obras_sin_nadie: obrasSolas.map((o) => o.codigo), correos: correos.map((m) => ({ para: m.para, asunto: m.asunto })) });
    const fallosP: string[] = [];
    let enviadosP = 0;
    for (const m of correos) {
      try {
        const r = await fetch('https://api.resend.com/emails', {
          method: 'POST',
          headers: { Authorization: 'Bearer ' + RESEND, 'Content-Type': 'application/json' },
          body: JSON.stringify({ from: REMITENTE, to: [m.para], subject: m.asunto, text: m.texto, html: m.html }),
        });
        if (!r.ok) throw new Error(String(r.status));
        enviadosP++;
      } catch (e) { fallosP.push(`${m.para}: ${(e as Error).message}`); }
    }
    return json({ modo: 'planificacion', dia, filas: filas.length, enviados: enviadosP, errores: fallosP });
  }
  const fechaLargaV = (iso: string) => new Date(iso + 'T12:00:00').toLocaleDateString('es-ES', { timeZone: ZONA, day: 'numeric', month: 'long', year: 'numeric' });
  const venceDe = (p: any) => sumaDias(fechaEnZona(new Date(p.enviado_cliente_at)), (Number(p.validez_dias) || 15) + (Number(p.prorroga_dias) || 0));
  let correoOficina = '';
  try { const { data: aj } = await sb.from('ajustes').select('valor').eq('clave', 'correo_oficina').maybeSingle(); correoOficina = String(aj?.valor || '').trim(); } catch (_) { /* sin ajuste */ }
  const avisarClienteVencimiento = async (lista: any[]) => {
    const cli = lista[0].cliente || {};
    const nombre = String(cli.nombre || 'cliente');
    const email = esEmail(cli.email) ? String(cli.email).trim() : '';
    if (!email) throw new Error('El cliente no tiene correo en su ficha.');
    const vence = lista.map((p) => p.vence).sort()[0];
    const detalle = (p: any) => `«${p.titulo || ''}»${p.tl_numero ? ' (nº ' + p.tl_numero + ')' : ''}`;
    const cual = lista.length === 1 ? 'el presupuesto ' + detalle(lista[0]) : 'los presupuestos ' + lista.map(detalle).join(', ');
    const asunto = (lista.length === 1 ? 'Su presupuesto' : 'Sus presupuestos') + ' de BENSOL' + (lista.length === 1 && lista[0].tl_numero ? ' nº ' + lista[0].tl_numero : '') + ': validez hasta el ' + fechaLargaV(vence);
    const conEnlace = lista.filter((p) => p.token_cliente);
    const enlacesTxt = conEnlace.map((p) => `· ${p.titulo || 'Presupuesto'}: ${enlaceFirma(p.token_cliente)}`).join('\n');
    const texto = `Hola ${nombre},\n\nle recordamos que ${cual} ${lista.length === 1 ? 'tiene' : 'tienen'} validez hasta el ${fechaLargaV(vence)}.\n\n`
      + (enlacesTxt ? `Si está conforme, puede aceptarlo y firmarlo en línea desde ${conEnlace.length === 1 ? 'este enlace' : 'estos enlaces'}:\n${enlacesTxt}\n\n` : '')
      + 'Si necesita más tiempo para decidir o quiere una prórroga, díganoslo' + (correoOficina ? ' respondiendo a este correo' : ' y la ampliamos sin problema') + '. Y si ha decidido no seguir adelante, agradeceremos que nos lo comunique con una respuesta a este correo. Pasada esa fecha, los precios pueden cambiar.\n\nUn saludo,\nBensol';
    const html = `<div style="font-family:Arial,Helvetica,sans-serif;color:#1a1a1a;max-width:600px;margin:0 auto;border:1px solid #d9d9d9"><div style="background:#ffffff;padding:18px 24px 14px"><img src="https://app.bensolic.es/logo-email.png" alt="BENSOL" style="height:36px;display:block"></div><div style="height:4px;background:#fabf10;font-size:0;line-height:0">&nbsp;</div><div style="padding:24px">
      <p>Hola ${escHtml(nombre)},</p>
      <p>le recordamos que ${escHtml(cual)} ${lista.length === 1 ? 'tiene' : 'tienen'} validez hasta el <b>${fechaLargaV(vence)}</b>.</p>
      ${conEnlace.length ? `<p>Si está conforme, puede aceptarlo y firmarlo en línea:</p>${conEnlace.map((p) => `<p><a href="${enlaceFirma(p.token_cliente)}" style="display:inline-block;background:#fabf10;color:#1a1a1a;text-decoration:none;font-weight:700;padding:12px 18px;border-radius:2px;text-transform:uppercase;letter-spacing:.5px">Ver y aceptar${conEnlace.length > 1 ? ': ' + escHtml(p.titulo) : ' el presupuesto'}</a></p>`).join('')}` : ''}
      <p>Si necesita más tiempo para decidir o quiere una prórroga, díganoslo${correoOficina ? ' respondiendo a este correo' : ' y la ampliamos sin problema'}. Y si ha decidido no seguir adelante, agradeceremos que nos lo comunique con una respuesta a este correo. Pasada esa fecha, los precios pueden cambiar.</p>
      <p style="margin-top:22px">Un saludo,<br><b>BENSOL</b></p><div style="margin-top:22px;padding-top:12px;border-top:1px solid #d9d9d9;font-size:11px;line-height:17px;color:#5c5c5c"><b style="color:#1a1a1a">BENSOL INGENIERÍA · CONSTRUCCIÓN</b><br>C/ Can Calafat 21, Nave 1 · Pol. Ind. Son Oms · 07199 Palma · info@bensolic.es · www.bensolic.es<br><span style="font-size:10px;color:#8c8c8c">BENSOL Ingeniería, S.R.L. · CIF B56564701 · Protección de datos: app.bensolic.es/privacidad.html</span></div></div></div>`;
    const r = await fetch('https://api.resend.com/emails', {
      method: 'POST', headers: { Authorization: 'Bearer ' + RESEND, 'Content-Type': 'application/json' },
      body: JSON.stringify(Object.assign({ from: REMITENTE, to: [email], subject: asunto, text: texto, html }, correoOficina ? { reply_to: correoOficina } : {})),
    });
    if (!r.ok) throw new Error('Resend ' + String(r.status));
    const ahora = new Date().toISOString();
    await sb.from('presupuestos').update({ aviso_vencimiento_at: ahora }).in('id', lista.map((p) => p.id));
    try { await sb.from('cliente_bitacora').insert({ cliente_id: cli.id, tipo: 'email', texto: 'Aviso de vencimiento enviado al cliente: ' + cual + ', hasta el ' + fechaLargaV(vence) + '. Si pide prórroga, darla desde el presupuesto.', por: null }); } catch (_) { /* sin bitácora */ }
    return { para: email, asunto, vence };
  };
  if (presuVencimiento) {
    const { data: p, error: errP } = await sb.from('presupuestos')
      .select('id, titulo, categoria, total_venta, enviado_cliente_at, validez_dias, prorroga_dias, respuesta_cliente, tl_numero, token_cliente, cliente:clientes_cache(id, nombre, email, telefono)')
      .eq('id', presuVencimiento).maybeSingle();
    if (errP) return json({ error: errP.message }, 500);
    if (!p) return json({ error: 'Ese presupuesto no existe.' }, 404);
    if (!p.enviado_cliente_at) return json({ error: 'Ese presupuesto aún no está enviado al cliente.' }, 400);
    if (p.respuesta_cliente && p.respuesta_cliente !== 'pendiente') return json({ error: 'El cliente ya respondió: no procede avisar.' }, 400);
    try {
      const r = await avisarClienteVencimiento([Object.assign({}, p, { vence: venceDe(p) })]);
      return json({ ok: true, enviado: true, para: r.para, vence: r.vence, asunto: r.asunto });
    } catch (e) { return json({ error: 'No se pudo avisar al cliente: ' + (e as Error).message }, 502); }
  }
  if (b.vencimientos === true) {
    const hoyV = fechaEnZona(new Date());
    const festV = await festivosDesde(sb, sumaDias(hoyV, -10));
    const diaAviso = (vence: string) => {
      let d = vence;
      for (let i = 0; i < 10 && !esLaborable(d, festV); i++) d = sumaDias(d, -1);
      for (let n = 0, i = 0; n < 2 && i < 20; i++) { d = sumaDias(d, -1); if (esLaborable(d, festV)) n++; }
      return d;
    };
    const { data: ps, error: errV } = await sb.from('presupuestos')
      .select('id, titulo, categoria, total_venta, enviado_cliente_at, validez_dias, prorroga_dias, respuesta_cliente, tl_numero, token_cliente, aviso_vencimiento_at, aviso_oficina_at, cliente:clientes_cache(id, nombre, email, telefono)')
      .not('enviado_cliente_at', 'is', null).is('aviso_oficina_at', null)
      .or('respuesta_cliente.is.null,respuesta_cliente.eq.pendiente');
    if (errV) return json({ error: errV.message }, 500);
    const vencen = ((ps || []) as any[]).map((p) => {
      const vence = venceDe(p);
      return Object.assign({}, p, { vence, aviso: diaAviso(vence) });
    }).filter((p) => p.aviso <= hoyV);
    const eur = (n: unknown) => (Number(n) || 0).toLocaleString('es-ES', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' €';
    const resultado: { avisados: string[]; sin_correo: string[]; ya_vencidos: string[]; fallos: string[]; oficina: number } = { avisados: [], sin_correo: [], ya_vencidos: [], fallos: [], oficina: 0 };
    vencen.forEach((p) => { if (p.vence < hoyV) resultado.ya_vencidos.push((p.cliente?.nombre || 'Cliente') + ' — ' + (p.titulo || '')); else if (!esEmail(p.cliente?.email)) resultado.sin_correo.push(String(p.cliente?.nombre || 'Cliente')); });
    if (vencen.length && !soloVer) {
      const { data: gente } = await sb.from('empleados').select('nombre, email_avisos, rol').in('rol', ['presupuestos', 'admin']).eq('activo', true);
      const lineasAv = vencen.map((p) => `· ${p.cliente?.nombre || 'Cliente'} — ${p.titulo || ''}${p.tl_numero ? ' (nº ' + p.tl_numero + ')' : ''} — ${eur(p.total_venta)} — `
        + (p.vence < hoyV ? `VENCIDO el ${fechaLargaV(p.vence)}` : p.vence === hoyV ? 'vence HOY' : `vence el ${fechaLargaV(p.vence)}`)
        + (esEmail(p.cliente?.email) ? ' — correo: ' + String(p.cliente.email).trim() : ' — SIN CORREO' + (p.cliente?.telefono ? ', teléfono ' + p.cliente.telefono : ''))).join('\n');
      const asuntoAv = vencen.length === 1 ? 'Un presupuesto vence en dos días: avisar al cliente' : vencen.length + ' presupuestos vencen en dos días: avisar a los clientes';
      const introAv = 'estos presupuestos llegan a su día de aviso (dos días laborables antes de vencer). Al cliente ya no se le escribe solo: si quieres avisarle, entra en el presupuesto en la app y pulsa «Avisar al cliente de que vence»; si no, déjalo pasar o prorrógalo desde ahí.';
      let fallosAv = 0;
      for (const g of (gente || []) as any[]) {
        if (!esEmail(g.email_avisos)) continue;
        try {
          await mandar(String(g.email_avisos).trim(), asuntoAv, `Hola ${g.nombre},\n\n${introAv}\n\n${lineasAv}\n\nLa app: ${APP_URL}`,
            `<div style="font-family:Arial,Helvetica,sans-serif;color:#1a1a1a;max-width:600px;margin:0 auto;border:1px solid #d9d9d9"><div style="background:#ffffff;padding:18px 24px 14px"><img src="https://app.bensolic.es/logo-email.png" alt="BENSOL" style="height:36px;display:block"></div><div style="height:4px;background:#fabf10;font-size:0;line-height:0">&nbsp;</div><div style="padding:24px"><p>Hola ${g.nombre},</p><p>${introAv}</p><pre style="font:13px/1.5 Arial,sans-serif;white-space:pre-wrap">${escHtml(lineasAv)}</pre><p><a href="${APP_URL}">Abrir la app</a></p></div></div></div>`);
          resultado.oficina++;
        } catch (e) { fallosAv++; resultado.fallos.push('oficina ' + g.nombre + ': ' + (e as Error).message); console.error('recordatorio-citas: fallo del aviso de vencimiento a oficina: ' + (e as Error).message); }
      }
      if (resultado.oficina > 0 && fallosAv === 0) await sb.from('presupuestos').update({ aviso_oficina_at: new Date().toISOString() }).in('id', vencen.map((p) => p.id));
    }
    const primerLaborableSemana = (() => {
      if (!esLaborable(hoyV, festV)) return false;
      const dow = new Date(hoyV + 'T12:00:00Z').getUTCDay();   // 1 = lunes
      for (let i = 1; i < dow; i++) if (esLaborable(sumaDias(hoyV, -i), festV)) return false;
      return true;
    })();
    const resumenSemanal: { toca: boolean; presupuestos: number; enviados: number } = { toca: primerLaborableSemana || b.forzar_resumen === true, presupuestos: 0, enviados: 0 };
    if (resumenSemanal.toca && !soloVer) {
      const { data: todos } = await sb.from('presupuestos')
        .select('id, titulo, total_venta, enviado_cliente_at, validez_dias, prorroga_dias, tl_numero, aviso_vencimiento_at, cliente:clientes_cache(id, nombre, email, telefono)')
        .not('enviado_cliente_at', 'is', null)
        .or('respuesta_cliente.is.null,respuesta_cliente.eq.pendiente');
      const desde = sumaDias(hoyV, -14), hasta = sumaDias(hoyV, 7);
      const semana = ((todos || []) as any[])
        .map((p) => Object.assign({}, p, { vence: venceDe(p) }))
        .filter((p) => p.vence >= desde && p.vence <= hasta)
        .sort((a, b2) => a.vence.localeCompare(b2.vence));
      resumenSemanal.presupuestos = semana.length;
      if (semana.length) {
        const { data: gente } = await sb.from('empleados').select('nombre, email_avisos, rol').in('rol', ['presupuestos', 'admin']).eq('activo', true);
        const diasTxt = (n: number) => (n === 1 ? '1 día' : n + ' días');
        const diffDias = (a: string, b2: string) => Math.round((new Date(b2 + 'T12:00:00Z').getTime() - new Date(a + 'T12:00:00Z').getTime()) / 86400_000);
        const lineasTxt = semana.map((p) => `· ${p.cliente?.nombre || 'Cliente'} — ${p.titulo || ''}${p.tl_numero ? ' (nº ' + p.tl_numero + ')' : ''} — ${eur(p.total_venta)} — `
          + (p.vence < hoyV ? `VENCIDO hace ${diasTxt(diffDias(p.vence, hoyV))} (${fechaLargaV(p.vence)}), sin respuesta` : p.vence === hoyV ? 'vence HOY' : `vence el ${fechaLargaV(p.vence)}`)
          + (p.aviso_vencimiento_at ? ' — cliente avisado por correo' : esEmail(p.cliente?.email) ? ' — sin avisar al cliente' : ' — SIN CORREO: avisar por teléfono' + (p.cliente?.telefono ? ' ' + p.cliente.telefono : ''))).join('\n');
        const vencidos = semana.filter((p) => p.vence < hoyV).length;
        const asunto = `Presupuestos de la semana: ${semana.length - vencidos} por vencer` + (vencidos ? `, ${vencidos} vencido${vencidos > 1 ? 's' : ''} sin respuesta` : '');
        const intro = 'este es el resumen semanal de presupuestos enviados sin respuesta: los que vencen en los próximos siete días y los vencidos en las últimas dos semanas.';
        for (const g of (gente || []) as any[]) {
          if (!esEmail(g.email_avisos)) continue;
          try {
            await mandar(String(g.email_avisos).trim(), asunto, `Hola ${g.nombre},\n\n${intro}\n\n${lineasTxt}\n\nEl aviso al cliente y la prórroga se hacen desde el presupuesto en la app: ${APP_URL}`,
              `<div style="font-family:Arial,Helvetica,sans-serif;color:#1a1a1a;max-width:600px;margin:0 auto;border:1px solid #d9d9d9"><div style="background:#ffffff;padding:18px 24px 14px"><img src="https://app.bensolic.es/logo-email.png" alt="BENSOL" style="height:36px;display:block"></div><div style="height:4px;background:#fabf10;font-size:0;line-height:0">&nbsp;</div><div style="padding:24px"><p>Hola ${g.nombre},</p><p>${intro}</p><pre style="font:13px/1.5 Arial,sans-serif;white-space:pre-wrap">${escHtml(lineasTxt)}</pre><p>El aviso al cliente y la prórroga se hacen desde el presupuesto en <a href="${APP_URL}">la app</a>.</p></div></div></div>`);
            resumenSemanal.enviados++;
          } catch (e) { resultado.fallos.push('oficina ' + g.nombre + ': ' + (e as Error).message); }
        }
      }
    }
    return json(Object.assign({ modo: 'vencimientos', dia: hoyV, vencen: vencen.length, detalle: vencen.map((p) => ({ titulo: p.titulo, vence: p.vence, aviso: p.aviso })), resumen_semanal: resumenSemanal }, resultado));
  }
  if (b.resumen_dia === true) {
    const dr = await diaDelResumen(sb, b.fecha);
    if (dr.saltar) return json({ modo: 'resumen', saltado: 'hoy no es laborable: sin aviso', dia: dr.dia });
    const dia = dr.dia;
    const esManana = dr.esManana;
    const diaTxtR = mayus(new Date(dia + 'T12:00:00').toLocaleDateString('es-ES', { timeZone: ZONA, weekday: 'long', day: 'numeric', month: 'long' }));
    const refR = esManana ? 'mañana' : 'el ' + diaTxtR.toLowerCase();
    const RefR = esManana ? 'Mañana' : 'El ' + diaTxtR.toLowerCase();
    const off2 = desfase(dia);
    const { data: filas, error: errR } = await sb.from('citas')
      .select(`id, inicio, duracion_min, categorias, direccion, poblacion,
        cliente:clientes_cache(nombre, direccion, poblacion),
        empleado:empleados!citas_empleado_id_fkey(nombre, email_avisos)`)
      .eq('estado', 'pendiente')
      .neq('marca', 'MARES')
      .gte('inicio', new Date(`${dia}T00:00:00${off2}`).toISOString())
      .lte('inicio', new Date(`${dia}T23:59:59${off2}`).toISOString())
      .order('inicio');
    if (errR) return json({ error: errR.message }, 500);
    const citasR = (filas || []) as any[];
    const porPersona = new Map<string, { nombre: string; citas: any[] }>();
    for (const c of citasR) {
      const email = c.empleado?.email_avisos;
      if (!esEmail(email)) continue;
      const k = String(email).trim().toLowerCase();
      if (!porPersona.has(k)) porPersona.set(k, { nombre: c.empleado.nombre, citas: [] });
      porPersona.get(k)!.citas.push(c);
    }
    const dondeR = (c: any) =>
      [c.direccion || c.cliente?.direccion, c.poblacion || c.cliente?.poblacion].filter(Boolean).join(', ');
    const motivoR = (c: any) => (c.categorias?.length ? motivoCats(c.categorias) : '');
    const correos = [...porPersona.entries()].map(([para, t]) => ({
      para,
      asunto: `${RefR}: ${t.citas.length === 1 ? '1 cita' : t.citas.length + ' citas'} · ${diaLargo(t.citas[0].inicio)}`,
      texto:
        `Hola ${t.nombre}, ${refR} ${t.citas.length === 1 ? 'tienes 1 cita' : 'tienes ' + t.citas.length + ' citas'}:\n\n` +
        t.citas.map((c) =>
          `· ${hora(c.inicio)} (${duracionTxt(c.duracion_min || 60)}) — ${c.cliente?.nombre || 'Cliente'}\n` +
          `  ${dondeR(c) || 'Sin dirección'}${motivoR(c) ? `\n  ${mayus(motivoR(c))}` : ''}`).join('\n\n') +
        `\n\nLo tienes todo en la Agenda de la app: ${APP_URL}`,
      html: correoTecnicoHTML({
        logoUrl: LOGO_URL, appUrl: APP_URL, nombre: t.nombre, resumen: true, cuandoTitulo: 'Citas de ' + refR, cuandoTxt: RefR,
        citas: t.citas.map((c) => ({
          etiqueta: esManana ? 'Mañana' : diaTxtR.split(',')[0], dia: diaCorto(c.inicio), hora: hora(c.inicio),
          duracion: duracionTxt(c.duracion_min || 60), cliente: c.cliente?.nombre || 'Cliente',
          direccion: dondeR(c), motivo: mayus(motivoR(c)),
        })),
      }),
    }));
    if (soloVer) return json({ modo: 'resumen', dia, citas: citasR.length, correos: correos.map((m) => ({ para: m.para, asunto: m.asunto })) });
    const fallos: string[] = [];
    let enviados = 0;
    for (const m of correos) {
      try {
        const r = await fetch('https://api.resend.com/emails', {
          method: 'POST',
          headers: { Authorization: 'Bearer ' + RESEND, 'Content-Type': 'application/json' },
          body: JSON.stringify({ from: REMITENTE, to: [m.para], subject: m.asunto, text: m.texto, html: m.html }),
        });
        if (!r.ok) throw new Error(String(r.status));
        enviados++;
      } catch (e) { fallos.push(`${m.para}: ${(e as Error).message}`); }
    }
    return json({ modo: 'resumen', dia, citas: citasR.length, enviados, errores: fallos });
  }
  const ahora = new Date();
  let desde: string, hasta: string, ventana: string;
  if (typeof b.fecha === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(b.fecha)) {
    const off = desfase(b.fecha);
    desde = new Date(`${b.fecha}T00:00:00${off}`).toISOString();
    hasta = new Date(`${b.fecha}T23:59:59${off}`).toISOString();
    ventana = 'día ' + b.fecha;
  } else {
    desde = ahora.toISOString();
    hasta = new Date(ahora.getTime() + 24 * 3600 * 1000).toISOString();
    ventana = 'próximas 24 horas';
    const hoyV = fechaEnZona(ahora);
    const festV = await festivosDesde(sb, hoyV);
    const sig = siguienteLaborable(hoyV, festV);
    if (sig !== sumaDias(hoyV, 1)) hasta = new Date(`${sig}T23:59:59${desfase(sig)}`).toISOString();
  }
  const enviarCorreo = async (para: string, asunto: string, texto: string, html: string) => {
    const r = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + RESEND, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: REMITENTE, to: [para], subject: asunto, text: texto, html }),
    });
    if (!r.ok) {
      const res = await r.json().catch(() => ({}));
      throw new Error((res as { message?: string }).message || String(r.status));
    }
  };
  let confirmadas = 0;
  const erroresConf: string[] = [];
  if (ventana === 'próximas 24 horas') {
    const { data: nuevas, error: errC } = await sb.from('citas')
      .select('id')
      .eq('estado', 'pendiente')
      .neq('marca', 'MARES')
      .is('confirmacion_enviada_at', null)
      .gt('inicio', ahora.toISOString())
      .order('inicio')
      .limit(50);
    if (errC && !/column .* does not exist|confirmacion_enviada_at/i.test(errC.message)) {
      return json({ error: errC.message }, 500);
    }
    const { data: anuladas } = await sb.from('citas')
      .select('id')
      .eq('estado', 'anulada')
      .neq('marca', 'MARES')
      .is('anulacion_enviada_at', null)
      .not('confirmacion_enviada_at', 'is', null)
      .limit(20);
    for (const c of [...(nuevas || []), ...(anuladas || [])]) {
      const r = await avisarDeUnaCita(String(c.id)) as Record<string, unknown>;
      if (r.error) erroresConf.push(String(r.error));
      else if (r.enviados) confirmadas++;
      if (Array.isArray(r.errores) && r.errores.length) erroresConf.push(...r.errores.map(String));
    }
  }
  const { data, error } = await sb.from('citas')
    .select(`id, inicio, duracion_min, categorias, direccion, poblacion, cambio_desde,
      cliente:clientes_cache(nombre, email, direccion, poblacion),
      empleado:empleados!citas_empleado_id_fkey(nombre, email_avisos)`)
    .eq('estado', 'pendiente')
    .neq('marca', 'MARES')
    .is('aviso_enviado_at', null)
    .gte('inicio', desde)
    .lte('inicio', hasta)
    .order('inicio');
  if (error) return json({ error: error.message }, 500);
  type Cita = {
    id: string; inicio: string; duracion_min: number; categorias: string[];
    direccion: string | null; poblacion: string | null; cambio_desde: string | null;
    cliente: { nombre: string; email: string | null; direccion: string | null; poblacion: string | null } | null;
    empleado: { nombre: string; email_avisos: string | null } | null;
  };
  const citas = (data || []) as unknown as Cita[];
  if (!citas.length) return json({ ventana, citas: 0, confirmadas, errores: erroresConf });
  const dondeDe = (c: Cita) =>
    [c.direccion || c.cliente?.direccion, c.poblacion || c.cliente?.poblacion].filter(Boolean).join(', ');
  const motivoDe = (c: Cita) => (c.categorias?.length ? motivoCats(c.categorias) : '');
  const enlaces = new Map<string, { c: string; t: string }>();
  for (const c of citas) {
    enlaces.set(c.id, { c: await urlCalendario(CLAVE, c.id, 'c'), t: await urlCalendario(CLAVE, c.id, 't') });
  }
  const aClientes = citas.filter((c) => esEmail(c.cliente?.email)).map((c) => ({
    ids: [c.id],
    para: String(c.cliente!.email).trim(),
    asunto: c.cambio_desde
      ? `Cambio de cita${motivoDe(c) ? ` para la ${motivoDe(c)}` : ''} · ${cuandoCorto(c.inicio, ahora)} a las ${hora(c.inicio)}`
      : motivoDe(c)
        ? `Su cita para la ${motivoDe(c)} · ${cuandoCorto(c.inicio, ahora)} a las ${hora(c.inicio)}`
        : `Recordatorio de su cita con BENSOL · ${cuandoCorto(c.inicio, ahora)} a las ${hora(c.inicio)}`,
    texto:
      `Hola ${c.cliente!.nombre}:\n\n` +
      (c.cambio_desde
        ? `Le informamos de que su cita${motivoDe(c) ? ` para la ${motivoDe(c)}` : ' con BENSOL'} ha cambiado de día y hora.\n` +
          `Antes era: ${mayus(diaLargo(c.cambio_desde))}, a las ${hora(c.cambio_desde)}.\n` +
          `Queda así: ${cuando(c.inicio, ahora)}, a las ${hora(c.inicio)}${dondeDe(c) ? `, en ${dondeDe(c)}` : ''}.`
        : `Le recordamos su cita${motivoDe(c) ? ` para la ${motivoDe(c)}` : ' con BENSOL'}: ` +
          `${cuando(c.inicio, ahora)}, a las ${hora(c.inicio)}${dondeDe(c) ? `, en ${dondeDe(c)}` : ''}.`) +
      `${c.empleado?.nombre ? `\nLe atenderá ${c.empleado.nombre}.` : ''}\n\n` +
      `Si usted lo desea, puede cambiar su cita escribiéndonos a ${TEL}.\n\n` +
      `Un saludo,\nBENSOL Ingeniería y Construcción\n\n` +
      `(Este correo se envía automáticamente. Por favor, no responda a esta dirección.)`,
    html: correoClienteHTML({
      calendario: (enlaces.get(c.id) || {}).c || '',
      logoUrl: LOGO_URL, nombre: c.cliente!.nombre, etiqueta: mayus(cuandoCorto(c.inicio, ahora)),
      dia: mayus(diaLargo(c.inicio)), hora: hora(c.inicio), direccion: dondeDe(c), motivo: motivoDe(c),
      tecnico: c.empleado?.nombre || '', duracion: duracionTxt(c.duracion_min || 60),
      antes: c.cambio_desde ? `${mayus(diaLargo(c.cambio_desde))}, ${hora(c.cambio_desde)}` : '',
    }),
  }));
  const porTecnico = new Map<string, { nombre: string; citas: Cita[] }>();
  for (const c of citas) {
    const email = c.empleado?.email_avisos;
    if (!esEmail(email)) continue;
    const k = String(email).trim().toLowerCase();
    if (!porTecnico.has(k)) porTecnico.set(k, { nombre: c.empleado!.nombre, citas: [] });
    porTecnico.get(k)!.citas.push(c);
  }
  const aTecnicos = [...porTecnico.entries()].map(([para, t]) => ({
    ids: t.citas.map((c) => c.id),
    para,
    asunto: t.citas.length === 1
      ? `Cita ${cuandoCorto(t.citas[0].inicio, ahora)} a las ${hora(t.citas[0].inicio)} · ${t.citas[0].cliente?.nombre || 'Cliente'}`
      : `Tus próximas citas (${t.citas.length})`,
    texto:
      `Hola ${t.nombre}, ${t.citas.length === 1 ? 'tienes esta cita' : 'tienes estas citas'} en las próximas horas:\n\n` +
      t.citas.map((c) =>
        `· ${cuando(c.inicio, ahora)}, ${hora(c.inicio)} (${c.duracion_min} min) — ${c.cliente?.nombre || 'Cliente'}\n` +
        `  ${dondeDe(c) || 'Sin dirección'}` +
        `${c.categorias?.length ? `\n  ${listaCategorias(c.categorias)}` : ''}`,
      ).join('\n\n') +
      `\n\nLo tienes todo en la Agenda de la app: ${APP_URL}`,
    html: correoTecnicoHTML({
      logoUrl: LOGO_URL, appUrl: APP_URL, nombre: t.nombre,
      calendario: t.citas.length === 1 ? ((enlaces.get(t.citas[0].id) || {}).t || '') : '',
      citas: t.citas.map((c) => ({
        etiqueta: mayus(cuandoCorto(c.inicio, ahora)), dia: diaCorto(c.inicio), hora: hora(c.inicio),
        duracion: duracionTxt(c.duracion_min || 60), cliente: c.cliente?.nombre || 'Cliente',
        direccion: dondeDe(c), motivo: mayus(motivoDe(c)),
      })),
    }),
  }));
  if (soloVer) {
    return json({
      ventana, citas: citas.length,
      confirmaciones: confirmadas,
      clientes: aClientes.map((m) => ({ para: m.para, asunto: m.asunto })),
      tecnicos: aTecnicos.map((m) => ({ para: m.para, asunto: m.asunto })),
      sin_email_cliente: citas.filter((c) => !esEmail(c.cliente?.email)).map((c) => c.cliente?.nombre || c.id),
    });
  }
  const errores: string[] = [];
  let clientesOk = 0, tecnicosOk = 0;
  const fallidas = new Set<string>();
  for (const m of aClientes) {
    try { await enviarCorreo(m.para, m.asunto, m.texto, m.html); clientesOk++; }
    catch (e) { errores.push(`${m.para}: ${(e as Error).message}`); m.ids.forEach((i) => fallidas.add(i)); console.error('recordatorio-citas: fallo de envío al cliente, citas ' + m.ids.join(',') + ': ' + (e as Error).message); }
  }
  for (const m of aTecnicos) {
    try { await enviarCorreo(m.para, m.asunto, m.texto, m.html); tecnicosOk++; }
    catch (e) { errores.push(`${m.para}: ${(e as Error).message}`); m.ids.forEach((i) => fallidas.add(i)); console.error('recordatorio-citas: fallo de envío al técnico, citas ' + m.ids.join(',') + ': ' + (e as Error).message); }
  }
  const idsOk = citas.map((c) => c.id).filter((i) => !fallidas.has(i));
  if (idsOk.length) {
    const { error: e2 } = await sb.from('citas')
      .update({ aviso_enviado_at: new Date().toISOString(), cambio_desde: null })
      .in('id', idsOk);
    if (e2) errores.push('marcar avisadas: ' + e2.message);
  }
  return json({ ventana, citas: citas.length, confirmadas, clientes_avisados: clientesOk, tecnicos_avisados: tecnicosOk, errores: errores.concat(erroresConf) });
});
