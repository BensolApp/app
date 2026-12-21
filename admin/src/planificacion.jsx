// Planificación (X7, BEN-SIS-MEM-011): Gantt de fases con línea base, carga por persona y
// mano de obra prevista frente a real. La Semana (MEM-001) sigue en su módulo.
// Mover barras = update de obra_fases (inicio, fin) con la RLS de siempre; la línea base solo
// la fija la RPC obra_fijar_linea_base (el trigger protege base_inicio/base_fin).
import { useEffect, useMemo, useState } from 'preact/hooks';
import { supabase, leer, esAdmin } from './datos.js';
import { eur, fecha, num, nombreObra, porId, hoyIso, mesTxt } from './util.js';
import { Esqueleto, Campo, useTeclas } from './comun.jsx';
import { TablaPro } from './tablapro.jsx';
import { lunesDe } from './semana.jsx';

const msg = (e) => (e && e.message) || String(e);
const DIA = 86400000;
const aDia = (f) => Math.round(Date.parse(String(f).slice(0, 10) + 'T00:00:00Z') / DIA);
const deDia = (d) => new Date(d * DIA).toISOString().slice(0, 10);
const n = (x) => (x == null || x === '' ? null : Number(x));

export function Planificacion({ base, vista }) {
  const v = ['carga', 'mano-obra'].includes(vista) ? vista : 'gantt';
  return (
    <>
      <header class="cab"><h1>Planificación</h1>
        <nav class="pestanas">
          <a href="#/semana">Semana</a>
          <a href="#/planificacion/gantt" class={v === 'gantt' ? 'on' : ''}>Gantt</a>
          <a href="#/planificacion/carga" class={v === 'carga' ? 'on' : ''}>Carga por persona</a>
          <a href="#/planificacion/mano-obra" class={v === 'mano-obra' ? 'on' : ''}>Mano de obra</a>
        </nav>
      </header>
      {v === 'carga' ? <Carga /> : v === 'mano-obra' ? <ManoObraTodas base={base} /> : <Gantt base={base} />}
    </>
  );
}

// ---------- Gantt ----------
const ESCALAS = { dias: 22, semanas: 8, meses: 3 };
// Con obra: solo esa obra (pestaña Planificación de la ficha, R3), con o sin cerrar.
export function Gantt({ base, obra }) {
  const [fases, setFases] = useState(null);
  const [todas, setTodas] = useState(false);
  const [escala, setEscala] = useState('semanas');
  const [sel, setSel] = useState(null);
  const [aviso, setAviso] = useState('');
  const [hecho, setHecho] = useState('');
  const [fijar, setFijar] = useState(null);    // obra que se va a fijar
  const [arr, setArr] = useState(null);        // arrastre en curso { id, modo, x0, d }
  const cargar = () => leer((obra ? supabase.from('v_gantt_fases').select('*').eq('obra_id', obra) : supabase.from('v_gantt_fases').select('*')).order('numero', { ascending: false }).order('orden'))
    .then(setFases).catch((e) => { setAviso(msg(e)); setFases([]); });
  useEffect(() => { cargar(); }, []);
  const deBensol = useMemo(() => new Set(base.obras.filter((o) => (obra ? o.id === obra : todas || ['planificada', 'en_curso'].includes(o.estado))).map((o) => o.id)), [base, todas, obra]);
  const ver = useMemo(() => (fases || []).filter((f) => deBensol.has(f.obra_id)), [fases, deBensol]);
  const px = ESCALAS[escala];
  const rango = useMemo(() => {
    const ds = ver.flatMap((f) => [f.inicio, f.fin, f.base_inicio, f.base_fin]).filter(Boolean).map(aDia);
    const h = aDia(hoyIso());
    const a = Math.min(h - 7, ...ds) - 3, b = Math.max(h + 60, ...ds) + 7;
    return { a, b, dias: b - a };
  }, [ver]);
  const obras = useMemo(() => {
    const m = new Map();
    ver.forEach((f) => { if (!m.has(f.obra_id)) m.set(f.obra_id, { id: f.obra_id, codigo: f.codigo, nombre: f.obra, fases: [] }); m.get(f.obra_id).fases.push(f); });
    return [...m.values()];
  }, [ver]);
  const x = (f) => (aDia(f) - rango.a) * px;
  const meses = useMemo(() => {
    const out = [];
    for (let d = rango.a; d < rango.b; d++) { const s = deDia(d); if (d === rango.a || s.endsWith('-01')) out.push({ d, t: mesTxt(s) }); }
    return out;
  }, [rango]);
  const f = porId(ver.map((z) => ({ ...z, id: z.fase_id })), sel);

  const guardarFechas = async (id, inicio, fin) => {
    if (!esAdmin()) return;   // P1: sin administración, solo lectura
    if (inicio && fin && fin < inicio) { setAviso('El fin no puede ser antes del inicio.'); return; }
    setAviso(''); setHecho('');
    try {
      await leer(supabase.from('obra_fases').update({ inicio: inicio || null, fin: fin || null }).eq('id', id).select('id').single());
      setHecho('Fechas guardadas.'); await cargar();
    } catch (e) { setAviso(msg(e)); }
  };
  // Arrastrar: mover la barra entera o estirar por un extremo (días enteros)
  const empezar = (e, fz, modo) => {
    if (!esAdmin()) { setSel(fz.fase_id); return; }   // P1: sin administración, solo lectura
    e.preventDefault(); e.stopPropagation();
    e.currentTarget.setPointerCapture && e.currentTarget.setPointerCapture(e.pointerId);
    setSel(fz.fase_id);
    setArr({ id: fz.fase_id, modo, x0: e.clientX, d: 0, fz });
  };
  const mover = (e) => { if (arr) setArr({ ...arr, d: Math.round((e.clientX - arr.x0) / px) }); };
  const soltar = () => {
    if (!arr) return;
    const { fz, modo, d } = arr;
    setArr(null);
    if (!d) return;
    const i = aDia(fz.inicio), fn = aDia(fz.fin);
    const ni = modo === 'fin' ? i : i + d, nf = modo === 'ini' ? fn : fn + d;
    if (nf < ni) return;
    guardarFechas(fz.fase_id, deDia(ni), deDia(nf));
  };
  const barra = (fz) => {
    if (!fz.inicio || !fz.fin) return null;
    let i = aDia(fz.inicio), fn = aDia(fz.fin);
    if (arr && arr.id === fz.fase_id) { if (arr.modo !== 'fin') i += arr.d; if (arr.modo !== 'ini') fn += arr.d; }
    return { left: (i - rango.a) * px, width: Math.max(px, (fn - i + 1) * px) };
  };
  const doFijar = async (obra) => {
    if (!esAdmin()) return;   // P1: sin administración, solo lectura
    setAviso(''); setHecho('');
    try { const k = await leer(supabase.rpc('obra_fijar_linea_base', { p_obra: obra })); setHecho(`Línea base fijada en ${k} fases.`); setFijar(null); await cargar(); } catch (e) { setAviso(msg(e)); }
  };
  const ancho = rango.dias * px;
  return (
    <div class="gantt-pant">
      <div class="filtros">
        <div class="segmentos" role="group" aria-label="Escala">{Object.keys(ESCALAS).map((k) => <button class={escala === k ? 'on' : ''} onClick={() => setEscala(k)}>{k[0].toUpperCase() + k.slice(1)}</button>)}</div>
        {obra ? <a class="btn btn-ter btn-peq" href="#/planificacion/gantt">Ver todas las obras ›</a>
          : <label class="check"><input type="checkbox" checked={todas} onChange={(e) => setTodas(e.target.checked)} /> Incluir obras cerradas</label>}
        <span class="ayuda"><i class="g-ley-plan" /> plan · <i class="g-ley-base" /> línea base · <i class="g-ley-retraso" /> retrasada · arrastra la barra o sus extremos</span>
      </div>
      {aviso && <div class="aviso aviso-error">{aviso}</div>}
      {hecho && <div class="aviso aviso-ok" role="status">{hecho}</div>}
      {!fases ? <Esqueleto /> : !obras.length ? <div class="vacio">{obra ? 'Esta obra no tiene fases. Se crean en la app, al dar de alta la obra con su categoría.' : 'No hay fases en las obras en marcha.'}</div> : (
        <div class="gantt-cuerpo">
          <div class="gantt" onPointerMove={mover} onPointerUp={soltar} onPointerCancel={() => setArr(null)}>
            <div class="gantt-fila gantt-cab">
              <div class="gantt-etq">Obra · fase</div>
              <div class="gantt-tiempo" style={{ width: ancho + 'px' }}>
                {meses.map((m) => <span class="gantt-mes" style={{ left: (m.d - rango.a) * px + 'px' }}>{m.t}</span>)}
                <i class="gantt-hoy" style={{ left: x(hoyIso()) + 'px' }} title="Hoy" />
              </div>
            </div>
            {obras.map((o) => (
              <>
                <div class="gantt-fila gantt-obra">
                  <div class="gantt-etq"><a href={`#/obra/${o.id}`}><b>{o.codigo}</b> {o.nombre}</a>
                    {!esAdmin() ? null : fijar === o.id ? <span class="gantt-fijar"><button class="btn btn-pri btn-peq" onClick={() => doFijar(o.id)}>Sí, fijar</button><button class="btn btn-sec btn-peq" onClick={() => setFijar(null)}>No</button></span>
                      : <button class="btn btn-sec btn-peq" title="Guarda las fechas actuales como línea base (rehace la anterior)" onClick={() => setFijar(o.id)}>Fijar línea base</button>}
                  </div>
                  <div class="gantt-tiempo" style={{ width: ancho + 'px' }}><i class="gantt-hoy" style={{ left: x(hoyIso()) + 'px' }} /></div>
                </div>
                {o.fases.map((fz) => {
                  const b = barra(fz);
                  return (
                    <div class={'gantt-fila' + (sel === fz.fase_id ? ' sel' : '')} onClick={() => setSel(fz.fase_id)}>
                      <div class="gantt-etq gantt-fase"><span class="trunc">{fz.fase}</span>{fz.retrasada && <span class="chip falta">+{fz.desvio_dias} d</span>}{!fz.inicio && <span class="sub">sin fechas</span>}</div>
                      <div class="gantt-tiempo" style={{ width: ancho + 'px' }}>
                        <i class="gantt-hoy" style={{ left: x(hoyIso()) + 'px' }} />
                        {fz.base_inicio && fz.base_fin && <i class="gantt-base" style={{ left: x(fz.base_inicio) + 'px', width: Math.max(px, (aDia(fz.base_fin) - aDia(fz.base_inicio) + 1) * px) + 'px' }} title={`Línea base ${fecha(fz.base_inicio)} – ${fecha(fz.base_fin)}`} />}
                        {b && (
                          <div class={'gantt-barra' + (fz.retrasada ? ' retrasada' : '') + (fz.hecha_en ? ' hecha' : '')} style={{ left: b.left + 'px', width: b.width + 'px' }}
                            title={`${fz.fase}: ${fecha(fz.inicio)} – ${fecha(fz.fin)}${fz.pct != null ? ` · ${fz.pct} %` : ''}`} onPointerDown={(e) => empezar(e, fz, 'mover')}>
                            <span class="gantt-asa" onPointerDown={(e) => empezar(e, fz, 'ini')} />
                            <span class="gantt-asa fin" onPointerDown={(e) => empezar(e, fz, 'fin')} />
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </>
            ))}
          </div>
          <aside class="detalle gantt-det">{f ? <FaseFechas key={f.fase_id + f.inicio + f.fin} f={f} guardar={guardarFechas} /> : <div class="vacio">Elige una fase para cambiar sus fechas con el teclado.</div>}</aside>
        </div>
      )}
    </div>
  );
}

function FaseFechas({ f, guardar }) {
  const [i, setI] = useState(f.inicio || '');
  const [fn, setFn] = useState(f.fin || '');
  return (
    <form class="ficha" onSubmit={(e) => { e.preventDefault(); if (esAdmin()) guardar(f.fase_id, i, fn); }}>
      <div class="etq">{f.codigo} · {f.obra}</div>
      <div class="concepto">{f.fase}</div>
      <div class="datos">
        <Campo k="Inicio"><input type="date" value={i} disabled={!esAdmin()} onInput={(e) => setI(e.target.value)} /></Campo>
        <Campo k="Fin"><input type="date" value={fn} disabled={!esAdmin()} onInput={(e) => setFn(e.target.value)} /></Campo>
      </div>
      <div class="sub">Línea base: {f.base_inicio ? `${fecha(f.base_inicio)} – ${fecha(f.base_fin)}` : 'sin fijar'}{f.retrasada ? ` · retrasada ${f.desvio_dias} días` : ''}{f.hecha_en ? ' · hecha' : ''}</div>
      <div class="acciones escribe"><button class="btn btn-pri">Guardar fechas</button></div>
    </form>
  );
}

// ---------- Carga por persona ----------
const sumaDias = (f, k) => deDia(aDia(f) + k);
function Carga() {
  const [desde, setDesde] = useState(sumaDias(lunesDe(hoyIso()), -14));
  const [d, setD] = useState(null);
  const [aviso, setAviso] = useState('');
  const semanas = useMemo(() => Array.from({ length: 12 }, (_, k) => sumaDias(desde, k * 7)), [desde]);
  const hasta = semanas[semanas.length - 1];
  useEffect(() => {
    setD(null);
    Promise.all([
      leer(supabase.from('v_carga_persona').select('*').gte('semana', desde).lte('semana', hasta)),
      leer(supabase.from('planificacion').select('empleado_id,fecha').gte('fecha', desde).lte('fecha', sumaDias(hasta, 6))),
    ]).then(([c, p]) => {
      // semanas con sábado planificado por persona
      const sab = new Set(p.filter((x) => new Date(x.fecha + 'T12:00').getDay() === 6).map((x) => `${x.empleado_id}|${lunesDe(x.fecha)}`));
      setD({ c, sab });
    }).catch((e) => { setAviso(msg(e)); setD({ c: [], sab: new Set() }); });
  }, [desde]);
  useTeclas({ arrowleft: () => setDesde(sumaDias(desde, -7)), arrowright: () => setDesde(sumaDias(desde, 7)) }, [desde]);
  const gente = useMemo(() => {
    if (!d) return [];
    const m = new Map();
    d.c.forEach((r) => { if (!m.has(r.empleado_id)) m.set(r.empleado_id, { id: r.empleado_id, nombre: r.trabajador, s: {} }); m.get(r.empleado_id).s[String(r.semana).slice(0, 10)] = r; });
    return [...m.values()].sort((a, b) => String(a.nombre).localeCompare(String(b.nombre), 'es'));
  }, [d]);
  const clase = (r, emp, s) => {
    const c = n(r.carga_pct);
    if (c == null) return { cls: 'cg-roja', t: 'sin días' };
    if (c > 100 && d.sab.has(`${emp}|${s}`)) return { cls: 'cg-ambar', t: 'horas extra' };   // sábado: horas extra, no sobrecarga
    if (c > 110) return { cls: 'cg-roja', t: '' };
    if (c >= 90) return { cls: 'cg-ambar', t: '' };
    return { cls: 'cg-verde', t: '' };
  };
  return (
    <div class="carga">
      <div class="filtros">
        <button class="btn btn-sec btn-peq" onClick={() => setDesde(sumaDias(desde, -28))} aria-label="Semanas anteriores">‹</button>
        <button class="btn btn-sec btn-peq" onClick={() => setDesde(sumaDias(lunesDe(hoyIso()), -14))}>Hoy</button>
        <button class="btn btn-sec btn-peq" onClick={() => setDesde(sumaDias(desde, 28))} aria-label="Semanas siguientes">›</button>
        <span class="ayuda"><i class="cg-muestra cg-verde" /> &lt; 90 % · <i class="cg-muestra cg-ambar" /> 90-110 % o sábado (horas extra) · <i class="cg-muestra cg-roja" /> &gt; 110 % · ← → semanas</span>
      </div>
      {aviso && <div class="aviso aviso-error">{aviso}</div>}
      {!d ? <Esqueleto /> : !gente.length ? <div class="vacio">Nadie planificado en estas semanas.</div> : (
        <div class="tabla-caja carga-caja">
          <table class="tabla carga-tabla">
            <thead><tr><th class="carga-quien">Persona</th>{semanas.map((s) => <th class={'num' + (s === lunesDe(hoyIso()) ? ' sem-hoy' : '')}>{fecha(s).slice(0, 5)}</th>)}</tr></thead>
            <tbody>{gente.map((g) => (
              <tr>
                <td class="carga-quien"><div class="trunc">{g.nombre}</div></td>
                {semanas.map((s) => {
                  const r = g.s[s];
                  if (!r) return <td class="num sub">—</td>;
                  const k = clase(r, g.id, s);
                  return <td class={'num ' + k.cls} title={`${num(r.horas_plan, 1)} h de ${num(r.capacidad, 1)} h · ${r.obras} obras${k.t ? ' · ' + k.t : ''}`}>{r.carga_pct == null ? '—' : `${r.carga_pct} %`}{k.t && <span class="cg-extra">{k.t}</span>}</td>;
                })}
              </tr>
            ))}</tbody>
          </table>
        </div>
      )}
      <p class="sub">Capacidad = días laborables de la semana (sin festivos ni ausencias) × horas de la jornada. Lo planificado en sábado cuenta como horas extra.</p>
    </div>
  );
}

// ---------- Mano de obra prevista frente a real (todas las obras) ----------
function ManoObraTodas({ base }) {
  const [filas, setFilas] = useState(null);
  const [sel, setSel] = useState(null);
  useEffect(() => {
    leer(supabase.from('v_obra_mo_prevista_real').select('*').order('mes', { ascending: false }))
      .then((r) => setFilas(r.filter((x) => porId(base.obras, x.obra_id)).map((x) => ({ ...x, id: x.obra_id + x.mes })))).catch(() => setFilas([]));
  }, []);
  const obra = (x) => nombreObra(porId(base.obras, x.obra_id));
  return (
    <TablaPro id="plan-mano-obra" filas={filas} sel={sel} onSel={setSel} vacio="Sin horas planificadas ni fichadas."
      cols={[
        { id: 'obra', t: 'Obra', f: (x) => <a class="trunc enlace-obra" href={`#/obra/${x.obra_id}/mano-obra`}>{obra(x)}</a>, v: obra, agrupar: true, cls: 'c-ancha' },
        { id: 'mes', t: 'Mes', f: (x) => mesTxt(x.mes), v: (x) => x.mes, cls: 'c-media', agrupar: true },
        { id: 'hp', t: 'Horas previstas', f: (x) => num(x.horas_previstas, 1), v: (x) => n(x.horas_previstas), cls: 'num c-numero' },
        { id: 'hr', t: 'Horas reales', f: (x) => num(x.horas_reales, 1), v: (x) => n(x.horas_reales), cls: 'num c-numero' },
        { id: 'cp', t: '€ previstos', f: (x) => eur(x.coste_previsto), v: (x) => n(x.coste_previsto), cls: 'num c-imp', suma: true, coste: true },
        { id: 'cr', t: '€ reales', f: (x) => eur(x.coste_real), v: (x) => n(x.coste_real), cls: 'num c-imp', suma: true, coste: true },
        { id: 'av', t: 'Avisos', f: (x) => (Number(x.dias_sin_coste) ? <span class="chip chip-aviso">sin coste/h ({x.dias_sin_coste} d)</span> : ''), v: (x) => n(x.dias_sin_coste), cls: 'c-media' },
      ]} />
  );
}
