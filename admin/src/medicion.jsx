// Obra por medición (etapa237): espacio aislado, solo Administración. Avance valorado por partida, partes por día,
// carga del presupuesto y acceso de los jefes de obra. Nada de aquí entra en Obras, Facturación ni Tesorería.
import { useEffect, useMemo, useState } from 'preact/hooks';
import { supabase, leer, leerTodo, ESPACIO } from './datos.js';
import { leerArchivo, totalDe } from '../../medicion-import.js';
import { Campo, Esqueleto, Estado, Kpi, Vacio } from './comun.jsx';
import { fecha, num, pct, porId } from './util.js';

const PESTANAS = [['avance', 'Avance'], ['partes', 'Partes'], ['presupuesto', 'Presupuesto'], ['jefes', 'Jefes de obra']];
const DIAS = ['L', 'M', 'X', 'J', 'V', 'S', 'D'];
const dinero = (n, moneda) => (n == null ? '—' : Number(n).toLocaleString('es-ES', { style: 'currency', currency: moneda, currencyDisplay: 'code', useGrouping: 'always' }));
const aNumero = (t) => { let s = String(t ?? '').trim(); if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.'); return /^\d+(\.\d+)?$/.test(s) ? Number(s) : s ? NaN : 0; };
const Aviso = ({ a }) => a && <div class={'aviso ' + (a[0] === 'ok' ? 'aviso-ok' : 'aviso-error')} role={a[0] === 'ok' ? 'status' : 'alert'}>{a[1]}</div>;

export function Medicion({ vista }) {
  const [d, setD] = useState(null);
  const [aviso, setAviso] = useState(null);
  const cargar = async () => {
    const [obras, gente] = await Promise.all([
      leer(supabase.from('med_obras').select('*').order('creado_en')),
      leer(supabase.from('empleados').select('id,nombre,nombre_completo,email,activo,user_id').eq('marca', ESPACIO).order('nombre')),
    ]);
    const obra = obras.find((o) => o.activa) || obras[0];
    if (!obra) { setD({ obra: null, gente }); return; }
    const [partidas, precios, partes, sinParte, hoy, jefes, cargas] = await Promise.all([
      leerTodo(() => supabase.from('v_med_avance').select('*').eq('obra_id', obra.id).order('orden').order('id')),
      leerTodo(() => supabase.from('med_partida_precios').select('partida_id,precio').order('partida_id')),
      leerTodo(() => supabase.from('med_partes').select('*,med_parte_lineas(partida_id,cantidad),med_parte_fotos(id,ruta),med_parte_ediciones(id,en,motivo)').eq('obra_id', obra.id).order('fecha', { ascending: false }).order('id')),
      leer(supabase.from('v_med_dias_sin_parte').select('fecha').eq('obra_id', obra.id).order('fecha', { ascending: false })),
      leer(supabase.from('v_med_hoy').select('hoy').eq('obra_id', obra.id).single()),
      leer(supabase.from('med_obra_jefes').select('empleado_id').eq('obra_id', obra.id)),
      leer(supabase.from('med_importaciones').select('id,en,autor,moneda,resumen').eq('obra_id', obra.id).order('id', { ascending: false }).limit(10)),
    ]);
    const pr = new Map(precios.map((p) => [p.partida_id, Number(p.precio)]));
    setD({ obra, gente, jefes: new Set(jefes.map((x) => x.empleado_id)), cargas, partes, sinParte: sinParte.map((x) => x.fecha), hoy: hoy.hoy, partidas: partidas.map((p) => ({ ...p, medicion: Number(p.medicion), ejecutado: Number(p.ejecutado), precio: pr.get(p.id) ?? null })) });
  };
  const recargar = (a) => { setAviso(a || null); return cargar().catch((e) => { setAviso(['ko', 'No se pudo cargar: ' + e.message]); setD((x) => x || { obra: null, gente: [] }); }); };
  useEffect(() => { recargar(); }, []);
  if (!d) return <Esqueleto n={10} />;
  const v = PESTANAS.some(([k]) => k === vista) ? vista : 'avance';
  const p = { d, recargar, fallo: (e) => setAviso(['ko', e.message || String(e)]) };
  return (
    <div class="pagina-med">
      <div class="cab cab-obra"><div><h1>{d.obra ? d.obra.nombre : 'Obra por medición'}</h1>{d.obra && <div class="sub">{[d.obra.ubicacion, `hoy en la obra: ${fecha(d.hoy)}`, d.obra.moneda].filter(Boolean).join(' · ')}</div>}</div></div>
      <nav class="pestanas" aria-label="Obra por medición">{PESTANAS.map(([k, t]) => <a href={`#/medicion/${k}`} class={k === v ? 'on' : ''} aria-current={k === v ? 'page' : undefined}>{t}</a>)}</nav>
      <Aviso a={aviso} />
      {v === 'jefes' ? <Jefes {...p} /> : !d.obra ? <NuevaObra {...p} /> : v === 'partes' ? <Partes {...p} /> : v === 'presupuesto' ? <Presupuesto {...p} /> : <Avance {...p} />}
    </div>
  );
}

function NuevaObra({ recargar, fallo }) {
  const [f, setF] = useState({ nombre: '', ubicacion: '', moneda: 'USD', inicio: '' });
  const poner = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const crear = async (e) => {
    e.preventDefault();
    try { await leer(supabase.from('med_obras').insert(f)); await recargar(['ok', 'Obra creada. Carga ahora el presupuesto.']); } catch (x) { fallo(x); }
  };
  return (
    <form class="ficha med-form" onSubmit={crear}>
      <h2>Crear la obra</h2>
      <Campo k="Nombre"><input required value={f.nombre} onInput={poner('nombre')} /></Campo>
      <Campo k="Lugar"><input value={f.ubicacion} onInput={poner('ubicacion')} /></Campo>
      <Campo k="Moneda del presupuesto"><select value={f.moneda} onChange={poner('moneda')}><option>USD</option><option>EUR</option><option>ARS</option></select></Campo>
      <Campo k="Primer día de obra"><input type="date" required value={f.inicio} onInput={poner('inicio')} /></Campo>
      <div class="acciones"><button class="btn btn-pri">Crear obra</button></div>
    </form>
  );
}

// ---------- Avance ----------
function Avance({ d }) {
  const { obra, partidas } = d;
  const t = useMemo(() => {
    const vig = partidas.filter((p) => p.activa);
    return { total: vig.reduce((s, p) => s + p.medicion * (p.precio || 0), 0), hecho: partidas.reduce((s, p) => s + p.ejecutado * (p.precio || 0), 0),
      exceso: partidas.filter((p) => p.ejecutado > p.medicion), sinPrecio: partidas.filter((p) => p.precio == null).length };
  }, [partidas]);
  if (!partidas.length) return <Vacio>Todavía no hay presupuesto. <a href="#/medicion/presupuesto">Cargar presupuesto</a></Vacio>;
  const $ = (n) => dinero(n, obra.moneda);
  let cap = null;
  return (
    <>
      <div class="tarjetas">
        <Kpi e="Presupuesto (sin impuestos)" v={$(t.total)} />
        <Kpi e="Ejecutado, valorado" v={$(t.hecho)} nota={t.total ? pct((t.hecho / t.total) * 100) + ' del presupuesto' : null} />
        <Kpi e="Partidas pasadas de medición" v={t.exceso.length} nota={t.exceso.length ? t.exceso.map((p) => p.codigo).join(', ') : 'Ninguna'} aviso={!!t.exceso.length} />
        <Kpi e="Días laborables sin parte" v={d.sinParte.length} nota={d.sinParte.length ? 'Último: ' + fecha(d.sinParte[0]) : 'Al día'} aviso={!!d.sinParte.length} href="#/medicion/partes" />
      </div>
      {t.sinPrecio > 0 && <div class="aviso aviso-error">{t.sinPrecio} partidas sin precio: el valorado está incompleto.</div>}
      <div class="tabla-caja"><table class="tabla med-tabla">
        <thead><tr><th class="c-codigo">Código</th><th>Partida</th><th class="num">Previsto</th><th class="num">Ejecutado</th><th class="num">%</th><th class="num">Precio</th><th class="num">Valorado</th></tr></thead>
        <tbody>{partidas.map((p) => {
          const k = p.capitulo_codigo + p.capitulo, nuevo = k && k !== cap; cap = k;
          const de = partidas.filter((x) => x.capitulo_codigo + x.capitulo === k);
          return <>
            {nuevo && <tr class="grupo"><td colSpan={6}><b>{[p.capitulo_codigo, p.capitulo].filter(Boolean).join(' · ')}</b></td><td class="num"><b>{$(de.reduce((s, x) => s + x.ejecutado * (x.precio || 0), 0))}</b></td></tr>}
            <tr key={p.id} class="med-fila"><td>{p.codigo}</td><td>{p.resumen}{!p.activa && <span class="chip">Fuera del presupuesto</span>}</td>
              <td class="num">{num(p.medicion, 3)} {p.unidad}</td><td class="num">{num(p.ejecutado, 3)} {p.unidad}</td>
              <td class="num">{p.ejecutado > p.medicion ? <Estado tono="ko">{p.medicion ? pct((p.ejecutado / p.medicion) * 100) : 'Exceso'}</Estado> : pct(p.medicion ? (p.ejecutado / p.medicion) * 100 : 0)}</td>
              <td class="num">{$(p.precio)}</td><td class="num">{$(p.precio == null ? null : p.ejecutado * p.precio)}</td></tr></>;
        })}</tbody>
      </table></div>
    </>
  );
}

// ---------- Partes ----------
function Partes({ d, recargar, fallo }) {
  const [edit, setEdit] = useState(null);
  const [urls, setUrls] = useState({});
  const { obra, partes, partidas, gente, sinParte } = d;
  const autor = (id) => { const e = porId(gente, id); return e ? e.nombre_completo || e.nombre : 'Administración'; };
  const val = (p) => p.med_parte_lineas.reduce((s, l) => s + Number(l.cantidad) * ((porId(partidas, l.partida_id) || {}).precio || 0), 0);
  const verFotos = async (p) => {
    try { const r = await leer(supabase.storage.from('medicion').createSignedUrls(p.med_parte_fotos.map((f) => f.ruta), 600)); setUrls({ ...urls, [p.id]: r.map((x) => x.signedUrl).filter(Boolean) }); } catch (e) { fallo(e); }
  };
  const libre = async (f) => {
    try { await leer(supabase.from('med_obras').update({ dias_libres: [...obra.dias_libres, f] }).eq('id', obra.id)); await recargar(['ok', `${fecha(f)}: marcado como día sin trabajo.`]); } catch (e) { fallo(e); }
  };
  const nuevo = (f) => setEdit({ id: crypto.randomUUID(), fecha: f, autor_id: (gente.find((g) => g.activo !== false && d.jefes.has(g.id)) || {}).id, version: null, personal: '', incidencias: '', lineas: {} });
  if (edit) return <EditarParte d={d} p={edit} autor={autor(edit.autor_id)} cerrar={() => setEdit(null)} alGuardar={(a) => { setEdit(null); return recargar(a); }} />;
  return (
    <>
      {sinParte.length > 0 && <section class="ficha med-falta"><h2>Días laborables sin parte ({sinParte.length})</h2>
        {sinParte.slice(0, 15).map((f) => <div class="med-dia"><b>{fecha(f)}</b><button class="btn btn-sec btn-peq" onClick={() => nuevo(f)}>Cargar parte</button><button class="btn btn-ter btn-peq" onClick={() => libre(f)}>No se trabajó</button></div>)}
        {sinParte.length > 15 && <div class="sub">y {sinParte.length - 15} días anteriores</div>}</section>}
      {!partes.length && <Vacio>Todavía no hay partes.</Vacio>}
      {partes.map((p) => <section class="ficha med-parte" key={p.id}>
        <div class="med-parte-cab"><div><h2>{fecha(p.fecha)}</h2><div class="sub">{autor(p.autor_id)} · {p.personal} personas{p.med_parte_ediciones.filter((e) => e.motivo && !/^Foto /.test(e.motivo)).map((e) => ` · Administración: ${e.motivo}`).join('')}</div></div>
          <b>{dinero(val(p), obra.moneda)}</b>
          <button class="btn btn-sec btn-peq" onClick={() => setEdit({ id: p.id, fecha: p.fecha, autor_id: p.autor_id, version: p.actualizado_en, personal: String(p.personal), incidencias: p.incidencias, lineas: Object.fromEntries(p.med_parte_lineas.map((l) => [l.partida_id, String(l.cantidad).replace('.', ',')])) })}>Corregir</button></div>
        {p.med_parte_lineas.map((l) => { const x = porId(partidas, l.partida_id) || {}; return <div class="med-linea"><span>{x.codigo} · {x.resumen}</span><b>{num(l.cantidad, 3)} {x.unidad}</b></div>; })}
        {p.incidencias && <p>{p.incidencias}</p>}
        {p.med_parte_fotos.length > 0 && (urls[p.id] ? <div class="med-fotos">{urls[p.id].map((u) => <a href={u} target="_blank" rel="noopener"><img src={u} alt={`Foto del ${fecha(p.fecha)}`} /></a>)}</div>
          : <button class="btn btn-ter btn-peq" onClick={() => verFotos(p)}>Ver {p.med_parte_fotos.length} fotos</button>)}
      </section>)}
    </>
  );
}

function EditarParte({ d, p, autor, cerrar, alGuardar }) {
  const [f, setF] = useState({ ...p, motivo: '' });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const guardar = async (e) => {
    e.preventDefault(); setErr('');
    const lineas = Object.entries(f.lineas).map(([partida_id, v]) => ({ partida_id, cantidad: aNumero(v) }));
    const mal = lineas.find((l) => Number.isNaN(l.cantidad));
    if (mal) { setErr(`La cantidad de ${porId(d.partidas, mal.partida_id).codigo} no es un número.`); return; }
    setBusy(true);
    try {
      const r = await leer(supabase.rpc('med_guardar_parte', { p: { id: f.id, obra_id: d.obra.id, fecha: f.fecha, autor_id: f.autor_id, personal: Number(f.personal), incidencias: f.incidencias, motivo: f.motivo, version: f.version, lineas: lineas.filter((l) => l.cantidad > 0) } }));
      await alGuardar(['ok', `Parte del ${fecha(f.fecha)} guardado.` + (r.exceso.length ? ` Pasan de medición: ${r.exceso.map((x) => x.codigo).join(', ')}.` : '')]);
    } catch (x) { setErr(x.message); setBusy(false); }
  };
  return (
    <form class="ficha med-form" onSubmit={guardar}>
      <h2>Parte del {fecha(f.fecha)} · {autor}</h2>
      {err && <div class="aviso aviso-error" role="alert">{err}</div>}
      <Campo k="Personal en obra"><input required type="number" min="0" max="999" value={f.personal} onInput={(e) => setF({ ...f, personal: e.target.value })} /></Campo>
      {d.partidas.map((x) => <label class="med-linea"><span>{x.codigo} · {x.resumen} ({x.unidad})</span><input inputMode="decimal" value={f.lineas[x.id] || ''} onInput={(e) => setF({ ...f, lineas: { ...f.lineas, [x.id]: e.target.value } })} /></label>)}
      <Campo k="Incidencias"><textarea rows={3} value={f.incidencias} onInput={(e) => setF({ ...f, incidencias: e.target.value })} /></Campo>
      <Campo k="Motivo del cambio (queda registrado)"><input required value={f.motivo} onInput={(e) => setF({ ...f, motivo: e.target.value })} /></Campo>
      <div class="acciones"><button class="btn btn-pri" disabled={busy}>{busy ? 'Guardando…' : 'Guardar parte'}</button><button type="button" class="btn btn-sec" onClick={cerrar}>Cancelar</button></div>
    </form>
  );
}

// ---------- Presupuesto ----------
function Presupuesto({ d, recargar, fallo }) {
  const [x, setX] = useState(null);   // { nombre, partidas, avisos, r }
  const [moneda, setMoneda] = useState(d.obra.moneda);
  const [busy, setBusy] = useState(false);
  const enviar = (partidas, aplicar) => leer(supabase.rpc('med_importar', { p_obra: d.obra.id, p_filas: partidas, p_moneda: moneda, p_aplicar: aplicar }));
  const abrir = async (e) => {
    const a = e.target.files[0]; e.target.value = ''; if (!a) return;
    setBusy(true); setX(null);
    try {
      const l = await leerArchivo(a);
      setX({ nombre: a.name, ...l, r: await enviar(l.partidas, false) });
    } catch (err) { fallo(err); }
    setBusy(false);
  };
  const aplicar = async () => {
    setBusy(true);
    try { await enviar(x.partidas, true); setX(null); await recargar(['ok', 'Presupuesto cargado.']); } catch (err) { fallo(err); }
    setBusy(false);
  };
  const dias = async (n) => {
    const l = d.obra.dias_laborables, nuevo = l.includes(n) ? l.filter((y) => y !== n) : [...l, n].sort();
    try { await leer(supabase.from('med_obras').update({ dias_laborables: nuevo }).eq('id', d.obra.id)); await recargar(); } catch (err) { fallo(err); }
  };
  return (
    <>
      <section class="ficha med-form">
        <h2>Cargar presupuesto</h2>
        <p class="sub">Excel (.xlsx, primera hoja) con código, resumen, unidad, medición y precio, o BC3. Antes de guardar se enseña qué cambia. Lo ya ejecutado nunca se pierde.</p>
        <Campo k="Moneda"><select value={moneda} onChange={(e) => { setMoneda(e.target.value); setX(null); }}><option>USD</option><option>EUR</option><option>ARS</option></select></Campo>
        <Campo k="Archivo"><input type="file" accept=".xlsx,.bc3" disabled={busy} onChange={abrir} /></Campo>
        {x && <>
          <h3>{x.nombre}</h3>
          <div class="tarjetas"><Kpi e="Partidas" v={x.r.partidas} /><Kpi e="Total sin impuestos" v={dinero(x.r.total, moneda)} /><Kpi e="Nuevas" v={x.r.nuevas} /><Kpi e="Cambian" v={x.r.cambian} />
            <Kpi e="Se quitan" v={x.r.se_quitan} nota={x.r.se_quitan_con_avance ? `${x.r.se_quitan_con_avance} con avance: se conservan aparte` : null} aviso={!!x.r.se_quitan_con_avance} /></div>
          {Math.abs(totalDe(x.partidas) - Number(x.r.total)) > 0.01 && <div class="aviso aviso-error">El total leído ({dinero(totalDe(x.partidas), moneda)}) no coincide con el del servidor.</div>}
          {x.avisos.length > 0 && <div class="aviso aviso-error"><b>Revisa antes de guardar ({x.avisos.length}):</b>{x.avisos.slice(0, 20).map((a) => <div>{a}</div>)}</div>}
          <div class="acciones"><button class="btn btn-pri" disabled={busy} onClick={aplicar}>Guardar presupuesto</button><button class="btn btn-sec" onClick={() => setX(null)}>Cancelar</button></div>
        </>}
      </section>
      {d.cargas.length > 0 && <section class="ficha med-form"><h2>Últimas cargas</h2>{d.cargas.map((c) => <div class="med-linea"><span>{new Date(c.en).toLocaleString('es-ES', { dateStyle: 'short', timeStyle: 'short' })} · {c.autor}</span><b>{c.resumen.partidas} partidas · {dinero(c.resumen.total, c.moneda)}</b></div>)}</section>}
      <section class="ficha med-form"><h2>Días laborables</h2><p class="sub">Si en uno de estos días no hay parte, sale el aviso.</p>
        <div class="acciones">{DIAS.map((t, i) => <button class={'btn btn-peq ' + (d.obra.dias_laborables.includes(i + 1) ? 'btn-pri' : 'btn-sec')} aria-pressed={d.obra.dias_laborables.includes(i + 1)} onClick={() => dias(i + 1)}>{t}</button>)}</div></section>
    </>
  );
}

// ---------- Jefes de obra ----------
function Jefes({ d, recargar, fallo }) {
  const [f, setF] = useState({ nombre: '', email: '', pin: '' });
  const [pin, setPin] = useState({});
  const [busy, setBusy] = useState(false);
  const acceso = async (empleado_id, email, clave) => {
    const { data, error } = await supabase.functions.invoke('admin-usuarios', { body: { accion: 'crear_acceso', empleado_id, email, pin: clave } });
    if (error) { const c = await error.context?.json?.().catch(() => null); throw new Error((c && c.error) || 'No se pudo crear el acceso.'); }
    if (data && data.error) throw new Error(data.error);
  };
  const crear = async (e) => {
    e.preventDefault(); setBusy(true);
    try {
      const email = f.email.trim().toLowerCase();
      const emp = await leer(supabase.from('empleados').insert({ nombre: f.nombre.trim(), nombre_completo: f.nombre.trim(), email, rol: 'jefe_obra', marca: ESPACIO }).select('id').single());
      await leer(supabase.from('med_obra_jefes').insert({ obra_id: d.obra.id, empleado_id: emp.id }));
      try { await acceso(emp.id, email, f.pin); } catch (x) { await recargar(); throw new Error(`Perfil creado, pero sin acceso: ${x.message} Ponle el PIN en la lista.`); }
      setF({ nombre: '', email: '', pin: '' });
      await recargar(['ok', 'Ya puede entrar en la app con su nombre y su PIN.']);
    } catch (x) { fallo(x); }
    setBusy(false);
  };
  const ponerPin = async (g) => {
    setBusy(true);
    try {
      if (g.user_id) await leer(supabase.rpc('admin_cambiar_pin', { p_empleado: g.id, p_pin: pin[g.id] || '' })); else await acceso(g.id, g.email, pin[g.id] || '');
      setPin({}); await recargar(['ok', `PIN de ${g.nombre} guardado.`]);
    } catch (x) { fallo(x); }
    setBusy(false);
  };
  const activar = async (g) => { try { await leer(supabase.from('empleados').update({ activo: g.activo === false }).eq('id', g.id)); await recargar(['ok', g.activo === false ? 'Acceso activado.' : 'Acceso quitado.']); } catch (x) { fallo(x); } };
  const asignar = async (g, si) => {
    try {
      const t = supabase.from('med_obra_jefes');
      await leer(si ? t.insert({ obra_id: d.obra.id, empleado_id: g.id }) : t.delete().eq('obra_id', d.obra.id).eq('empleado_id', g.id));
      await recargar(['ok', `${g.nombre}: ${si ? 'obra asignada' : 'ya no ve la obra'}.`]);
    } catch (x) { fallo(x); }
  };
  if (!d.obra) return <Vacio>Crea primero la obra. <a href="#/medicion/avance">Crear la obra</a></Vacio>;
  const campoPin = { type: 'password', inputMode: 'numeric', pattern: '\\d{4}', maxLength: 4, autoComplete: 'new-password', placeholder: '4 números' };
  return (
    <>
      <p>Con la obra asignada la ven entera, con precios, y pueden cargar el presupuesto. De BENSOL y Marès no ven nada. Entran en <b>{location.origin}</b> › «No salgo en la lista», con este mismo nombre y su PIN. Después ese móvil ya los recuerda.</p>
      {d.gente.map((g) => <section class="ficha med-parte"><div class="med-parte-cab"><div><h2>{g.nombre}</h2><div class="sub">{g.email} · <Estado tono={g.activo === false ? 'gr' : g.user_id ? 'ok' : 'av'}>{g.activo === false ? 'Sin acceso' : g.user_id ? 'Con acceso' : 'Falta el PIN'}</Estado>{!d.jefes.has(g.id) && <> · <Estado tono="av">Sin obra asignada</Estado></>}</div></div>
        <button class="btn btn-sec btn-peq" onClick={() => asignar(g, !d.jefes.has(g.id))}>{d.jefes.has(g.id) ? 'Quitar de la obra' : 'Asignar la obra'}</button>
        <input {...campoPin} aria-label={`PIN nuevo de ${g.nombre}`} value={pin[g.id] || ''} onInput={(e) => setPin({ [g.id]: e.target.value })} /><button class="btn btn-sec btn-peq" disabled={busy || !/^\d{4}$/.test(pin[g.id] || '')} onClick={() => ponerPin(g)}>Guardar PIN</button>
        <button class="btn btn-ter btn-peq" onClick={() => activar(g)}>{g.activo === false ? 'Dar acceso' : 'Quitar acceso'}</button></div></section>)}
      <form class="ficha med-form" onSubmit={crear}>
        <h2>Nuevo jefe de obra</h2>
        <Campo k="Nombre y apellidos (con él entra)"><input required value={f.nombre} onInput={(e) => setF({ ...f, nombre: e.target.value })} /></Campo>
        <Campo k="Correo (identifica la cuenta; no se le envía nada)"><input required type="email" value={f.email} onInput={(e) => setF({ ...f, email: e.target.value })} /></Campo>
        <Campo k="PIN"><input required {...campoPin} value={f.pin} onInput={(e) => setF({ ...f, pin: e.target.value })} /></Campo>
        <div class="acciones"><button class="btn btn-pri" disabled={busy}>{busy ? 'Creando…' : 'Crear acceso'}</button></div>
      </form>
    </>
  );
}
