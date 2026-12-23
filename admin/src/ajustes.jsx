// Ajustes (#/ajustes, R8 · BEN-SIS-MEM-015 §3): usuarios y permisos, auditoría, reglas de banco, catálogos y seguridad.
// Seguridad (etapa203): contraseña propia de Administración y segundo paso con app de autenticación (TOTP de Supabase);
// «exigir el código» es el interruptor ajustes.admin_exige_mfa (RPC admin_exigir_mfa, solo con la sesión ya en aal2).
// Escrituras: solo las que ya existen con RLS y siempre tras confirmar con el resumen del cambio:
//  · rol de una persona: empleados.update({ rol }) (como «Guardar» de la ficha de empleado en la app; RLS es_admin()
//    y el disparador d11 copia el rol a usuario_marcas). Antes de escribir se vuelve a leer quién es administrador:
//    nadie se quita a sí mismo la administración y BENSOL nunca se queda sin ningún administrador.
//  · permisos por módulo: upsert (sin duplicar al reintentar) / borrar filas de usuario_permisos (RLS private.es_admin_marca).
//  · reglas de banco: borrar la fila de teso_reglas, como «Quitar» en la app (teso.borrar; RLS es_admin()).
//  Los borrados piden la fila borrada: si no vuelve ninguna (RLS), es un error, no un «hecho».
//  En la base, etapa190 (sql/) impide también quitarse la administración o dejar la marca sin administrador.
// Auditoría y catálogos, solo lectura. Se carga aparte (import() desde app.jsx).
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { supabase, teso, MARCA, leer, leerTodo } from './datos.js';
import { fecha, porId, nombreObra } from './util.js';
import { Campo, Dato, Dividido, Esqueleto, Estado, Vacio } from './comun.jsx';
import { TablaPro, descargarCsv } from './tablapro.jsx';
import { TABLAS, ACCION, detalleAud } from './obra.jsx';

export const PESTANAS = [['usuarios', 'Usuarios y permisos'], ['auditoria', 'Auditoría'], ['reglas', 'Reglas de banco'], ['catalogos', 'Catálogos'], ['seguridad', 'Seguridad']];
const msg = (e) => (e && e.message) || String(e);

export function Ajustes({ base, recargar, vista, yo }) {
  const v = PESTANAS.some(([k]) => k === vista) ? vista : 'usuarios';
  return (
    <>
      <header class="cab">
        <div><h1>Ajustes</h1><span class="sub">Usuarios y permisos, auditoría, reglas de banco, catálogos y seguridad de BENSOL · solo Administración</span></div>
      </header>
      <nav class="pestanas pestanas-obra" aria-label="Ajustes">
        {PESTANAS.map(([id, t]) => <a href={`#/ajustes/${id}`} class={v === id ? 'on' : ''} aria-current={v === id ? 'page' : undefined}>{t}</a>)}
      </nav>
      {v === 'auditoria' ? <Auditoria />
        : v === 'reglas' ? <Reglas base={base} recargar={recargar} />
        : v === 'catalogos' ? <Catalogos />
        : v === 'seguridad' ? <Seguridad />
        : <Usuarios yo={yo} />}
    </>
  );
}

// ---------- Seguridad: contraseña y segundo paso de quien tiene la sesión ----------
const fallo = (r) => { if (r.error) throw r.error; return r.data; };
// supabase-js da el SVG del QR pegado tras «data:…,» sin codificar (un «#» lo cortaría): se codifica aquí.
const qrSeguro = (q) => { const i = String(q || '').indexOf('<svg'); return i < 0 ? q : 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(q.slice(i)); };
export function Seguridad() {
  const [d, setD] = useState(null);            // { aal, factores, exige }
  const [aviso, setAviso] = useState(null);    // [tono, texto]
  const [alta, setAlta] = useState(null);      // { id, qr, secreto }
  const [codigo, setCodigo] = useState('');
  const [clave, setClave] = useState({ a: '', b: '' });
  const [busy, setBusy] = useState(false);
  const cargar = () => Promise.all([
    supabase.auth.mfa.getAuthenticatorAssuranceLevel().then(fallo),
    supabase.auth.mfa.listFactors().then(fallo),
    leer(supabase.from('ajustes').select('valor').eq('clave', 'admin_exige_mfa')),
  ]).then(([aal, f, a]) => setD({ aal: aal.currentLevel, factores: (f.totp || []).filter((x) => x.status === 'verified'), exige: (a[0] || {}).valor === 'true' }))
    .catch((e) => { setAviso(['ko', 'No se pudo cargar: ' + msg(e)]); setD({ aal: '', factores: [], exige: false }); });
  useEffect(() => { cargar(); }, []);
  const hacer = async (fn, ok) => {
    if (busy) return;
    setBusy(true); setAviso(null);
    try { await fn(); setAviso(['ok', ok]); await cargar(); } catch (e) { setAviso(['ko', msg(e)]); }
    setBusy(false);
  };
  const empezarAlta = () => hacer(async () => {
    // Un alta a medias (sin código) se quita antes de empezar otra
    const f = fallo(await supabase.auth.mfa.listFactors());
    for (const x of (f.all || []).filter((x) => x.factor_type === 'totp' && x.status !== 'verified')) fallo(await supabase.auth.mfa.unenroll({ factorId: x.id }));
    const r = fallo(await supabase.auth.mfa.enroll({ factorType: 'totp', friendlyName: 'BENSOL ' + new Date().toISOString().slice(0, 16) }));
    setAlta({ id: r.id, qr: qrSeguro(r.totp.qr_code), secreto: r.totp.secret }); setCodigo('');
  }, 'Escanea el código con tu app de autenticación y escribe el número de 6 cifras.');
  const confirmarAlta = () => hacer(async () => {
    if (!/^\d{6}$/.test(codigo.trim())) throw new Error('El código son 6 números.');
    fallo(await supabase.auth.mfa.challengeAndVerify({ factorId: alta.id, code: codigo.trim() }));
    setAlta(null); setCodigo('');
  }, 'Segundo paso activado. A partir de ahora, al entrar se pide el código de la app.');
  const cambiarClave = () => hacer(async () => {
    if (clave.a.length < 12) throw new Error('La contraseña tiene que tener al menos 12 caracteres.');
    if (clave.a !== clave.b) throw new Error('Las dos contraseñas no coinciden.');
    fallo(await supabase.auth.updateUser({ password: clave.a }));
    setClave({ a: '', b: '' });
  }, 'Contraseña cambiada. En la app, entra con «Entrar con contraseña».');
  const exigir = (si) => hacer(async () => fallo(await supabase.rpc('admin_exigir_mfa', { p_activar: si })),
    si ? 'Hecho: las funciones de Administración piden siempre el código.' : 'Hecho: ya no se exige el código.');
  if (!d) return <Esqueleto n={6} />;
  const conFactor = d.factores.length > 0;
  return (
    <div class="ficha seguridad">
      {aviso && <div class={'aviso ' + (aviso[0] === 'ok' ? 'aviso-ok' : 'aviso-error')} role={aviso[0] === 'ok' ? 'status' : 'alert'}>{aviso[1]}</div>}
      <div class="datos">
        <Dato k="Segundo paso">{conFactor ? <Estado tono="ok">Activado</Estado> : <Estado tono="av">Sin activar</Estado>}</Dato>
        <Dato k="Esta sesión">{d.aal === 'aal2' ? 'Con código' : 'Sin código'}</Dato>
        <Dato k="Exigir el código en Administración">{d.exige ? 'Sí' : 'No'}</Dato>
      </div>

      <h3 class="ajustes-h">1 · Contraseña propia</h3>
      <p class="sub">Larga (12 caracteres o más) y que no uses en otro sitio. Después, en la app se entra con «Entrar con contraseña».</p>
      <Campo k="Contraseña nueva"><input type="password" autocomplete="new-password" value={clave.a} onInput={(e) => setClave({ ...clave, a: e.target.value })} /></Campo>
      <Campo k="Repítela"><input type="password" autocomplete="new-password" value={clave.b} onInput={(e) => setClave({ ...clave, b: e.target.value })} /></Campo>
      <div class="acciones"><button class="btn btn-sec" disabled={busy || !clave.a} onClick={cambiarClave}>Cambiar contraseña</button></div>

      <h3 class="ajustes-h">2 · Código de una app de autenticación</h3>
      {conFactor && !alta ? <p class="sub">Activado. Al entrar se pide el código de 6 números de la app.</p>
        : !alta ? <>
          <p class="sub">Con Google Authenticator, Microsoft Authenticator o similar en tu móvil. Tarda dos minutos.</p>
          <div class="acciones"><button class="btn btn-pri" disabled={busy} onClick={empezarAlta}>Activar el segundo paso</button></div>
        </>
        : <>
          <div class="seguridad-qr"><img src={alta.qr} alt="Código QR para la app de autenticación" width="200" height="200" /></div>
          <p class="sub">Si no puedes escanearlo, escribe esta clave en la app: <code>{alta.secreto}</code></p>
          <Campo k="Código de 6 números"><input inputMode="numeric" autocomplete="one-time-code" maxLength={6} value={codigo} onInput={(e) => setCodigo(e.target.value)} /></Campo>
          <div class="acciones"><button class="btn btn-pri" disabled={busy || codigo.trim().length !== 6} onClick={confirmarAlta}>Comprobar y activar</button><button class="btn btn-sec" disabled={busy} onClick={() => setAlta(null)}>Cancelar</button></div>
        </>}

      <h3 class="ajustes-h">3 · Exigir el código</h3>
      <p class="sub">Con esto encendido, sin el código no funciona nada de Administración (ni con la contraseña). Solo se puede encender desde una sesión que ya ha dado el código.</p>
      <div class="acciones">
        {d.exige ? <button class="btn btn-sec" disabled={busy} onClick={() => exigir(false)}>Dejar de exigirlo</button>
          : <button class="btn btn-sec" disabled={busy || !conFactor || d.aal !== 'aal2'} onClick={() => exigir(true)}>Exigir siempre el código</button>}
      </div>
    </div>
  );
}

// ---------- Usuarios y permisos ----------
export const ROLES = { admin: 'Administración', jefe: 'Encargado de obra', presupuestos: 'Presupuestos', colaborador: 'Colaborador', operario: 'Operario' };
const MODULOS = { obras: 'Obras', presupuestos: 'Presupuestos', certificaciones: 'Certificaciones', facturas: 'Facturas', tesoreria: 'Tesorería', contabilidad: 'Contabilidad', personal: 'Personal', planificacion: 'Planificación', informes: 'Informes', comercial: 'Comercial', ajustes: 'Ajustes' };
const ACCIONES = { ver: 'Ver', crear: 'Crear', editar: 'Editar', borrar: 'Borrar', exportar: 'Exportar', ver_costes: 'Ver costes' };
const clave = (m, a) => `${m}|${a}`;
const txtPermiso = (k) => { const [m, a] = k.split('|'); return `${MODULOS[m]} · ${ACCIONES[a].toLowerCase()}`; };
const activa = (e) => e.activo !== false && !e.fecha_baja;
// Lo que nunca se permite al cambiar un rol (se comprueba en pantalla y otra vez, con datos recién leídos, antes de escribir)
export const bloqueoRol = (p, nuevo, gente, yo) => {
  if (p.rol !== 'admin' || nuevo === 'admin') return '';
  if (p.id === yo) return 'No puedes quitarte la administración a ti mismo. Si hace falta, que lo haga otro administrador.';
  if (!gente.some((e) => e.rol === 'admin' && activa(e) && e.user_id && e.id !== p.id)) return `${MARCA} se quedaría sin ningún administrador. Nombra antes a otra persona.`;
  return '';
};

function Usuarios({ yo }) {
  const [d, setD] = useState(null);
  const [aviso, setAviso] = useState(null);   // [tono, texto]
  const [sel, setSel] = useState(null);
  const cargar = () => Promise.all([
    leer(supabase.from('empleados').select('id,nombre,nombre_completo,rol,activo,fecha_baja,user_id').eq('marca', MARCA).order('nombre')),
    leer(supabase.from('usuario_permisos').select('user_id,modulo,accion').eq('marca', MARCA)),
  ]).then(([gente, permisos]) => { setD({ gente, permisos }); setSel((s) => s || (gente.find((e) => e.id === yo) || gente[0] || {}).id || null); })
    .catch((e) => { setAviso(['ko', 'No se pudo cargar: ' + msg(e)]); setD({ gente: [], permisos: [] }); });
  useEffect(() => { cargar(); }, []);
  if (!d) return <Esqueleto n={8} />;
  const extra = (e) => (e.user_id ? d.permisos.filter((x) => x.user_id === e.user_id).length : 0);
  const estado = (e) => (!activa(e) ? ['gr', 'De baja'] : !e.user_id ? ['av', 'Sin acceso a la app'] : ['ok', 'Con acceso']);
  const p = porId(d.gente, sel);
  return (
    <>
      {aviso && <div class={'aviso ' + (aviso[0] === 'ok' ? 'aviso-ok' : 'aviso-error')} role={aviso[0] === 'ok' ? 'status' : 'alert'}>{aviso[1]}</div>}
      <Dividido>
        <TablaPro id="ajustes-usuarios" filas={d.gente} sel={sel} onSel={(id) => { setSel(id); setAviso(null); }} vacio="No hay personas."
          pie={`${d.gente.length} personas · ${d.gente.filter((e) => e.rol === 'admin' && activa(e) && e.user_id).length} con Administración`}
          cols={[
            { id: 'nombre', t: 'Persona', f: (e) => <div class="trunc">{e.nombre_completo || e.nombre}{e.id === yo ? ' (tú)' : ''}</div>, v: (e) => e.nombre_completo || e.nombre },
            { id: 'rol', t: 'Rol', f: (e) => ROLES[e.rol] || 'Sin rol', v: (e) => ROLES[e.rol] || 'Sin rol', cls: 'trunc c-media', agrupar: true },
            { id: 'extra', t: 'Permisos', f: (e) => (e.rol === 'admin' ? 'Todos' : extra(e) || '—'), v: (e) => (e.rol === 'admin' ? 'Todos' : extra(e)), cls: 'num c-numero' },
            { id: 'estado', t: 'Estado', f: (e) => { const [t, s] = estado(e); return <Estado tono={t}>{s}</Estado>; }, v: (e) => estado(e)[1], cls: 'c-media', agrupar: true },
          ]} />
        <aside class="detalle">{p ? <FichaUsuario key={p.id} p={p} d={d} yo={yo} alGuardar={(t) => { setAviso(['ok', t]); return cargar(); }} alFallar={(t) => { setAviso(['ko', t]); return cargar().then(() => setAviso(['ko', t])); }} /> : <div class="vacio">Elige una persona.</div>}</aside>
      </Dividido>
    </>
  );
}

function FichaUsuario({ p, d, yo, alGuardar, alFallar }) {
  const inicial = useMemo(() => new Set(d.permisos.filter((x) => p.user_id && x.user_id === p.user_id).map((x) => clave(x.modulo, x.accion))), [d, p]);
  const [rol, setRol] = useState(p.rol);
  const [marcas, setMarcas] = useState(inicial);
  const [confirmar, setConfirmar] = useState(null);   // { tipo: 'rol' | 'permisos', texto, ... }
  const [bloqueo, setBloqueo] = useState('');
  const [busy, setBusy] = useState(false);
  const editable = activa(p);
  const conPermisos = editable && p.user_id && p.rol !== 'admin';
  const anadir = [...marcas].filter((k) => !inicial.has(k));
  const quitar = [...inicial].filter((k) => !marcas.has(k));
  const nombre = p.nombre_completo || p.nombre;

  const pedirRol = () => {
    const b = bloqueoRol(p, rol, d.gente, yo);
    setBloqueo(b);
    if (b) { setConfirmar(null); return; }
    const efecto = rol === 'admin' ? 'Podrá ver y cambiar todo, también este panel y los permisos.' : p.rol === 'admin' ? 'Dejará de tener Administración y de entrar en este panel.' : 'Verá en la app lo que corresponde a su nuevo rol.';
    setConfirmar({ tipo: 'rol', texto: `Cambiar el rol de ${nombre}: ${ROLES[p.rol] || 'sin rol'} → ${ROLES[rol]}. ${efecto}` });
  };
  const pedirPermisos = () => {
    setBloqueo('');
    setConfirmar({ tipo: 'permisos', texto: `Permisos de ${nombre} en ${MARCA}:`, lista: [...anadir.map((k) => '+ ' + txtPermiso(k)), ...quitar.map((k) => '− ' + txtPermiso(k))] });
  };
  const ocupado = useRef(false);   // dos clics seguidos no escriben dos veces
  const hacer = async () => {
    if (ocupado.current || !confirmar) return;
    ocupado.current = true;
    const c = confirmar; setBusy(true);
    try {
      if (c.tipo === 'rol') {
        // Se vuelve a comprobar con quién es administrador ahora mismo (otra pestaña u otra persona pudo cambiarlo)
        const ahora = await leer(supabase.from('empleados').select('id,rol,activo,fecha_baja,user_id').eq('marca', MARCA).eq('rol', 'admin'));
        const b = bloqueoRol({ ...p, rol: ahora.some((e) => e.id === p.id) ? 'admin' : 'otro' }, rol, ahora, yo);
        if (b) { setBloqueo(b); setConfirmar(null); setBusy(false); ocupado.current = false; return; }
        await leer(supabase.from('empleados').update({ rol }).eq('id', p.id).select('id,rol').single());
        await alGuardar(`Rol de ${nombre} cambiado a ${ROLES[rol]}.`);
      } else {
        // upsert sin pisar: si un intento anterior se quedó a medias, reintentar no duplica ni falla
        if (anadir.length) await leer(supabase.from('usuario_permisos').upsert(anadir.map((k) => { const [modulo, accion] = k.split('|'); return { user_id: p.user_id, marca: MARCA, modulo, accion }; }), { onConflict: 'user_id,marca,modulo,accion', ignoreDuplicates: true }));
        for (const k of quitar) {
          const [modulo, accion] = k.split('|');
          const r = await leer(supabase.from('usuario_permisos').delete().eq('user_id', p.user_id).eq('marca', MARCA).eq('modulo', modulo).eq('accion', accion).select('user_id'));
          if (!r || !r.length) throw new Error(`no se ha podido quitar «${txtPermiso(k)}»: sin permiso`);
        }
        await alGuardar(`Permisos de ${nombre} guardados.`);
      }
    } catch (e) { await alFallar('No se pudo guardar: ' + msg(e)); }
    setConfirmar(null); setBusy(false); ocupado.current = false;
  };
  const marcar = (k) => { setConfirmar(null); setMarcas((m) => { const n = new Set(m); n.has(k) ? n.delete(k) : n.add(k); return n; }); };

  return (
    <div class="ficha">
      <span class="etq">{ROLES[p.rol] || 'Sin rol'}</span>
      <div class="concepto">{nombre}{p.id === yo ? ' (tú)' : ''}</div>
      <div class="datos">
        <Dato k="Acceso a la app">{p.user_id ? 'Sí' : 'Todavía no (se crea desde la app)'}</Dato>
        <Dato k="Estado">{activa(p) ? 'Activo' : `De baja${p.fecha_baja ? ' desde el ' + fecha(p.fecha_baja) : ''}`}</Dato>
      </div>

      <h3 class="ajustes-h">Rol</h3>
      {editable ? <div class="acciones ajustes-rol">
        <select value={rol} aria-label="Rol" onChange={(e) => { setRol(e.target.value); setConfirmar(null); setBloqueo(''); }}>
          {Object.entries(ROLES).map(([k, t]) => <option value={k}>{t}</option>)}
        </select>
        <button class="btn btn-sec" disabled={busy || rol === p.rol} onClick={pedirRol}>Cambiar rol</button>
      </div> : <p class="sub">De baja: solo consulta.</p>}

      <h3 class="ajustes-h">Permisos por módulo</h3>
      {p.rol === 'admin' ? <p class="sub">Administración tiene todos los permisos de {MARCA}; no hace falta marcar nada.</p>
        : !p.user_id ? <p class="sub">Sin acceso a la app: aún no se le pueden dar permisos.</p>
        : <>
          <p class="sub">Permisos de más sobre su rol, solo en {MARCA}. Lo que ve hoy cada persona lo sigue marcando su rol.</p>
          <div class="ajustes-matriz"><table class="mini">
            <thead><tr><th>Módulo</th>{Object.values(ACCIONES).map((a) => <th>{a}</th>)}</tr></thead>
            <tbody>{Object.entries(MODULOS).map(([m, mt]) => <tr><td>{mt}</td>{Object.entries(ACCIONES).map(([a, at]) => (
              <td class="c-check"><input type="checkbox" aria-label={`${mt} · ${at}`} checked={marcas.has(clave(m, a))} disabled={!conPermisos || busy} onChange={() => marcar(clave(m, a))} /></td>))}</tr>)}</tbody>
          </table></div>
          <div class="acciones"><button class="btn btn-sec" disabled={busy || !conPermisos || (!anadir.length && !quitar.length)} onClick={pedirPermisos}>Guardar permisos{anadir.length + quitar.length ? ` · ${anadir.length + quitar.length}` : ''}</button></div>
        </>}

      {bloqueo && <div class="aviso aviso-error" role="alert">{bloqueo}</div>}
      {confirmar && <div class="aviso aviso-confirmar" role="alertdialog" aria-label="Confirmar el cambio">
        <p>{confirmar.texto}</p>
        {confirmar.lista && <ul class="lista-bajas">{confirmar.lista.map((t) => <li>{t}</li>)}</ul>}
        <div class="acciones"><button class="btn btn-pri" disabled={busy} onClick={hacer}>{busy ? 'Guardando…' : 'Confirmar cambio'}</button><button class="btn btn-sec" disabled={busy} onClick={() => setConfirmar(null)}>Cancelar</button></div>
      </div>}
    </div>
  );
}

// ---------- Auditoría global (X8): lectura paginada en el servidor ----------
const POR_PAGINA = 100;
const inicioDia = (f) => new Date(f + 'T00:00').toISOString();
const finDia = (f) => { const d = new Date(f + 'T00:00'); d.setDate(d.getDate() + 1); return d.toISOString(); };
function Auditoria() {
  const [gente, setGente] = useState([]);
  const [f, setF] = useState({ tabla: '', usuario: '', desde: '', hasta: '' });
  const [pag, setPag] = useState(0);
  const [r, setR] = useState(null);           // { filas, total }
  const [aviso, setAviso] = useState('');
  const [sel, setSel] = useState(null);
  useEffect(() => { leer(supabase.from('empleados').select('nombre,nombre_completo,user_id').eq('marca', MARCA).not('user_id', 'is', null)).then(setGente).catch(() => {}); }, []);
  // La misma consulta para la página y para exportar todo (orden estable: fecha y id)
  const consulta = (opciones) => {
    let q = supabase.from('auditoria').select('id,tabla,registro_id,accion,cambios,usuario,en', opciones).eq('marca', MARCA);
    if (f.tabla) q = q.eq('tabla', f.tabla);
    if (f.usuario === 'sistema') q = q.is('usuario', null); else if (f.usuario) q = q.eq('usuario', f.usuario);
    if (f.desde) q = q.gte('en', inicioDia(f.desde));
    if (f.hasta) q = q.lt('en', finDia(f.hasta));
    return q.order('en', { ascending: false }).order('id', { ascending: false });
  };
  // Exportar: todas las filas que cumplen los filtros (no solo la página) y los cambios completos
  const [exportando, setExportando] = useState(false);
  const exportarTodo = async () => {
    if (exportando) return;
    setExportando(true); setAviso('');
    try {
      const todas = await leerTodo(() => consulta());
      descargarCsv('auditoria', [['Cuándo', 'Quién', 'Acción', 'Qué', 'Resumen', 'Cambios completos'],
        ...todas.map((x) => [new Date(x.en).toLocaleString('es-ES'), quien(x.usuario), (ACCION[x.accion] || ['Cambio'])[0], TABLAS[x.tabla] || x.tabla.replace(/_/g, ' '), detalleAud(x), JSON.stringify(x.cambios || {})])]);
    } catch (e) { setAviso('No se pudo exportar: ' + msg(e)); }
    setExportando(false);
  };
  useEffect(() => {
    let vivo = true;
    setR(null); setAviso('');
    consulta({ count: 'exact' }).range(pag * POR_PAGINA, pag * POR_PAGINA + POR_PAGINA - 1)
      .then(({ data, error, count }) => { if (!vivo) return; if (error) { setAviso('No se pudo cargar: ' + msg(error)); setR({ filas: [], total: 0 }); } else setR({ filas: data || [], total: count ?? (data || []).length }); });
    return () => { vivo = false; };
  }, [f, pag]);
  const poner = (k, val) => { setPag(0); setF({ ...f, [k]: val }); };
  const quien = (u) => (!u ? 'Sistema' : (gente.find((e) => e.user_id === u) || {}).nombre_completo || (gente.find((e) => e.user_id === u) || {}).nombre || 'Otro usuario');
  const filas = useMemo(() => (r ? r.filas.map((a) => ({ ...a, quien: quien(a.usuario), que: TABLAS[a.tabla] || a.tabla.replace(/_/g, ' '), detalle: detalleAud(a) })) : null), [r, gente]);
  const total = r ? r.total : 0;
  const paginas = Math.max(1, Math.ceil(total / POR_PAGINA));
  const a = porId(filas, sel);
  useEffect(() => { if (filas && !a) setSel((filas[0] || {}).id || null); }, [filas]);
  return (
    <>
      <div class="filtros">
        <select value={f.tabla} onChange={(e) => poner('tabla', e.target.value)} aria-label="Qué">
          <option value="">Todo lo auditado</option>{Object.entries(TABLAS).sort((x, y) => x[1].localeCompare(y[1], 'es')).map(([k, t]) => <option value={k}>{t}</option>)}
        </select>
        <select value={f.usuario} onChange={(e) => poner('usuario', e.target.value)} aria-label="Quién">
          <option value="">Todas las personas</option><option value="sistema">Sistema</option>{gente.map((e) => <option value={e.user_id}>{e.nombre_completo || e.nombre}</option>)}
        </select>
        <label class="ajustes-fecha">Desde <input type="date" value={f.desde} onChange={(e) => poner('desde', e.target.value)} /></label>
        <label class="ajustes-fecha">Hasta <input type="date" value={f.hasta} onChange={(e) => poner('hasta', e.target.value)} /></label>
        <select aria-label="Empresa" disabled title="El panel es solo de BENSOL"><option>{MARCA}</option></select>
        <span class="ajustes-paginas">
          {r && <span class="sub">{total ? `${pag * POR_PAGINA + 1}–${pag * POR_PAGINA + r.filas.length} de ${total}` : '0 cambios'}</span>}
          <button class="btn btn-sec btn-peq" disabled={!r || pag === 0} onClick={() => setPag(pag - 1)}>Anteriores</button>
          <button class="btn btn-sec btn-peq" disabled={!r || pag + 1 >= paginas} onClick={() => setPag(pag + 1)}>Siguientes</button>
        </span>
      </div>
      {aviso && <div class="aviso aviso-error" role="alert">{aviso}</div>}
      <Dividido>
        <TablaPro id="ajustes-auditoria" alExportar={exportarTodo} filas={filas} sel={sel} onSel={setSel} vacio="Sin cambios con estos filtros."
          pie={r && <>Página {pag + 1} de {paginas} · «Exportar CSV» descarga los {total} cambios del filtro · solo lectura</>}
          cols={[
            { id: 'en', t: 'Cuándo', f: (x) => new Date(x.en).toLocaleString('es-ES', { dateStyle: 'short', timeStyle: 'short' }), v: (x) => x.en, cls: 'c-media' },
            { id: 'quien', t: 'Quién', f: (x) => <div class="trunc">{x.quien}</div>, v: (x) => x.quien, agrupar: true, cls: 'c-media' },
            { id: 'accion', t: 'Acción', f: (x) => { const [t, tono] = ACCION[x.accion] || ['Cambio', 'gr']; return <Estado tono={tono}>{t}</Estado>; }, v: (x) => (ACCION[x.accion] || ['Cambio'])[0], agrupar: true, cls: 'c-numero' },
            { id: 'que', t: 'Qué', f: (x) => <div class="trunc">{x.que}</div>, v: (x) => x.que, agrupar: true, cls: 'c-media' },
            { id: 'detalle', t: 'Detalle', f: (x) => <div class="trunc" title={x.detalle}>{x.detalle}</div>, v: (x) => x.detalle },
          ]} />
        <aside class="detalle">{a ? (
          <div class="ficha">
            <span class="etq">{new Date(a.en).toLocaleString('es-ES', { dateStyle: 'long', timeStyle: 'short' })}</span>
            <div class="concepto">{a.que}</div>
            <div><Estado tono={(ACCION[a.accion] || [, 'gr'])[1]}>{(ACCION[a.accion] || ['Cambio'])[0]}</Estado></div>
            <div class="datos"><Dato k="Quién">{a.quien}</Dato></div>
            <p class="nota">{a.detalle || 'Sin detalle de campos.'}</p>
          </div>
        ) : <div class="vacio">Elige un cambio.</div>}</aside>
      </Dividido>
    </>
  );
}

// ---------- Reglas de banco (teso_reglas): consulta y «Quitar» como en la app ----------
function Reglas({ base, recargar }) {
  const [sel, setSel] = useState(null);
  const [confirmar, setConfirmar] = useState(false);
  const [aviso, setAviso] = useState(null);
  const [busy, setBusy] = useState(false);
  const filas = base.reglas || [];
  const r = porId(filas, sel);
  useEffect(() => { if (!r) setSel((filas[0] || {}).id || null); }, [filas]);
  useEffect(() => { setConfirmar(false); }, [sel]);
  const tercero = (x) => (porId(base.terceros, x.tercero_id) || {}).nombre || '';
  const obra = (x) => nombreObra(porId(base.obras, x.obra_id));
  const ocupado = useRef(false);
  const quitar = async () => {
    if (ocupado.current) return;
    ocupado.current = true; setBusy(true);
    try {
      const b = await leer(supabase.from('teso_reglas').delete().eq('id', r.id).select('id'));
      if (!b || !b.length) throw new Error('sin permiso');
      setAviso(['ok', `Regla «${r.patron}» quitada.`]); setSel(null); await recargar();
    } catch (e) { setAviso(['ko', 'No se ha podido quitar: ' + msg(e)]); }
    setConfirmar(false); setBusy(false); ocupado.current = false;
  };
  return (
    <>
      <p class="sub">Al clasificar un movimiento se puede guardar una regla: si el texto del banco contiene el patrón, se propone ese tipo, proveedor y obra.</p>
      {aviso && <div class={'aviso ' + (aviso[0] === 'ok' ? 'aviso-ok' : 'aviso-error')} role="status">{aviso[1]}</div>}
      {!filas.length ? <Vacio>No hay reglas de banco. Se crean al clasificar un movimiento en Tesorería y bancos.</Vacio> : (
        <Dividido>
          <TablaPro id="ajustes-reglas" filas={filas} sel={sel} onSel={setSel} vacio=""
            pie={`${filas.length} ${filas.length === 1 ? 'regla' : 'reglas'}`}
            cols={[
              { id: 'patron', t: 'Si el banco dice', f: (x) => <div class="trunc">«{x.patron}»</div>, v: (x) => x.patron },
              { id: 'tipo', t: 'Tipo', f: (x) => teso.TIPOS[x.tipo] || 'Otro', v: (x) => teso.TIPOS[x.tipo] || 'Otro', cls: 'trunc', agrupar: true },
              { id: 'tercero', t: 'Proveedor', f: (x) => <div class="trunc">{tercero(x) || '—'}</div>, v: tercero, agrupar: true },
              { id: 'obra', t: 'Obra', f: (x) => <div class="trunc">{obra(x) || '—'}</div>, v: obra, cls: 'c-ancha', oculta: true },
              { id: 'creada', t: 'Creada', f: (x) => fecha(x.creado_en), v: (x) => x.creado_en, cls: 'c-fecha' },
            ]} />
          <aside class="detalle">{r ? (
            <div class="ficha">
              <span class="etq">Regla de banco</span>
              <div class="concepto">«{r.patron}»</div>
              <div class="datos">
                <Dato k="Tipo">{teso.TIPOS[r.tipo] || 'Otro'}</Dato>
                <Dato k="Proveedor">{tercero(r) || null}</Dato>
                <Dato k="Obra">{obra(r) || null}</Dato>
                <Dato k="Creada">{fecha(r.creado_en)}</Dato>
              </div>
              {confirmar ? <div class="aviso aviso-confirmar" role="alertdialog" aria-label="Confirmar">
                <p>¿Quitar la regla «{r.patron}»? Los movimientos ya clasificados no cambian; los nuevos dejarán de proponerse con ella.</p>
                <div class="acciones"><button class="btn btn-pri" disabled={busy} onClick={quitar}>{busy ? 'Quitando…' : 'Confirmar: quitar'}</button><button class="btn btn-sec" disabled={busy} onClick={() => setConfirmar(false)}>Cancelar</button></div>
              </div> : <div class="acciones"><button class="btn btn-sec" disabled={busy} onClick={() => setConfirmar(true)}>Quitar regla</button></div>}
            </div>
          ) : <div class="vacio">Elige una regla.</div>}</aside>
        </Dividido>
      )}
    </>
  );
}

// ---------- Catálogos: solo lectura ----------
const CATALOGOS = [['categorias', 'Categorías de gasto'], ['tipos', 'Tipos de movimiento'], ['epis', 'EPIs']];
function Catalogos() {
  const [cat, setCat] = useState('categorias');
  const [d, setD] = useState(null);
  const [sel, setSel] = useState(null);
  useEffect(() => {
    Promise.all([teso.cargarPgc(supabase), leer(supabase.from('epi_catalogo').select('id,nombre,categoria,norma,vida_meses,con_talla,activo,orden').eq('marca', MARCA).order('orden')).catch(() => [])])
      .then(([pgc, epis]) => setD({ pgc, epis }));
  }, []);
  if (!d) return <Esqueleto n={8} />;
  const cuenta = (c) => { const k = d.pgc.mapeo[c] || '629'; const x = d.pgc.cuentas.find((y) => y.codigo === k); return x ? `${k} · ${x.nombre}` : k; };
  const tabla = cat === 'tipos' ? { filas: Object.entries(teso.TIPOS).map(([id, t]) => ({ id, t })), cols: [{ id: 't', t: 'Tipo de movimiento bancario', f: (x) => x.t, v: (x) => x.t }] }
    : cat === 'epis' ? { filas: d.epis, cols: [
      { id: 'nombre', t: 'Equipo', f: (x) => <div class="trunc">{x.nombre}</div>, v: (x) => x.nombre },
      { id: 'categoria', t: 'Categoría', f: (x) => x.categoria || '—', v: (x) => x.categoria, cls: 'trunc c-media', agrupar: true },
      { id: 'norma', t: 'Norma', f: (x) => x.norma || '—', v: (x) => x.norma, cls: 'trunc c-media' },
      { id: 'vida', t: 'Reponer cada', f: (x) => (x.vida_meses ? `${x.vida_meses} meses` : '—'), v: (x) => x.vida_meses, cls: 'num c-numero' },
      { id: 'activo', t: 'Estado', f: (x) => <Estado tono={x.activo ? 'ok' : 'gr'}>{x.activo ? 'En uso' : 'Retirado'}</Estado>, v: (x) => (x.activo ? 'En uso' : 'Retirado'), cls: 'c-media' },
    ] }
    : { filas: Object.entries(teso.CATEGORIAS).map(([id, t]) => ({ id, t })), cols: [
      { id: 't', t: 'Categoría de gasto', f: (x) => x.t, v: (x) => x.t },
      { id: 'cuenta', t: 'Cuenta contable', f: (x) => cuenta(x.id), v: (x) => cuenta(x.id), cls: 'trunc c-ancha' },
    ] };
  return (
    <>
      <div class="filtros">
        <div class="segmentos" role="group" aria-label="Catálogo">{CATALOGOS.map(([k, t]) => <button class={cat === k ? 'on' : ''} aria-pressed={cat === k} onClick={() => { setCat(k); setSel(null); }}>{t}</button>)}</div>
        <span class="ayuda">Solo consulta.</span>
      </div>
      <TablaPro key={cat} id={'ajustes-cat-' + cat} filas={tabla.filas} sel={sel} onSel={setSel} vacio="Catálogo vacío." pie={`${tabla.filas.length} elementos`} cols={tabla.cols} />
    </>
  );
}
