// =============================================================================
// BENSOL · Edge Function `facturas-correo` (etapa121)
//
// Importa facturas de proveedor que llegan por correo. Dos fuentes, cada una
// opcional (basta con una; si están las dos se leen ambas):
//   - Gmail (API): buzones de Google Workspace, p. ej. el de facturas nuevas.
//   - IMAP (TLS): buzones de Hostalia u otro servidor, p. ej. para el atrasado.
//   1. en cada buzón busca los mensajes del rango de fechas:
//      · Gmail: con la consulta de `ajustes` (clave `facturas_correo_query`;
//        Marès `facturas_correo_query_mares`);
//      · IMAP: SEARCH SINCE/BEFORE en INBOX y filtro en código equivalente a la
//        consulta por defecto: adjunto PDF y «factura», «fra» o «invoice» en el
//        asunto o en el nombre del PDF. `facturas_correo_query` NO se usa con IMAP;
//      en ambos se quitan los mensajes de, para o con copia a las direcciones o
//      dominios de `facturas_correo_excluir` (p. ej. la gestoría; separados por comas);
//   2. por cada adjunto PDF aún no procesado llama a `factura-recibida`
//      (accion «extraer», cabecera x-clave = AVISOS_CLAVE): MISMO flujo que
//      «Subir factura» (bucket, IA, fila en `facturas_recibidas` en
//      «pendiente_revision» con la confianza de la IA), con origen «correo»;
//   3. apunta cada adjunto en `facturas_correo_procesados` (idempotencia: un
//      adjunto descartado después no se vuelve a importar) con la huella
//      SHA-256 del PDF: el mismo PDF en otro buzón (copia, reenvío) se omite.
//      Columna gmail_msg_id: id de Gmail, o con IMAP el Message-ID de la cabecera
//      (sin <>; si falta, UIDVALIDITY:UID).
//
// QUIÉN LA LLAMA
//   - pg_cron (etapa121), cabecera x-clave = AVISOS_CLAVE. Sin fechas: últimos 3 días.
//   - Administración desde la app («Importar del correo») con su sesión y
//     { desde, hasta } (AAAA-MM-DD, ambos incluidos) para el atrasado; opcional
//     { buzon: 'correo@…' } para leer solo uno, { modelo } y { max }.
// Cada llamada procesa como mucho `max` adjuntos (4 por defecto, tope 25), con
// 4 en paralelo, y deja de empezar mensajes nuevos a los ~90 s; si quedan,
// responde { quedan: true } y la app vuelve a llamar (el cron, en su siguiente pasada).
//
// BUZONES GMAIL: uno por refresh token. El buzón es la cuenta que autorizó el token.
//   GMAIL_CLIENT_ID / GMAIL_CLIENT_SECRET        cliente OAuth de Google (uno por marca)
//   GMAIL_REFRESH_TOKEN, GMAIL_REFRESH_TOKEN_2 … _5   un token por buzón
//     (scope https://www.googleapis.com/auth/gmail.readonly)
// BUZONES IMAP (etapa124): las direcciones van en el ajuste `facturas_correo_buzones`
//   (Marès `facturas_correo_buzones_mares`), separadas por comas; la posición 1, 2, 3…
//   corresponde a IMAP_PASS_1, IMAP_PASS_2, IMAP_PASS_3… (hasta 5). Secretos:
//   IMAP_HOST      servidor IMAP (TLS directo)      IMAP_PORT  opcional, 993 por defecto
//   IMAP_PASS_n    contraseña del buzón n (solo lectura: se abre INBOX en modo examinar)
//   Un buzón sin contraseña se ignora. Error solo si no hay ninguna fuente.
//   AVISOS_CLAVE   clave compartida con pg_cron (Vault) y con `factura-recibida`
//   (Marès: MARES_GMAIL_*, MARES_IMAP_*; AVISOS_CLAVE es común). Nunca en el código ni en Git.
//   La librería IMAP (npm:imapflow) se carga solo si hay IMAP configurado.
//
// DESPLIEGUE: verify_jwt false; la clave o la sesión y el rol se validan aquí.
// =============================================================================

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.0';
import { Buffer } from 'node:buffer';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (cuerpo: unknown, status = 200) =>
  new Response(JSON.stringify(cuerpo), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });

const MARCAS: Record<string, string> = { BENSOL: '', MARES: 'MARES_' };
const env = (marca: string, nombre: string) => Deno.env.get((MARCAS[marca] || '') + nombre) || '';

const QUERY_DEFECTO = 'has:attachment filename:pdf (factura OR fra OR invoice) -in:sent';
const MODELOS = ['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5'];
const MAX_DEFECTO = 4, MAX_TOPE = 25, EN_PARALELO = 4;
const PRESUPUESTO_MS = 90_000;        // no empezar mensajes nuevos pasado este tiempo
const MAX_BYTES = 10 * 1048576;       // el mismo límite que «Subir factura»
const MAX_INTENTOS = 3;
const GMAIL = 'https://gmail.googleapis.com/gmail/v1/users/me';
const FECHA = /^\d{4}-\d{2}-\d{2}$/;
const CORREO = /^[^\s@,()"]+@[^\s@,()"]+\.[a-z]{2,}$/i;
// Filtro IMAP equivalente a QUERY_DEFECTO (asunto o nombre del PDF).
const PALABRAS = /factura|invoice|(^|[^a-z\u00e0-\u00ff])fra([^a-z\u00e0-\u00ff]|$)/i;

const mismoTexto = (a: string, b: string) => {
  const x = new TextEncoder().encode(a), y = new TextEncoder().encode(b);
  let d = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i++) d |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return d === 0;
};

async function tokenDeGoogle(id: string, secreto: string, refresh: string) {
  const r = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: id, client_secret: secreto, refresh_token: refresh, grant_type: 'refresh_token' }),
  });
  const res = await r.json().catch(() => ({}));
  if (!r.ok || !res.access_token) throw new Error('Google no aceptó las credenciales de Gmail: ' + (res.error_description || res.error || r.status));
  return res.access_token as string;
}

async function gmail(token: string, ruta: string) {
  const r = await fetch(GMAIL + ruta, { headers: { Authorization: 'Bearer ' + token } });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error('Gmail: ' + (d.error?.message || r.status));
  return d;
}

// Gmail entrega base64url; factura-recibida espera base64 normal.
const b64urlAB64 = (s: string) => {
  const t = s.replace(/-/g, '+').replace(/_/g, '/');
  return t + '='.repeat((4 - (t.length % 4)) % 4);
};
async function sha256(b64: string) {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  const h = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return [...h].map((x) => x.toString(16).padStart(2, '0')).join('');
}

type Parte = { partId: string; filename: string; attachmentId?: string; data?: string; size: number };
// deno-lint-ignore no-explicit-any
function adjuntosPdf(p: any, fuera: Parte[] = []) {
  if (!p) return fuera;
  const nombre = String(p.filename || '');
  if (nombre && (/\.pdf$/i.test(nombre) || p.mimeType === 'application/pdf') && (p.body?.attachmentId || p.body?.data)) {
    fuera.push({ partId: String(p.partId ?? ''), filename: nombre, attachmentId: p.body.attachmentId, data: p.body.data, size: Number(p.body.size || 0) });
  }
  for (const h of p.parts || []) adjuntosPdf(h, fuera);
  return fuera;
}
// deno-lint-ignore no-explicit-any
const cabecera = (m: any, n: string) => ((m.payload?.headers || []).find((h: { name: string }) => h.name.toLowerCase() === n)?.value as string) || '';

// Mensaje ya leído, común a Gmail e IMAP: `leer` devuelve el PDF en base64 normal.
type Adjunto = { clave: string; filename: string; size: number; leer: () => Promise<string> };
type Mensaje = { de: string; asunto: string; partes: Adjunto[] };

// deno-lint-ignore no-explicit-any
type NodoImap = { part?: string; type?: string; size?: number; parameters?: any; dispositionParameters?: any; childNodes?: NodoImap[] };
function pdfsImap(n: NodoImap | undefined, fuera: { part: string; filename: string; size: number }[] = []) {
  if (!n) return fuera;
  const tipo = String(n.type || '').toLowerCase();
  let nombre = String(n.dispositionParameters?.filename || n.parameters?.name || '');
  if (!nombre && tipo === 'application/pdf') nombre = 'factura.pdf';
  if (nombre && (/\.pdf$/i.test(nombre) || tipo === 'application/pdf')) {
    // tamaño codificado (base64): el PDF ocupa ~3/4
    fuera.push({ part: n.part || '1', filename: nombre, size: Math.floor(Number(n.size || 0) * 0.75) });
  }
  for (const h of n.childNodes || []) pdfsImap(h, fuera);
  return fuera;
}
type Direccion = { name?: string; address?: string };

const sumaDia = (f: string, dias: number) => { const d = new Date(f + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + dias); return d.toISOString().slice(0, 10); };
// Con segundos epoch Gmail no aplica su zona horaria. Medianoche de Madrid es
// 22:00-23:00 UTC del día anterior: se dan 2 h de margen por cada lado (los
// repetidos los frena la idempotencia).
const epoch = (f: string) => Math.floor(new Date(f + 'T00:00:00Z').getTime() / 1000);

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return json({ error: 'Método no permitido.' }, 405);
  const inicio = Date.now();

  const CRON = Deno.env.get('AVISOS_CLAVE') || '';
  const URL_SB = Deno.env.get('SUPABASE_URL')!;
  const admin = createClient(URL_SB, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });

  // --- quién llama: pg_cron (x-clave) o Administración (sesión) -------------
  const esCron = CRON.length >= 16 && mismoTexto(req.headers.get('x-clave') || '', CRON);
  if (!esCron) {
    const autorizacion = req.headers.get('Authorization') || '';
    if (!autorizacion) return json({ error: 'Falta la sesión.' }, 401);
    const comoUsuario = createClient(URL_SB, Deno.env.get('SUPABASE_ANON_KEY')!, { global: { headers: { Authorization: autorizacion } } });
    const { data: { user } } = await comoUsuario.auth.getUser();
    if (!user) return json({ error: 'Sesión no válida.' }, 401);
    const { data: yo } = await comoUsuario.from('empleados').select('id, rol, activo').eq('user_id', user.id).maybeSingle();
    if (!yo || yo.activo === false || yo.rol !== 'admin') return json({ error: 'Solo Administración importa del correo.' }, 403);
  }
  if (CRON.length < 16) return json({ error: 'Falta el secreto AVISOS_CLAVE (mín. 16 caracteres) en Supabase.' }, 500);

  let b: Record<string, unknown> = {};
  try { b = await req.json(); } catch { /* cuerpo vacío: valores por defecto */ }
  const marca = String(b.marca || 'BENSOL').toUpperCase();
  if (!(marca in MARCAS)) return json({ error: 'Marca desconocida.' }, 400);

  const hoy = new Date().toISOString().slice(0, 10);
  const desde = typeof b.desde === 'string' && FECHA.test(b.desde) ? b.desde : sumaDia(hoy, -3);
  const hasta = typeof b.hasta === 'string' && FECHA.test(b.hasta) ? b.hasta : hoy;
  if (desde > hasta) return json({ error: '«Desde» es posterior a «hasta».' }, 400);
  const max = Math.min(MAX_TOPE, Math.max(1, Math.floor(Number(b.max)) || MAX_DEFECTO));
  const modelo = MODELOS.includes(String(b.modelo)) ? String(b.modelo) : '';   // vacío: el de factura-recibida
  const soloBuzon = typeof b.buzon === 'string' ? b.buzon.trim().toLowerCase() : '';

  const sufijo = marca === 'BENSOL' ? '' : '_' + marca.toLowerCase();
  const { data: aj } = await admin.from('ajustes').select('clave, valor')
    .in('clave', ['facturas_correo_query' + sufijo, 'facturas_correo_excluir' + sufijo, 'facturas_correo_buzones' + sufijo]);
  const ajuste = (k: string) => String((aj || []).find((x) => x.clave === k + sufijo)?.valor || '').trim();

  const CID = env(marca, 'GMAIL_CLIENT_ID'), CSEC = env(marca, 'GMAIL_CLIENT_SECRET');
  const tokens = CID && CSEC ? ['', '_2', '_3', '_4', '_5'].map((s) => env(marca, 'GMAIL_REFRESH_TOKEN' + s)).filter(Boolean) : [];
  const IMAP_HOST = env(marca, 'IMAP_HOST');
  const IMAP_PORT = Number(env(marca, 'IMAP_PORT')) || 993;
  // posición n de la lista ↔ IMAP_PASS_n (por eso no se filtra antes de numerar)
  const cuentasImap = IMAP_HOST ? ajuste('facturas_correo_buzones').split(/[,;]/).slice(0, 5)
    .map((u, i) => ({ user: u.trim().toLowerCase(), pass: env(marca, `IMAP_PASS_${i + 1}`) }))
    .filter((c) => CORREO.test(c.user) && c.pass) : [];
  if (!tokens.length && !cuentasImap.length) {
    return json({ error: 'Falta configurar el correo: Gmail (GMAIL_CLIENT_ID, GMAIL_CLIENT_SECRET, GMAIL_REFRESH_TOKEN) o IMAP (IMAP_HOST, IMAP_PASS_1 y el ajuste facturas_correo_buzones).' }, 500);
  }

  // Direcciones o dominios (p. ej. la gestoría): se excluye lo que venga de, vaya a o tenga en copia.
  const excluir = ajuste('facturas_correo_excluir').split(/[,;\s]+/).map((x) => x.replace(/^@/, '').toLowerCase())
    .filter((x) => CORREO.test(x) || /^[a-z0-9.-]+\.[a-z]{2,}$/i.test(x));
  const consulta = [ajuste('facturas_correo_query') || QUERY_DEFECTO,
    ...excluir.map((x) => `-from:${x} -to:${x} -cc:${x}`),
    `after:${epoch(desde) - 7200}`, `before:${epoch(sumaDia(hasta, 1)) + 7200}`].join(' ');
  const excluida = (dir: string) => {
    const d = dir.toLowerCase();
    return excluir.some((x) => (x.includes('@') ? d === x : d.endsWith('@' + x) || d.endsWith('.' + x)));
  };

  let usados = 0, importadas = 0, omitidas = 0, cortado = false, porRevisar = 0, total = 0, yaHechos = 0;
  const errores: string[] = [];
  const buzones: string[] = [];
  const hora = () => new Date().toISOString();
  const sinTiempo = () => usados >= max || Date.now() - inicio > PRESUPUESTO_MS;

  // Pasos 2 y 3, comunes a Gmail e IMAP. `ids` en el orden en que se procesan
  // (los más antiguos primero); `cargar` lee cabeceras y adjuntos PDF de un mensaje.
  const procesarBuzon = async (buzon: string, ids: string[], cargar: (id: string) => Promise<Mensaje>) => {
    total += ids.length;

    // 2. quitar los mensajes ya terminados (fila con parte '*')
    const hechos = new Set<string>();
    for (let i = 0; i < ids.length; i += 100) {
      const { data } = await admin.from('facturas_correo_procesados').select('gmail_msg_id')
        .eq('marca', marca).eq('buzon', buzon).eq('parte', '*').in('gmail_msg_id', ids.slice(i, i + 100));
      for (const r of data || []) hechos.add(r.gmail_msg_id);
    }
    yaHechos += hechos.size;
    const pendientes = ids.filter((id) => !hechos.has(id));
    let siguiente = 0, terminados = 0;

    // 3. un mensaje por trabajador, EN_PARALELO trabajadores
    const procesarMensaje = async (msgId: string) => {
      const { de, asunto, partes } = await cargar(msgId);
      const { data: previas } = await admin.from('facturas_correo_procesados')
        .select('parte, resultado, intentos, procesado_en').eq('marca', marca).eq('buzon', buzon).eq('gmail_msg_id', msgId);
      const previa = new Map((previas || []).map((r) => [r.parte, r]));
      let completo = true;
      for (const p of partes) {
        const clave = p.clave;
        const r = previa.get(clave);
        if (r && (r.resultado === 'ok' || r.resultado === 'omitido')) continue;
        if (r && r.resultado === 'error' && r.intentos >= MAX_INTENTOS) continue;
        if (r && r.resultado === 'en_curso' && Date.now() - new Date(r.procesado_en).getTime() < 15 * 60_000) { completo = false; continue; }
        if (usados >= max) { completo = false; cortado = true; break; }
        usados++;
        const intentos = (r?.intentos || 0) + 1;
        const fila = { marca, buzon, gmail_msg_id: msgId, parte: clave, nombre: p.filename.slice(0, 200), correo_de: de, correo_asunto: asunto, intentos };
        await admin.from('facturas_correo_procesados').upsert({ ...fila, resultado: 'en_curso', detalle: null, procesado_en: hora() }, { onConflict: 'marca,buzon,gmail_msg_id,parte' });

        let resultado = 'ok', detalle: string | null = null, facturaId: string | null = null, huella: string | null = null;
        try {
          if (p.size > MAX_BYTES) { resultado = 'omitido'; detalle = 'PDF de más de 10 MB'; }
          else {
            const pdf = await p.leer();
            huella = await sha256(pdf);
            const { data: igual } = await admin.from('facturas_correo_procesados').select('buzon, gmail_msg_id')
              .eq('marca', marca).eq('sha256', huella).eq('resultado', 'ok').limit(1);
            if (igual?.length) { resultado = 'omitido'; detalle = `mismo PDF ya importado (${igual[0].buzon})`; }
            else {
              const r2 = await fetch(`${URL_SB}/functions/v1/factura-recibida`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'x-clave': CRON },
                body: JSON.stringify({ accion: 'extraer', marca, pdf_base64: pdf, gmail_msg_id: msgId, correo_de: de, correo_asunto: asunto, ...(modelo ? { modelo } : {}) }),
              });
              const res = await r2.json().catch(() => ({}));
              if (r2.ok && res.factura?.id) { facturaId = res.factura.id; importadas++; }
              else if (r2.status >= 400 && r2.status < 500) { resultado = 'omitido'; detalle = res.error || String(r2.status); }   // p. ej. «Eso no es un PDF»
              else { resultado = 'error'; detalle = res.error || String(r2.status); }
            }
          }
        } catch (e) { resultado = 'error'; detalle = (e as Error).message || 'error'; }
        if (resultado === 'omitido') omitidas++;
        if (resultado === 'error') { errores.push(`${p.filename}: ${detalle}`); if (intentos < MAX_INTENTOS) completo = false; }
        await admin.from('facturas_correo_procesados').update({ resultado, detalle, factura_id: facturaId, sha256: huella, procesado_en: hora() })
          .eq('marca', marca).eq('buzon', buzon).eq('gmail_msg_id', msgId).eq('parte', clave);
      }
      if (completo) {
        await admin.from('facturas_correo_procesados').upsert({ marca, buzon, gmail_msg_id: msgId, parte: '*', nombre: partes.length ? null : '(sin PDF)', correo_de: de, correo_asunto: asunto, resultado: 'ok', procesado_en: hora() }, { onConflict: 'marca,buzon,gmail_msg_id,parte' });
        terminados++;
      }
    };
    const trabajador = async () => {
      while (siguiente < pendientes.length) {
        if (sinTiempo()) { cortado = true; return; }
        const msgId = pendientes[siguiente++];
        try { await procesarMensaje(msgId); } catch (e) { errores.push(`mensaje ${msgId}: ${(e as Error).message || 'error'}`); }
      }
    };
    await Promise.all(Array.from({ length: EN_PARALELO }, trabajador));
    porRevisar += Math.max(0, pendientes.length - terminados);
  };

  try {
    // --- Gmail ---------------------------------------------------------------
    for (const refresh of tokens) {
      if (sinTiempo()) { cortado = true; break; }
      const token = await tokenDeGoogle(CID, CSEC, refresh);
      const buzon = String((await gmail(token, '/profile')).emailAddress || '').toLowerCase();
      if (!buzon || (soloBuzon && buzon !== soloBuzon)) continue;
      buzones.push(buzon);

      // 1. ids de los mensajes (todas las páginas; tope de seguridad 5.000)
      const ids: string[] = [];
      let pagina = '';
      do {
        const d = await gmail(token, `/messages?maxResults=500&q=${encodeURIComponent(consulta)}${pagina ? '&pageToken=' + encodeURIComponent(pagina) : ''}`);
        for (const m of d.messages || []) ids.push(m.id);
        pagina = d.nextPageToken || '';
      } while (pagina && ids.length < 5000);

      await procesarBuzon(buzon, ids.reverse(), async (msgId) => {   // Gmail da los más nuevos primero
        const m = await gmail(token, `/messages/${msgId}?format=full`);
        return {
          de: cabecera(m, 'from').slice(0, 200), asunto: cabecera(m, 'subject').slice(0, 300),
          // el attachmentId de Gmail cambia en cada lectura: la clave es parte + nombre
          partes: adjuntosPdf(m.payload).map((p) => ({
            clave: `${p.partId}|${p.filename}`.slice(0, 300), filename: p.filename, size: p.size,
            leer: async () => b64urlAB64(p.data || (await gmail(token, `/messages/${msgId}/attachments/${p.attachmentId}`)).data || ''),
          })),
        };
      });
    }

    // --- IMAP (opcional) -------------------------------------------------------
    // deno-lint-ignore no-explicit-any
    let ImapFlow: any = null;
    for (const cta of cuentasImap) {
      if (sinTiempo()) { cortado = true; break; }
      if (soloBuzon && cta.user !== soloBuzon) continue;
      buzones.push(cta.user);
      ImapFlow = ImapFlow || (await import('npm:imapflow@2.11.0')).ImapFlow;
      const cli = new ImapFlow({ host: IMAP_HOST, port: IMAP_PORT, secure: true, auth: { user: cta.user, pass: cta.pass }, logger: false, disableAutoIdle: true });
      try {
        await cli.connect();
        const cerrojo = await cli.getMailboxLock('INBOX', { readOnly: true });
        try {
          const uv = String(cli.mailbox?.uidValidity ?? '0');
          // SINCE/BEFORE son fechas sin hora (día del servidor); BEFORE excluye ese día.
          const uids: number[] = (await cli.search({ since: new Date(desde + 'T00:00:00Z'), before: new Date(sumaDia(hasta, 1) + 'T00:00:00Z') }, { uid: true })) || [];
          const mensajes = new Map<string, Mensaje>();   // por id; UID ascendente = más antiguos primero
          // descargas de una en una por la misma conexión
          let cola: Promise<unknown> = Promise.resolve();
          const enCola = <T>(f: () => Promise<T>): Promise<T> => { const r = cola.then(f, f); cola = r.catch(() => {}); return r; };
          if (uids.length) {
            for await (const m of cli.fetch(uids.slice(-5000), { uid: true, envelope: true, bodyStructure: true }, { uid: true })) {
              const env_ = m.envelope || {};
              const dirs: Direccion[] = [...(env_.from || []), ...(env_.to || []), ...(env_.cc || [])];
              if (dirs.some((d) => d.address && excluida(d.address))) continue;
              const pdfs = pdfsImap(m.bodyStructure);
              const asunto = String(env_.subject || '').slice(0, 300);
              if (!pdfs.length || !(PALABRAS.test(asunto) || pdfs.some((p) => PALABRAS.test(p.filename)))) continue;
              const id = String(env_.messageId || '').trim().replace(/^<|>$/g, '').slice(0, 250) || `${uv}:${m.uid}`;
              if (mensajes.has(id)) continue;
              const f: Direccion = (env_.from || [])[0] || {};
              const uid = String(m.uid);
              mensajes.set(id, {
                de: (f.name ? `${f.name} <${f.address || ''}>` : String(f.address || '')).slice(0, 200), asunto,
                partes: pdfs.map((p) => ({
                  clave: `${p.part}|${p.filename}`.slice(0, 300), filename: p.filename, size: p.size,
                  leer: () => enCola(async () => {
                    const { content } = await cli.download(uid, p.part, { uid: true });
                    const trozos: Uint8Array[] = [];
                    for await (const t of content) trozos.push(t);
                    return Buffer.concat(trozos).toString('base64');
                  }),
                })),
              });
            }
          }
          await procesarBuzon(cta.user, [...mensajes.keys()], async (id) => mensajes.get(id)!);
        } finally { cerrojo.release(); }
      } catch (e) {
        // deno-lint-ignore no-explicit-any
        const x = e as any;
        errores.push(`${cta.user} (IMAP): ${x?.responseText || x?.message || 'error'}`);
      } finally { await cli.logout().catch(() => cli.close?.()); }
    }

    if (soloBuzon && !buzones.length) return json({ error: `No hay token de Gmail ni cuenta IMAP para ${soloBuzon}.` }, 400);
    const quedan = cortado || porRevisar > 0;
    return json({ ok: true, desde, hasta, buzones, mensajes: total, ya_hechos: yaHechos, importadas, omitidas, errores: errores.slice(0, 20), quedan, por_revisar: porRevisar });
  } catch (e) {
    return json({ error: (e as Error).message || 'error', importadas, buzones }, 502);
  }
});
