// Personal › Coste por hora (BEN-SIS-MEM-016, etapa200): lo que cuesta la hora de mano de obra, en 3 niveles.
// Cada hora fichada usa el primer coste vigente ese día: 1) persona · 2) obra · 3) empresa. No se combinan.
// Solo Administración (RLS: private.es_admin_marca; son sueldos). Alta con «desde»: el anterior del mismo nivel se
// cierra solo (cerrar_coste_anterior). Histórico con quién y cuándo, de la auditoría.
import { useEffect, useMemo, useState } from 'preact/hooks';
import { supabase, leer, leerTodo, MARCA } from './datos.js';
import { fecha, nombreObra, hoyIso } from './util.js';
import { Campo, Esqueleto, Dividido, Estado } from './comun.jsx';

export const NIVELES = { persona: 'Persona', obra: 'Obra', empresa: 'Empresa', sin_coste: 'Sin coste' };
export const TONO_NIVEL = { persona: 'ok', obra: 'in', empresa: 'gr', sin_coste: 'ko' };
const SEG = [['empresa', 'Empresa'], ['obra', 'Por obra'], ['persona', 'Por persona']];
export const eurH = (v) => (v == null ? '—' : Number(v).toLocaleString('es-ES', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' €/h');
const fechaHora = (iso) => (iso ? new Date(iso).toLocaleString('es-ES', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '');
const vigente = (filas, dia) => filas.find((r) => r.desde <= dia && (!r.hasta || r.hasta >= dia)) || null;
const clave = (r) => (r.ambito === 'persona' ? r.empleado_id : r.ambito === 'obra' ? r.obra_id : 'empresa');

// foco: 'empresa' | 'obra.<id>' | 'persona.<id>' (enlaces desde la ficha de obra)
export function CosteHora({ base, foco }) {
  const [f0, f1] = String(foco || '').split('.');
  const [seg, setSeg] = useState(SEG.some(([k]) => k === f0) ? f0 : 'empresa');
  const [sel, setSel] = useState(f0 === 'empresa' ? 'empresa' : f1 || null);
  const [d, setD] = useState(null);
  const [aviso, setAviso] = useState('');

  const cargar = async () => {
    try {
      const [filas, aud, gente] = await Promise.all([
        leer(supabase.from('empleado_costes').select('*').eq('marca', MARCA).neq('ambito', 'externo').order('desde', { ascending: false })),
        leerTodo(() => supabase.from('auditoria').select('registro_id,accion,cambios,usuario,en').eq('tabla', 'empleado_costes').eq('marca', MARCA).order('en', { ascending: false }).order('id')),
        leer(supabase.from('empleados').select('id,nombre,rol,activo,fecha_baja,user_id').eq('marca', MARCA).order('nombre')),
      ]);
      setD({ filas, aud, gente });
    } catch (e) { setAviso('No se pudo cargar: ' + e.message); setD({ filas: [], aud: [], gente: [] }); }
  };
  useEffect(() => { cargar(); }, []);

  const hoy = hoyIso();
  const sujetos = useMemo(() => {
    if (!d) return [];
    const de = (k) => d.filas.filter((r) => r.ambito === seg && clave(r) === k);
    const lista = seg === 'empresa' ? [{ id: 'empresa', nombre: 'BENSOL (toda la empresa)', sub: 'Para quien no tiene coste propio ni de obra' }]
      : seg === 'obra' ? base.obras.map((o) => ({ id: o.id, nombre: nombreObra(o), sub: String(o.estado || '').replace(/_/g, ' ') }))
        : d.gente.filter((e) => ['operario', 'jefe'].includes(e.rol) && ((e.activo !== false && !e.fecha_baja) || d.filas.some((r) => r.empleado_id === e.id)))
          .map((e) => ({ id: e.id, nombre: e.nombre, sub: e.rol === 'jefe' ? 'Encargado' : 'Operario' }));
    return lista.map((s) => { const h = de(s.id); return { ...s, hist: h, vig: vigente(h, hoy) }; });
  }, [d, seg, base]);
  useEffect(() => { if (d && !sujetos.some((s) => s.id === sel)) setSel((sujetos.find((s) => s.vig) || sujetos[0] || {}).id || null); }, [sujetos]);
  const empresaHoy = d && vigente(d.filas.filter((r) => r.ambito === 'empresa'), hoy);

  if (!d) return <Esqueleto n={8} />;
  const s = sujetos.find((x) => x.id === sel);
  return (
    <div class="personal coste-hora">
      {aviso && <div class="aviso sin-red" role="status">{aviso}</div>}
      <p class="sub">Cada hora fichada usa <b>un solo</b> coste, el primero que haya ese día: <b>persona</b> (su coste real) › <b>obra</b> › <b>empresa</b>. Sin ninguno, la hora sale «sin coste» en la obra. Solo Administración.</p>
      <div class="acciones">
        <div class="segmentos" role="group" aria-label="Nivel">{SEG.map(([k, t]) => <button class={seg === k ? 'on' : ''} aria-pressed={seg === k} onClick={() => { setSeg(k); setSel(k === 'empresa' ? 'empresa' : null); setAviso(''); }}>{t}</button>)}</div>
        {empresaHoy && <span class="sub">Empresa hoy: <b>{eurH(empresaHoy.coste_hora)}</b></span>}
      </div>
      <Dividido>
        <div class="tabla-caja">
          <table class="tabla">
            <thead><tr><th>{seg === 'obra' ? 'Obra' : seg === 'persona' ? 'Persona' : 'Empresa'}</th><th class="num c-imp">Hoy</th><th class="c-fecha">Desde</th><th class="c-corta">Cambios</th></tr></thead>
            <tbody>
              {sujetos.map((x) => (
                <tr key={x.id} class={x.id === sel ? 'sel' : ''} onClick={() => setSel(x.id)}>
                  <td><div class="trunc">{x.nombre}</div><div class="sub">{x.sub}</div></td>
                  <td class="num c-imp">{x.vig ? eurH(x.vig.coste_hora) : <span class="sub">{seg === 'empresa' ? <span class="falta">sin coste</span> : 'usa ' + (seg === 'persona' ? 'obra/empresa' : 'empresa')}</span>}</td>
                  <td class="c-fecha">{x.vig ? fecha(x.vig.desde) : ''}</td>
                  <td class="c-corta">{x.hist.length || ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {!sujetos.length && <div class="vacio">Nada que mostrar.</div>}
        </div>
        <div class="detalle">
          {s ? <Detalle key={seg + s.id} seg={seg} s={s} d={d} alGuardar={(m) => { setAviso(m); cargar(); }} /> : <div class="vacio">Elige {seg === 'obra' ? 'una obra' : 'una persona'}.</div>}
        </div>
      </Dividido>
    </div>
  );
}

function Detalle({ seg, s, d, alGuardar }) {
  const [imp, setImp] = useState('');
  const [desde, setDesde] = useState(hoyIso());
  const [nota, setNota] = useState('');
  const [confirmar, setConfirmar] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const quien = (uid) => (uid ? (d.gente.find((g) => g.user_id === uid) || {}).nombre || 'Otro usuario' : 'Sistema (migración)');
  const eventos = (id) => d.aud.filter((a) => a.registro_id === id);
  const pasada = desde && desde < hoyIso();
  const posterior = s.hist.filter((r) => r.desde > desde).map((r) => r.desde).sort()[0];

  const guardar = async (e) => {
    e.preventDefault();
    const v = Number(String(imp).replace(',', '.'));
    if (!imp || !(v >= 0) || !desde) { setError('Pon el coste por hora y desde qué día.'); return; }
    if (pasada && !confirmar) { setConfirmar(true); return; }
    setBusy(true); setError('');
    const fila = { ambito: seg, coste_hora: v, desde, nota: nota.trim() || null, ...(seg === 'persona' ? { empleado_id: s.id } : seg === 'obra' ? { obra_id: s.id } : { marca: MARCA }) };
    const { error: err } = await supabase.from('empleado_costes').insert(fila);
    setBusy(false); setConfirmar(false);
    if (err) { setError(err.code === '23505' ? 'Ya hay un coste que empieza ese mismo día. Elige otra fecha.' : 'No se pudo guardar: ' + err.message); return; }
    setImp(''); setNota('');
    alGuardar(`Guardado: ${s.nombre} · ${eurH(v)} desde ${fecha(desde)}.`);
  };

  return (
    <>
      <h2>{s.nombre}</h2>
      <form onSubmit={guardar}>
        <div class="dos">
          <Campo k="Coste por hora (€)"><input inputMode="decimal" value={imp} onInput={(e) => { setImp(e.target.value); setConfirmar(false); }} placeholder={s.vig ? String(s.vig.coste_hora).replace('.', ',') : '20,10'} /></Campo>
          <Campo k="Desde"><input type="date" value={desde} onInput={(e) => { setDesde(e.target.value); setConfirmar(false); }} /></Campo>
        </div>
        <Campo k="Nota (opcional)"><input value={nota} onInput={(e) => setNota(e.target.value)} placeholder={seg === 'persona' ? 'p. ej. nómina de noviembre' : seg === 'obra' ? 'p. ej. plus de desplazamiento' : 'p. ej. nóminas BSA'} /></Campo>
        {posterior && <div class="sub">Ya hay un coste desde el {fecha(posterior)}: este terminará el {fecha(new Date(new Date(posterior + 'T12:00') - 864e5).toISOString().slice(0, 10))}.</div>}
        {confirmar && (
          <div class="aviso aviso-error" role="alertdialog" aria-label="Fecha pasada">
            <b>La fecha es pasada ({fecha(desde)}).</b> Se recalcula el coste de las horas ya fichadas desde ese día y cambia el margen de las obras que ya habéis visto. Las certificaciones emitidas no cambian.
          </div>
        )}
        {error && <div class="aviso aviso-error" role="alert">{error}</div>}
        <div class="acciones">
          <button class="btn btn-pri" disabled={busy}>{confirmar ? 'Guardar igualmente' : 'Guardar coste'}</button>
          {confirmar && <button type="button" class="btn btn-sec" onClick={() => setConfirmar(false)}>Cancelar</button>}
        </div>
      </form>
      <h3>Histórico</h3>
      {!s.hist.length ? <div class="vacio">{seg === 'persona' ? 'Sin coste propio: sus horas usan el de la obra o el de la empresa.' : seg === 'obra' ? 'Sin coste de obra: sus horas usan el de cada persona o el de la empresa.' : 'Sin coste de empresa.'}</div> : (
        <ul class="hist-coste">
          {s.hist.map((r) => {
            const ev = eventos(r.id);
            const alta = ev.find((a) => a.accion === 'I');
            const cierre = ev.find((a) => a.accion === 'U' && a.cambios && a.cambios.hasta);
            return (
              <li key={r.id}>
                <div class="hist-cab"><b>{eurH(r.coste_hora)}</b><span>{fecha(r.desde)} → {r.hasta ? fecha(r.hasta) : <Estado tono="ok">vigente</Estado>}</span></div>
                <div class="sub">Alta: {alta ? `${quien(alta.usuario)} · ${fechaHora(alta.en)}` : fechaHora(r.created_at)}</div>
                {cierre && <div class="sub">Cerrado: {quien(cierre.usuario)} · {fechaHora(cierre.en)}</div>}
                {r.nota && <div class="sub">{r.nota}</div>}
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}

// Ficha de obra › Mano de obra: qué nivel se aplica a cada persona (RPC coste_obra_personas, solo Administración).
export function CosteObraPersonas({ id }) {
  const [filas, setFilas] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    leer(supabase.rpc('coste_obra_personas', { p_obra: id })).then(setFilas).catch((e) => { setError(e.message); setFilas([]); });
  }, [id]);
  if (!filas) return <Esqueleto n={3} />;
  const tot = filas.reduce((a, x) => ({ h: a.h + Number(x.horas || 0), c: a.c + Number(x.coste || 0) }), { h: 0, c: 0 });
  const num = (v) => Number(v || 0).toLocaleString('es-ES', { maximumFractionDigits: 2 });
  const eur = (v) => Number(v || 0).toLocaleString('es-ES', { style: 'currency', currency: 'EUR', useGrouping: 'always' });
  return (
    <section class="coste-personas">
      <h2>Coste por persona <a class="mas" href={`#/personal/coste/obra.${id}`}>Coste de esta obra ›</a></h2>
      {error && <div class="aviso aviso-error">{error}</div>}
      {!filas.length ? <div class="vacio">Sin horas fichadas en esta obra.</div> : (
        <div class="tabla-caja">
          <table class="tabla">
            <thead><tr><th>Persona</th><th class="c-media">Nivel aplicado</th><th class="num c-imp">€/h</th><th class="num c-numero">Horas</th><th class="num c-imp">Coste</th><th class="c-fecha">Periodo</th></tr></thead>
            <tbody>
              {filas.map((x) => (
                <tr key={x.empleado_id + x.nivel + x.coste_hora}>
                  <td><a href={`#/personal/coste/persona.${x.empleado_id}`}>{x.nombre || 'Persona'}</a></td>
                  <td class="c-media"><Estado tono={TONO_NIVEL[x.nivel]}>{NIVELES[x.nivel] || x.nivel}</Estado></td>
                  <td class="num c-imp">{eurH(x.coste_hora)}</td>
                  <td class="num c-numero">{num(x.horas)}</td>
                  <td class="num c-imp">{x.nivel === 'sin_coste' ? <span class="falta">sin coste</span> : eur(x.coste)}</td>
                  <td class="c-fecha">{fecha(x.desde)}{x.hasta !== x.desde ? ' – ' + fecha(x.hasta) : ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div class="pie">{num(tot.h)} h · <b>{eur(tot.c)}</b> (personal propio; la mano extra va en «€ reales» por mes)</div>
        </div>
      )}
    </section>
  );
}
