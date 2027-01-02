// Obra por medición (etapa237): la página del jefe de obra. Aislada de la app de BENSOL: solo lee y escribe las tablas
// med_* de las obras que tiene asignadas (RLS), con sus precios: parte diario, partes, avance valorado y presupuesto. El día es el de la obra, lo dice el servidor (v_med_hoy).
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

const E = { vista: 'cargando', yo: null, obra: null, hoy: '', partidas: [], partes: [], fotos: [], urls: {}, precios: {}, sinParte: [], cargas: [], imp: null, buscar: '', aviso: null, ocupado: false, pestana: 'hoy', b: null };
const claveB = () => `med_borrador_${E.yo.id}_${E.obra.id}`;
const claveD = () => `med_datos_${E.yo.user_id}`;
const parteHoy = () => E.partes.find((p) => p.fecha === E.hoy && p.autor_id === E.yo.id) || null;

// ---------- datos ----------
async function arrancar() {
  const { data } = await supabase.auth.getSession();
  const u = data && data.session && data.session.user;
  if (!u) { location.replace('./'); return; }   // la entrada es la de siempre (nombre y PIN)
  try {
    const yo = ok(await supabase.from('empleados').select('id,nombre,rol,user_id').eq('user_id', u.id).maybeSingle());
    if (!yo) { await supabase.auth.signOut({ scope: 'local' }); location.replace('./'); return; }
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
  const obras = ok(await supabase.from('med_obras').select('id,nombre,ubicacion,moneda').eq('activa', true).order('creado_en'));
  if (!obras.length) { E.vista = 'error'; E.aviso = ['', 'Todavía no tienes ninguna obra asignada. Avisa a Administración.']; return; }
  E.obras = obras; E.obra = obras.find((o) => o.id === (E.obra || {}).id) || obras[0];
  const [hoy, partidas, partes, precios, sinParte, cargas] = await Promise.all([
    supabase.from('v_med_hoy').select('hoy').eq('obra_id', E.obra.id).single().then(ok),
    leerTodo(() => supabase.from('v_med_avance').select('id,capitulo_codigo,capitulo,codigo,resumen,unidad,medicion,ejecutado,activa').eq('obra_id', E.obra.id).order('orden').order('id')),
    supabase.from('med_partes').select('id,fecha,autor_id,personal,incidencias,actualizado_en,med_parte_lineas(partida_id,cantidad),med_parte_fotos(id,ruta)').eq('obra_id', E.obra.id).order('fecha', { ascending: false }).then(ok),
    leerTodo(() => supabase.from('med_partida_precios').select('partida_id,precio,med_partidas!inner(obra_id)').eq('med_partidas.obra_id', E.obra.id).order('partida_id')),
    supabase.from('v_med_dias_sin_parte').select('fecha').eq('obra_id', E.obra.id).order('fecha', { ascending: false }).then(ok),
    supabase.from('med_importaciones').select('id,en,autor,moneda,resumen').eq('obra_id', E.obra.id).order('id', { ascending: false }).limit(5).then(ok),
  ]);
  Object.assign(E, { hoy: hoy.hoy, partidas, partes, precios: Object.fromEntries(precios.map((p) => [p.partida_id, Number(p.precio)])), sinParte: sinParte.map((x) => x.fecha), cargas, vista: 'obra' });
  guardarLocal(claveD(), { yo: E.yo, obra: E.obra, hoy: E.hoy, partidas, partes: partes.slice(0, 60), precios: E.precios, sinParte: E.sinParte });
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
async function cargarFotos(otro) {
  const p = parteHoy();
  E.fotos = p ? p.med_parte_fotos : [];
  const faltan = (otro ? otro.med_parte_fotos : E.fotos).filter((f) => !E.urls[f.ruta]).map((f) => f.ruta);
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
  raiz.innerHTML = E.vista === 'obra' ? vObra()
    : `<div class="m-entrar"><h1 class="h1">Parte de obra</h1>${avisoHtml() || '<p>Cargando…</p>'}${E.vista === 'error' ? '<button class="btn" data-a="reintentar">Reintentar</button><button class="m-enlace" data-a="salir">Cerrar sesión</button>' : ''}</div>`;
}
function vObra() {
  return `<header class="m-cab"><div><div class="m-crece"><b>${esc(E.obra.nombre)}</b><span class="sub">${esc(E.yo.nombre)} · jefe de obra</span></div><button class="m-enlace" data-a="salir">Salir</button></div></header>
  <main class="m-pag">${(E.obras || []).length > 1 ? `<label class="m-campo" style="margin:0 0 16px"><span>Obra</span><select class="inp" data-c="obra">${E.obras.map((o) => `<option value="${esc(o.id)}" ${o.id === E.obra.id ? 'selected' : ''}>${esc(o.nombre)}</option>`).join('')}</select></label>` : ''}
  <nav class="m-tabs" aria-label="Pantallas">${[['hoy', 'Hoy'], ['antes', 'Partes'], ['avance', 'Avance'], ['presupuesto', 'Presupuesto']].map(([k, t]) => `<button data-a="tab" data-t="${k}" aria-pressed="${E.pestana === k}">${t}</button>`).join('')}</nav>
  ${avisoHtml()}${E.pestana === 'hoy' ? vHoy() : E.pestana === 'antes' ? vAntes() : E.pestana === 'avance' ? vAvance() : vPresupuesto()}</main>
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
const dinero = (x, m = E.obra.moneda) => (x == null ? 'sin precio' : Number(x).toLocaleString('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' ' + m);
const dato = (t, v, nota) => `<div class="card"><span class="lbl">${t}</span><b>${esc(v)}</b>${nota ? `<span class="sub">${esc(nota)}</span>` : ''}</div>`;
const pct = (x) => n(Math.round(x * 10) / 10) + ' %';
function vAvance() {
  if (!E.partidas.length) return '<p class="m-aviso">El presupuesto todavía no está cargado.</p>';
  const P = E.partidas, pr = (p) => E.precios[p.id] || 0;
  const total = P.filter((p) => p.activa).reduce((t, p) => t + p.medicion * pr(p), 0), hecho = P.reduce((t, p) => t + p.ejecutado * pr(p), 0);
  const pasan = P.filter((p) => Number(p.ejecutado) > Number(p.medicion)), sin = P.filter((p) => E.precios[p.id] == null).length;
  let cap = null;
  return `<div class="m-datos">${dato('Presupuesto sin impuestos', dinero(total))}${dato('Ejecutado, valorado', dinero(hecho), total ? pct((hecho / total) * 100) + ' del presupuesto' : '')}
    ${dato('Partidas pasadas de medición', pasan.length, pasan.map((p) => p.codigo).join(', '))}${dato('Días laborables sin parte', E.sinParte.length, E.sinParte.length ? 'Último: ' + dia(E.sinParte[0]) : '')}</div>
  ${sin ? `<div class="m-aviso ko">${sin} partidas sin precio: el valorado está incompleto.</div>` : ''}
  ${P.map((p) => {
    const k = p.capitulo_codigo + p.capitulo, c = Number(p.medicion) ? (p.ejecutado / p.medicion) * 100 : 0, pasa = Number(p.ejecutado) > Number(p.medicion);
    const t = k !== cap && k ? `<h2 class="m-cap m-fila"><span>${esc([p.capitulo_codigo, p.capitulo].filter(Boolean).join(' · '))}</span><span>${dinero(P.filter((x) => x.capitulo_codigo + x.capitulo === k).reduce((s, x) => s + x.ejecutado * pr(x), 0))}</span></h2>` : '';
    cap = k;
    return `${t}<div class="m-par${pasa ? ' pasa' : ''}"><b>${esc(p.codigo)}</b> ${esc(p.resumen)}${p.activa ? '' : ' <b>(fuera del presupuesto)</b>'}
      <div class="m-fila m-num"><span><b>${n(p.ejecutado)}</b> de ${n(p.medicion)} ${esc(p.unidad)} · <b>${pct(c)}</b></span><b>${dinero(E.precios[p.id] == null ? null : p.ejecutado * pr(p))}</b></div>
      <div class="m-num">Precio ${dinero(E.precios[p.id])} · previsto ${dinero(E.precios[p.id] == null ? null : p.medicion * pr(p))}</div><div class="m-barra"><i style="width:${Math.min(100, c)}%"></i></div></div>`;
  }).join('')}`;
}
function vPresupuesto() {
  const x = E.imp;
  return `<h1 class="h1">Cargar presupuesto</h1><p class="sub">Excel (.xlsx, primera hoja) con código, resumen, unidad, medición y precio, o BC3. Antes de guardar se enseña qué cambia. Lo ya ejecutado nunca se pierde.</p>
  <label class="m-campo"><span>Moneda</span><select class="inp" data-c="moneda">${['USD', 'EUR', 'ARS'].map((m) => `<option ${m === (E.moneda || E.obra.moneda) ? 'selected' : ''}>${m}</option>`).join('')}</select></label>
  <p><button class="btn btn-2" data-a="elegirPresupuesto" ${E.ocupado ? 'disabled' : ''}>${E.ocupado ? 'Un momento…' : 'Elegir archivo'}</button></p>
  ${x ? `<h2 class="m-tit">${esc(x.nombre)}</h2><div class="m-datos">${dato('Partidas', x.r.partidas)}${dato('Total sin impuestos', dinero(x.r.total, x.moneda))}${dato('Nuevas · cambian', `${x.r.nuevas} · ${x.r.cambian}`)}${dato('Se quitan', x.r.se_quitan, x.r.se_quitan_con_avance ? `${x.r.se_quitan_con_avance} con avance: se conservan aparte` : '')}</div>
    ${x.avisos.length ? `<div class="m-aviso ko"><b>Revisa antes de guardar (${x.avisos.length}):</b>${x.avisos.slice(0, 20).map((a) => `<div>${esc(a)}</div>`).join('')}</div>` : ''}
    <button class="btn" data-a="guardarPresupuesto" ${E.ocupado ? 'disabled' : ''}>Guardar presupuesto</button> <button class="m-enlace" data-a="dejarPresupuesto">Cancelar</button>` : ''}
  ${E.cargas.length ? `<h2 class="m-tit">Últimas cargas</h2>${E.cargas.map((c) => `<p class="sub">${esc(new Date(c.en).toLocaleString('es-AR', { dateStyle: 'short', timeStyle: 'short' }))} · ${esc(c.autor)} · ${c.resumen.partidas} partidas · ${dinero(c.resumen.total, c.moneda)}</p>`).join('')}` : ''}`;
}
function vAntes() {
  const falta = E.sinParte.length ? `<div class="m-aviso"><b>Días laborables sin parte (${E.sinParte.length}):</b> ${esc(E.sinParte.slice(0, 15).map((f) => f.split('-').reverse().join('/')).join(', '))}${E.sinParte.length > 15 ? '…' : ''}. Los carga Administración.</div>` : '';
  if (!E.partes.length) return falta + '<p class="sub">Todavía no hay partes enviados.</p>';
  return falta + E.partes.map((p) => `<section class="card" style="margin-bottom:12px"><div class="h2">${esc(dia(p.fecha))}</div><p class="sub">${p.personal} personas · ${p.med_parte_fotos.length} fotos · <b>${dinero(p.med_parte_lineas.reduce((t, l) => t + l.cantidad * (E.precios[l.partida_id] || 0), 0))}</b></p>
    ${p.med_parte_lineas.map((l) => { const x = E.partidas.find((y) => y.id === l.partida_id) || {}; return `<div>${esc(x.codigo)} ${esc(x.resumen)}: <b>${n(l.cantidad)} ${esc(x.unidad)}</b></div>`; }).join('')}
    ${p.incidencias ? `<p>${esc(p.incidencias)}</p>` : ''}
    ${p.med_parte_fotos.length ? (p.med_parte_fotos.every((f) => E.urls[f.ruta]) ? `<div class="m-fotos">${p.med_parte_fotos.map((f) => `<figure><a href="${esc(E.urls[f.ruta])}" target="_blank" rel="noopener"><img src="${esc(E.urls[f.ruta])}" alt="Foto del parte"></a></figure>`).join('')}</div>` : `<button class="m-enlace" data-a="verFotos" data-id="${esc(p.id)}">Ver fotos</button>`) : ''}</section>`).join('') + '<p class="sub">Para corregir un día anterior, pídelo a Administración.</p>';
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
// El lector de Excel y BC3 solo se baja al usarlo.
async function leerPresupuesto(a) {
  E.ocupado = true; E.aviso = null; E.imp = null; pintar();
  try {
    const { leerArchivo } = await import('./medicion-import.js');
    const moneda = E.moneda || E.obra.moneda, l = await leerArchivo(a);
    E.imp = { nombre: a.name, moneda, ...l, r: ok(await supabase.rpc('med_importar', { p_obra: E.obra.id, p_filas: l.partidas, p_moneda: moneda, p_aplicar: false })) };
  } catch (e) { E.aviso = ['ko', sinRed(e) ? 'Hace falta conexión para cargar el presupuesto.' : e.message]; }
  E.ocupado = false; pintar();
}
async function conBorrador(f) { const b = E.b; await f(); if (b && b.sucio && E.b && E.b.fecha === b.fecha) E.b = b; }   // recargar no pierde lo que se está escribiendo
const A = {
  verFotos: async (d) => { await cargarFotos(E.partes.find((p) => p.id === d.id)); pintar(); },
  elegirPresupuesto: () => document.getElementById('m-archivo').click(),
  dejarPresupuesto: () => { E.imp = null; pintar(); },
  guardarPresupuesto: async () => {
    const x = E.imp; E.ocupado = true; pintar();
    try {
      ok(await supabase.rpc('med_importar', { p_obra: E.obra.id, p_filas: x.partidas, p_moneda: x.moneda, p_aplicar: true }));
      E.imp = null; E.moneda = null; await conBorrador(cargar); E.aviso = ['ok', 'Presupuesto cargado.'];
    } catch (e) { E.aviso = ['ko', sinRed(e) ? 'Se ha cortado la conexión. Comprueba en «Últimas cargas» si ha entrado.' : e.message]; }
    E.ocupado = false; pintar(); scrollTo(0, 0);
  },
  reintentar: () => { E.vista = 'cargando'; E.aviso = null; pintar(); arrancar(); },
  salir: async () => {
    if (E.b && E.b.sucio && E.salir !== true) { E.salir = true; E.aviso = ['', 'Hay cambios sin enviar en este móvil. Pulsa «Salir» otra vez para salir igualmente.']; pintar(); scrollTo(0, 0); return; }
    if (E.yo) guardarLocal(claveD(), null);
    await supabase.auth.signOut({ scope: 'local' }); location.replace('./');
  },
  tab: (d) => { E.pestana = d.t; E.aviso = null; pintar(); },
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
  else if (d.c === 'moneda') { E.moneda = e.target.value; E.imp = null; pintar(); }
  else if (d.c === 'obra') { E.obra = E.obras.find((o) => o.id === e.target.value); E.imp = null; E.moneda = null; E.aviso = null; cargar().catch((x) => { E.aviso = ['ko', x.message]; }).then(pintar); }
  else if (d.c) { E.b[d.c] = e.target.value; apuntar(); }
});
document.getElementById('m-archivo').addEventListener('change', (e) => { const a = e.target.files[0]; e.target.value = ''; if (a) leerPresupuesto(a); });
document.getElementById('m-foto').addEventListener('change', (e) => { const l = [...e.target.files]; e.target.value = ''; subirFotos(l); });
addEventListener('online', () => { if (E.vista === 'obra' && E.b && E.b.pendiente && !E.ocupado) guardar(); });
// Al volver a la pantalla otro día, se recarga: el día de la obra ha cambiado.
document.addEventListener('visibilitychange', () => {
  if (document.hidden || E.vista !== 'obra' || E.ocupado || !navigator.onLine) return;
  supabase.from('v_med_hoy').select('hoy').eq('obra_id', E.obra.id).single().then(({ data }) => { if (data && data.hoy !== E.hoy) A.reintentar(); });
});
if ('serviceWorker' in navigator && location.protocol.startsWith('http')) navigator.serviceWorker.register('sw.js').catch(() => {});
pintar();
arrancar();
