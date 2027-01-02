// Parte diario por medición (etapa237): la página del jefe de obra. Aislada de la app de BENSOL: solo lee y escribe
// las tablas med_* (RLS) y no recibe precios. El día es el de la obra, lo dice el servidor (v_med_hoy).
// Lo escrito se guarda en el móvil según se teclea; sin red queda ahí y se envía al volver, si sigue siendo el mismo día.
import { supabase } from './supabase-client.js';
import { leerTodo } from './paginar.js';

const raiz = document.getElementById('m');
const esc = (t) => String(t ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const ok = ({ data, error }) => { if (error) throw error; return data; };
const n = (x) => Number(x || 0).toLocaleString('es-AR', { maximumFractionDigits: 3 });
const dia = (f) => new Date(f + 'T12:00').toLocaleDateString('es-AR', { weekday: 'long', day: 'numeric', month: 'long' });
// «12,5», «12.5» y «1.234,5». Con texto que no es un número, NaN.
const numero = (t) => {
  let s = String(t ?? '').trim().replace(/\s/g, '');
  if (!s) return 0;
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
  return /^\d+(\.\d+)?$/.test(s) ? Number(s) : NaN;
};
const leerLocal = (k) => { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } };
const guardarLocal = (k, v) => { try { if (v == null) localStorage.removeItem(k); else localStorage.setItem(k, JSON.stringify(v)); } catch { /* sin sitio: sigue en pantalla */ } };
const sinRed = (e) => !navigator.onLine || /fetch|network|load failed/i.test(String(e && e.message || ''));

const E = { vista: 'cargando', yo: null, obra: null, hoy: '', partidas: [], partes: [], fotos: [], urls: {}, buscar: '', aviso: null, ocupado: false, pestana: 'hoy', b: null };
const claveB = () => `med_borrador_${E.yo.id}_${E.obra.id}`;
const claveD = () => `med_datos_${E.yo.user_id}`;
const parteHoy = () => E.partes.find((p) => p.fecha === E.hoy && p.autor_id === E.yo.id) || null;

// ---------- datos ----------
async function arrancar() {
  const { data } = await supabase.auth.getSession();
  const u = data && data.session && data.session.user;
  if (!u) { E.vista = 'entrar'; return pintar(); }
  try {
    const yo = ok(await supabase.from('empleados').select('id,nombre,rol,user_id').eq('user_id', u.id).maybeSingle());
    if (!yo) { await supabase.auth.signOut({ scope: 'local' }); E.vista = 'entrar'; return pintar(); }
    if (yo.rol !== 'jefe_obra') { location.replace('./'); return; }
    E.yo = yo;
    await cargar();
  } catch (e) {
    const g = leerLocal('med_datos_' + u.id);
    if (!sinRed(e) || !g) { E.vista = 'error'; E.aviso = ['ko', sinRed(e) ? 'No hay conexión y este móvil todavía no tiene la obra guardada.' : 'No se pudo cargar: ' + e.message]; return pintar(); }
    Object.assign(E, g, { vista: 'obra', aviso: ['', 'Sin conexión: puedes escribir el parte. Se envía cuando vuelva la red.'] });
    ponerBorrador();
  }
  pintar();
}
async function cargar() {
  const obras = ok(await supabase.from('med_obras').select('id,nombre,ubicacion').eq('activa', true).order('creado_en').limit(1));
  if (!obras.length) { E.vista = 'error'; E.aviso = ['', 'Todavía no hay ninguna obra abierta. Avisa a Administración.']; return; }
  E.obra = obras[0];
  const [hoy, partidas, partes] = await Promise.all([
    supabase.from('v_med_hoy').select('hoy').eq('obra_id', E.obra.id).single().then(ok),
    leerTodo(() => supabase.from('v_med_avance').select('id,capitulo_codigo,capitulo,codigo,resumen,unidad,medicion,ejecutado,activa').eq('obra_id', E.obra.id).order('orden').order('id')),
    supabase.from('med_partes').select('id,fecha,autor_id,personal,incidencias,actualizado_en,med_parte_lineas(partida_id,cantidad),med_parte_fotos(id,ruta)').eq('obra_id', E.obra.id).order('fecha', { ascending: false }).limit(60).then(ok),
  ]);
  Object.assign(E, { hoy: hoy.hoy, partidas, partes, vista: 'obra' });
  guardarLocal(claveD(), { yo: E.yo, obra: E.obra, hoy: E.hoy, partidas, partes });
  ponerBorrador();
  await cargarFotos();
}
// El borrador del móvil manda si es de hoy y parte de la misma versión; si no, lo que hay en el servidor.
function ponerBorrador() {
  const p = parteHoy(), g = leerLocal(claveB());
  if (g && g.fecha === E.hoy && (g.version || null) === ((p && p.actualizado_en) || null)) { E.b = g; return; }
  if (g && g.fecha !== E.hoy && g.sucio) E.aviso = ['ko', `El parte del ${dia(g.fecha)} no se llegó a enviar y ese día ya está cerrado. Pásale estos datos a Administración: ${resumenDe(g)}`];
  E.b = p ? { id: p.id, fecha: p.fecha, version: p.actualizado_en, personal: String(p.personal), incidencias: p.incidencias, lineas: Object.fromEntries(p.med_parte_lineas.map((l) => [l.partida_id, String(l.cantidad).replace('.', ',')])) }
    : { id: crypto.randomUUID(), fecha: E.hoy, version: null, personal: '', incidencias: '', lineas: {} };
}
const resumenDe = (b) => [`personal ${b.personal || '—'}`, ...Object.entries(b.lineas).filter(([, v]) => v).map(([id, v]) => { const p = E.partidas.find((x) => x.id === id); return p ? `${p.codigo}: ${v} ${p.unidad}` : ''; }), b.incidencias].filter(Boolean).join(' · ');
async function cargarFotos() {
  const p = parteHoy();
  E.fotos = p ? p.med_parte_fotos : [];
  const faltan = E.fotos.filter((f) => !E.urls[f.ruta]).map((f) => f.ruta);
  if (!faltan.length) return;
  const { data } = await supabase.storage.from('medicion').createSignedUrls(faltan, 3600);
  for (const x of data || []) if (x.signedUrl) E.urls[x.path] = x.signedUrl;
}

// ---------- cuentas ----------
// Acumulado = lo del servidor sin lo que ya hay guardado en este parte + lo escrito ahora.
function cuentas(p) {
  const g = parteHoy(), l = g && g.med_parte_lineas.find((x) => x.partida_id === p.id);
  const hoy = numero(E.b.lineas[p.id]), total = Number(p.ejecutado) - Number(l ? l.cantidad : 0) + (Number.isNaN(hoy) ? 0 : hoy);
  const med = Number(p.medicion);
  return { hoy, total, med, pct: med ? (total / med) * 100 : null, pasa: total > med + 1e-9, mal: Number.isNaN(hoy) };
}

// ---------- pantallas ----------
const avisoHtml = () => (E.aviso ? `<div class="m-aviso ${E.aviso[0]}" role="${E.aviso[0] === 'ko' ? 'alert' : 'status'}">${esc(E.aviso[1])}</div>` : '');
function pintar() {
  raiz.innerHTML = E.vista === 'entrar' ? vEntrar() : E.vista === 'obra' ? vObra()
    : `<div class="m-entrar"><h1 class="h1">Parte de obra</h1>${avisoHtml() || '<p>Cargando…</p>'}${E.vista === 'error' ? '<button class="btn" data-a="reintentar">Reintentar</button><button class="m-enlace" data-a="salir">Cerrar sesión</button>' : ''}</div>`;
}
const vEntrar = () => `<form class="m-entrar" data-f="entrar"><h1 class="h1">Parte de obra</h1><p class="sub">Entra con el correo y el PIN que te ha dado Administración.</p>${avisoHtml()}
  <label class="m-campo"><span>Correo</span><input class="inp" name="correo" type="email" autocomplete="username" required value="${esc(leerLocal('med_correo') || '')}"></label>
  <label class="m-campo"><span>PIN</span><input class="inp m-pin" name="pin" type="password" inputmode="numeric" maxlength="4" autocomplete="current-password" required></label>
  <p><button class="btn" ${E.ocupado ? 'disabled' : ''}>${E.ocupado ? 'Comprobando…' : 'Entrar'}</button></p></form>`;

function vObra() {
  return `<header class="m-cab"><div><div class="m-crece"><b>${esc(E.obra.nombre)}</b><span class="sub">${esc(E.yo.nombre)} · jefe de obra</span></div><button class="m-enlace" data-a="salir">Salir</button></div></header>
  <main class="m-pag"><nav class="m-tabs" aria-label="Pantallas"><button data-a="tab" data-t="hoy" aria-pressed="${E.pestana === 'hoy'}">Parte de hoy</button><button data-a="tab" data-t="antes" aria-pressed="${E.pestana === 'antes'}">Partes enviados</button></nav>
  ${avisoHtml()}${E.pestana === 'hoy' ? vHoy() : vAntes()}</main>
  ${E.pestana === 'hoy' ? `<div class="m-pie"><div><button class="btn" data-a="guardar" ${E.ocupado ? 'disabled' : ''}>${E.ocupado ? 'Enviando…' : parteHoy() ? 'Guardar cambios' : 'Enviar parte'}</button></div></div>` : ''}`;
}
function vHoy() {
  const p = parteHoy();
  return `<h1 class="h1">${esc(dia(E.hoy))}</h1>
  <p class="sub">${p ? 'Parte enviado. Puedes cambiarlo hasta que acabe el día.' : 'Escribe lo ejecutado hoy en cada partida. Lo que no se ha hecho, en blanco.'}</p>
  <label class="m-campo"><span>Personal en obra (número de personas)</span><input class="inp" data-c="personal" inputmode="numeric" maxlength="3" value="${esc(E.b.personal)}"></label>
  <h2 class="m-tit">Medición de hoy</h2>
  <input class="inp" data-c="buscar" type="search" aria-label="Buscar partida" placeholder="Buscar por código o nombre" value="${esc(E.buscar)}">
  <div id="m-lista">${lista()}</div>
  <label class="m-campo"><span>Incidencias</span><textarea class="inp" data-c="incidencias" rows="4" maxlength="4000" placeholder="Lluvia, falta de material, visitas…">${esc(E.b.incidencias)}</textarea></label>
  <h2 class="m-tit">Fotos</h2>
  ${p ? `<div class="m-fotos">${E.fotos.map((f) => `<figure>${E.urls[f.ruta] ? `<img src="${esc(E.urls[f.ruta])}" alt="Foto del parte">` : ''}<button data-a="quitarFoto" data-id="${esc(f.id)}">Quitar</button></figure>`).join('')}</div>
    <button class="btn btn-2" data-a="foto" ${E.ocupado ? 'disabled' : ''}>Añadir fotos</button>` : '<p class="sub">Envía primero el parte y después añade las fotos.</p>'}`;
}
function lista() {
  const q = E.buscar.trim().toLowerCase();
  const filas = E.partidas.filter((p) => (p.activa || E.b.lineas[p.id]) && (!q || `${p.codigo} ${p.resumen} ${p.capitulo}`.toLowerCase().includes(q)));
  if (!E.partidas.length) return '<p class="m-aviso">El presupuesto todavía no está cargado. Puedes enviar el parte con el personal y las incidencias.</p>';
  if (!filas.length) return '<p class="sub">Ninguna partida con ese texto.</p>';
  let cap = null;
  return filas.map((p) => {
    const k = p.capitulo_codigo + p.capitulo, t = k !== cap && k ? `<h3 class="m-cap">${esc([p.capitulo_codigo, p.capitulo].filter(Boolean).join(' · '))}</h3>` : '';
    cap = k;
    return `${t}<div class="${claseDe(p)}" data-p="${esc(p.id)}"><b>${esc(p.codigo)}</b> ${esc(p.resumen)}
      <div class="m-par-d"><div class="m-num">${cifras(p)}</div><label>Hoy (${esc(p.unidad || 'ud')})<input class="inp" data-l="${esc(p.id)}" inputmode="decimal" maxlength="14" autocomplete="off" value="${esc(E.b.lineas[p.id] || '')}"></label></div>
      <div class="m-barra"><i style="width:${Math.min(100, cuentas(p).pct || 0)}%"></i></div></div>`;
  }).join('');
}
const claseDe = (p) => { const c = cuentas(p); return 'm-par' + (c.pasa || c.mal ? ' pasa' : c.hoy ? ' con' : ''); };
const cifras = (p) => {
  const c = cuentas(p);
  return c.mal ? '<b>Escribe solo un número, por ejemplo 12,5</b>'
    : `Acumulado <b>${n(c.total)}</b> de ${n(c.med)} ${esc(p.unidad)}${c.pct == null ? '' : ` · <b>${n(Math.round(c.pct * 10) / 10)} %</b>`}${c.pasa ? `<br><b>Pasa de lo previsto en ${n(c.total - c.med)} ${esc(p.unidad)}</b>` : ''}`;
};
function vAntes() {
  if (!E.partes.length) return '<p class="sub">Todavía no hay partes enviados.</p>';
  return E.partes.map((p) => `<section class="card" style="margin-bottom:12px"><div class="h2">${esc(dia(p.fecha))}</div><p class="sub">${p.personal} personas · ${p.med_parte_fotos.length} fotos</p>
    ${p.med_parte_lineas.map((l) => { const x = E.partidas.find((y) => y.id === l.partida_id) || {}; return `<div>${esc(x.codigo)} ${esc(x.resumen)}: <b>${n(l.cantidad)} ${esc(x.unidad)}</b></div>`; }).join('')}
    ${p.incidencias ? `<p>${esc(p.incidencias)}</p>` : ''}</section>`).join('') + '<p class="sub">Para corregir un día anterior, pídelo a Administración.</p>';
}

// ---------- acciones ----------
function apuntar() { E.b.sucio = true; guardarLocal(claveB(), E.b); }
async function guardar() {
  const b = E.b;
  if (!/^\d{1,3}$/.test(b.personal.trim())) { E.aviso = ['ko', 'Escribe cuántas personas ha habido hoy en la obra (0 si nadie).', 'dato']; pintar(); scrollTo(0, 0); return; }
  const mal = E.partidas.find((p) => Number.isNaN(numero(b.lineas[p.id])));
  if (mal) { E.aviso = ['ko', `La cantidad de ${mal.codigo} no es un número.`, 'dato']; pintar(); scrollTo(0, 0); return; }
  const lineas = Object.entries(b.lineas).map(([partida_id, v]) => ({ partida_id, cantidad: numero(v) })).filter((l) => l.cantidad > 0);
  E.ocupado = true; E.aviso = null; pintar();
  try {
    const r = ok(await supabase.rpc('med_guardar_parte', { p: { id: b.id, obra_id: E.obra.id, fecha: b.fecha, personal: Number(b.personal), incidencias: b.incidencias, lineas, version: b.version } }));
    guardarLocal(claveB(), null);
    const pasa = r.exceso || [];
    E.aviso = pasa.length ? ['', `Parte guardado. Pasa de la medición prevista: ${pasa.map((x) => `${x.codigo} (${n(x.ejecutado)} de ${n(x.medicion)} ${x.unidad})`).join(', ')}.`] : ['ok', 'Parte guardado.'];
    await cargar().catch((e) => { if (!sinRed(e)) throw e; });
  } catch (e) {
    // Si la respuesta se perdió pero el parte entró, al recargar se ve en el servidor.
    E.aviso = sinRed(e) ? ['', 'Sin conexión: el parte está guardado en este móvil y se enviará al volver la red. Tiene que salir hoy.'] : ['ko', e.message];
    E.b.pendiente = sinRed(e); guardarLocal(claveB(), E.b);
  }
  E.ocupado = false; pintar(); scrollTo(0, 0);
}
async function reducir(file) {
  const img = await createImageBitmap(file, { imageOrientation: 'from-image' });
  const k = Math.min(1, 1600 / Math.max(img.width, img.height)), c = document.createElement('canvas');
  c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
  c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
  return new Promise((si, no) => c.toBlob((b) => (b ? si(b) : no(new Error('No se pudo leer la foto.'))), 'image/jpeg', 0.75));
}
async function subirFotos(archivos) {
  const p = parteHoy(); if (!p || !archivos.length) return;
  E.ocupado = true; E.aviso = null; pintar();
  let bien = 0, fallo = null;
  for (const f of archivos) {
    try {
      const ruta = `${E.obra.id}/${p.id}/${crypto.randomUUID()}.jpg`;
      ok(await supabase.storage.from('medicion').upload(ruta, await reducir(f), { contentType: 'image/jpeg' }));
      ok(await supabase.from('med_parte_fotos').insert({ parte_id: p.id, ruta }));
      bien++;
    } catch (e) { fallo = e; }
  }
  const b = E.b;   // recargar no debe perder lo que se está escribiendo
  try { await cargar(); if (b.sucio) E.b = b; } catch (e) { fallo = fallo || e; }
  E.aviso = fallo ? ['ko', `${bien} de ${archivos.length} fotos subidas. ${sinRed(fallo) ? 'Falta conexión: prueba otra vez.' : fallo.message}`] : ['ok', bien === 1 ? 'Foto añadida.' : `${bien} fotos añadidas.`];
  E.ocupado = false; pintar();
}
const A = {
  reintentar: () => { E.vista = 'cargando'; E.aviso = null; pintar(); arrancar(); },
  salir: async () => {
    if (E.b && E.b.sucio && E.salir !== true) { E.salir = true; E.aviso = ['', 'Hay cambios sin enviar en este móvil. Pulsa «Salir» otra vez para salir igualmente.']; pintar(); scrollTo(0, 0); return; }
    if (E.yo) guardarLocal(claveD(), null);
    await supabase.auth.signOut({ scope: 'local' }); location.reload();
  },
  tab: (d) => { E.pestana = d.t; pintar(); },
  guardar,
  foto: () => document.getElementById('m-foto').click(),
  quitarFoto: async (d) => {
    const f = E.fotos.find((x) => x.id === d.id); if (!f) return;
    const b = E.b;
    try {
      ok(await supabase.from('med_parte_fotos').delete().eq('id', f.id));
      await supabase.storage.from('medicion').remove([f.ruta]);
      await cargar(); if (b.sucio) E.b = b;
    } catch (e) { E.aviso = ['ko', 'No se pudo quitar: ' + e.message]; }
    pintar();
  },
};
document.addEventListener('click', (e) => { const b = e.target.closest('[data-a]'); if (b && !b.disabled) A[b.dataset.a](b.dataset); });
document.addEventListener('input', (e) => {
  const d = e.target.dataset;
  if (E.aviso && E.aviso[2]) { E.aviso = null; document.querySelector('.m-aviso')?.remove(); }   // ya lo está corrigiendo
  if (d.l) {
    E.b.lineas[d.l] = e.target.value; apuntar();
    const p = E.partidas.find((x) => x.id === d.l), caja = e.target.closest('[data-p]');
    caja.className = claseDe(p); caja.querySelector('.m-num').innerHTML = cifras(p); caja.querySelector('.m-barra i').style.width = Math.min(100, cuentas(p).pct || 0) + '%';
  } else if (d.c === 'buscar') { E.buscar = e.target.value; document.getElementById('m-lista').innerHTML = lista(); }
  else if (d.c) { E.b[d.c] = e.target.value; apuntar(); }
});
document.getElementById('m-foto').addEventListener('change', (e) => { const l = [...e.target.files]; e.target.value = ''; subirFotos(l); });
document.addEventListener('submit', async (e) => {
  e.preventDefault();
  const correo = e.target.correo.value.trim().toLowerCase(), pin = e.target.pin.value.trim();
  if (!/^\d{4}$/.test(pin)) { E.aviso = ['ko', 'El PIN son 4 números.']; return pintar(); }
  guardarLocal('med_correo', correo); E.ocupado = true; E.aviso = null; pintar();
  try {
    const { data, error } = await supabase.functions.invoke('entrar', { body: { email: correo, pin, marca: 'TUCUMAN' } });
    if (error) { const c = await error.context?.json?.().catch(() => null); throw new Error((c && c.error) || 'No se pudo entrar. Revisa la conexión.'); }
    ok(await supabase.auth.setSession({ access_token: data.access_token, refresh_token: data.refresh_token }));
    E.ocupado = false; E.vista = 'cargando'; pintar(); arrancar();
  } catch (x) { E.ocupado = false; E.aviso = ['ko', x.message]; pintar(); }
});
addEventListener('online', () => { if (E.vista === 'obra' && E.b && E.b.pendiente && !E.ocupado) guardar(); });
// Al volver a la pantalla otro día, se recarga: el día de la obra ha cambiado.
document.addEventListener('visibilitychange', () => {
  if (document.hidden || E.vista !== 'obra' || E.ocupado || !navigator.onLine) return;
  supabase.from('v_med_hoy').select('hoy').eq('obra_id', E.obra.id).single().then(({ data }) => { if (data && data.hoy !== E.hoy) A.reintentar(); });
});
if ('serviceWorker' in navigator && location.protocol.startsWith('http')) navigator.serviceWorker.register('sw.js').catch(() => {});
pintar();
arrancar();
