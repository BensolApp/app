// Bandeja única (#/bandeja, R2 · BEN-SIS-MEM-015 §3): todo lo pendiente de v_inicio_bandeja en una
// lista, con chips por tipo. Los fichajes por revisar salen uno a uno y se aceptan en bloque aquí
// (la misma RPC validar_fichaje que Control horario); el resto enlaza a su pantalla.
import { useEffect, useMemo, useState } from 'preact/hooks';
import { Esqueleto, useTeclas, Kbd, Estado } from './comun.jsx';
import { cargarBandeja, espera, rutaBandeja, tipoTxt, urgencia } from './inicio.jsx';
import { cargarCola, validarFichajes, motivosDe, MOTIVOS, dia, hora } from './control.jsx';

// En el móvil no hay fila elegida a la vista: el botón de arriba solo acepta lo marcado con la casilla
const movil = () => matchMedia('(max-width: 900px)').matches;

export function Bandeja({ base }) {
  const [b, setB] = useState(null);
  const [fich, setFich] = useState([]);
  const [tipo, setTipo] = useState('');
  const [sel, setSel] = useState(null);
  const [marcados, setMarcados] = useState(new Set());
  const [confirmar, setConfirmar] = useState(false);   // aceptar varios: segundo toque
  const [busy, setBusy] = useState(false);
  const [aviso, setAviso] = useState('');
  const [fallos, setFallos] = useState([]);   // [bloque, motivo] de cada lectura que falló: nunca «Nada pendiente» si algo falló
  const cargar = () => Promise.all([
    cargarBandeja().then((x) => ({ x }), (e) => ({ e })),
    cargarCola(base).then((f) => ({ f }), (e) => ({ e })),
  ]).then(([r, c]) => {
    // La cola de fichajes solo cuenta como fallo si hay fichajes pendientes (o no se sabe porque el resumen falló)
    const hayFich = r.e || r.x.some((i) => i.tipo === 'fichajes' && Number(i.n) > 0);
    setFallos([r.e && ['Resumen de pendientes', r.e.message], c.e && hayFich && ['Fichajes por revisar', c.e.message]].filter(Boolean));
    // Si falla el resumen pero la cola sí llegó, los fichajes se siguen pudiendo aceptar aquí
    setB(r.e ? (c.f && c.f.length ? [{ tipo: 'fichajes', n: c.f.length }] : []) : r.x.filter((i) => Number(i.n) > 0)); setFich(c.f || []);
  });
  const reintentar = () => { setB(null); setFallos([]); cargar(); };
  useEffect(() => { cargar(); }, []);

  // Una fila por aviso; los fichajes, uno a uno (si la cola no se pudo leer, una fila que enlaza a Fichajes por revisar)
  const filas = useMemo(() => (b || []).flatMap((i) => (i.tipo === 'fichajes' && fich.length
    ? fich.map((f) => ({ id: f.id, tipo: 'fichajes', fichaje: true, titulo: `${f.nombre || 'Sin nombre'} · ${dia(f.entrada)} ${hora(f.entrada)}–${hora(f.salida)}`, detalle: motivosDe(f).map((m) => MOTIVOS[m] || 'Por revisar').join(' · '), obra: f.obra, desde: f.entrada, ruta: '#/personal/fichajes' }))
    : [{ id: 'b-' + i.tipo, tipo: i.tipo, titulo: i.titulo, n: Number(i.n), otros: espera(i), desde: i.desde, ruta: rutaBandeja(i.ruta) }])), [b, fich]);
  const cuenta = useMemo(() => { const c = {}; filas.forEach((f) => { c[f.tipo] = (c[f.tipo] || 0) + (f.fichaje ? 1 : f.n); }); return c; }, [filas]);
  const total = filas.reduce((a, f) => a + (f.otros ? 0 : f.fichaje ? 1 : f.n), 0);
  const esperan = filas.reduce((a, f) => a + (f.otros ? f.n : 0), 0);
  // Lo que espera a otros, al final
  const lista = filas.filter((f) => !tipo || f.tipo === tipo).sort((x, y) => !!x.otros - !!y.otros);
  const fichVisibles = lista.filter((f) => f.fichaje);
  const actual = lista.find((f) => f.id === sel);
  const objetivo = marcados.size ? [...marcados].filter((id) => fichVisibles.some((f) => f.id === id)) : !movil() && actual && actual.fichaje ? [actual.id] : [];

  useEffect(() => { setConfirmar(false); }, [marcados, sel]);
  useEffect(() => { if (!lista.some((f) => f.id === sel)) setSel((lista[0] || {}).id || null); }, [lista.length, tipo]);
  const marcar = (id) => setMarcados((m) => { const n = new Set(m); n.has(id) ? n.delete(id) : n.add(id); return n; });
  const todos = () => setMarcados((m) => (m.size === fichVisibles.length ? new Set() : new Set(fichVisibles.map((f) => f.id))));
  const mover = (d) => { const i = lista.findIndex((f) => f.id === sel); const f = lista[Math.max(0, Math.min(lista.length - 1, i + d))]; if (f) setSel(f.id); };
  const aceptar = async (ids = objetivo) => {
    if (!ids.length || busy) return;
    if (ids.length > 1 && !confirmar) { setConfirmar(true); setAviso(`¿Aceptar ${ids.length} fichajes? Pulsa otra vez «Aceptar» (o A) para confirmar.`); return; }
    setConfirmar(false); setBusy(true); setAviso('');
    const txt = await validarFichajes(ids, true);
    setBusy(false); setMarcados(new Set()); setAviso(txt);
    await cargar();
  };
  useTeclas({
    arrowdown: () => mover(1), j: () => mover(1), arrowup: () => mover(-1), k: () => mover(-1),
    ' ': () => actual && actual.fichaje && marcar(actual.id), a: () => aceptar(),
    enter: () => actual && !actual.fichaje && (location.hash = actual.ruta),
  }, [lista, sel, marcados, busy, confirmar]);

  const chips = [['', 'Todo', fallos.length && !total ? '—' : total], ...Object.keys(cuenta).map((k) => [k, tipoTxt(k), cuenta[k]])];
  return (
    <>
      <header class="cab">
        <div><h1>Bandeja</h1><span class="sub">Todo lo pendiente en un sitio. Los fichajes se aceptan en bloque aquí.</span></div>
        <div class="cab-acc">
          <button class="btn btn-pri btn-peq" disabled={busy || !objetivo.length} onClick={() => aceptar()}>
            {confirmar ? `Confirmar: aceptar ${objetivo.length}` : `Aceptar fichajes${objetivo.length > 1 ? ' · ' + objetivo.length : ''}`} <span class="solo-ancho"><Kbd>A</Kbd></span></button>
        </div>
      </header>
      <div class="filtros">
        <div class="segmentos" role="group" aria-label="Tipo">
          {chips.map(([k, t, c]) => <button class={tipo === k ? 'on' : ''} aria-pressed={tipo === k} onClick={() => { setTipo(k); setMarcados(new Set()); }}>{t} · {c}</button>)}
        </div>
        <span class="ayuda"><Kbd>↑</Kbd><Kbd>↓</Kbd> mover · <Kbd>Espacio</Kbd> marcar · <Kbd>A</Kbd> aceptar · <Kbd>Intro</Kbd> abrir</span>
      </div>
      {aviso && <div class="aviso" role="status">{aviso}</div>}
      {b && fallos.length > 0 && (
        <div class="aviso aviso-error" role="alert">
          {fallos.map(([q, m]) => <div><b>No se pudo leer: {q}.</b> <span class="sub">{m}</span></div>)}
          <button class="btn btn-sec btn-peq" onClick={reintentar}>Reintentar</button>
        </div>
      )}
      {b && esperan > 0 && !tipo && <p class="sub"><b>Te tocan {total}.</b> Otros {esperan} esperan a otra persona y no cuentan en la campana.</p>}
      {!b ? <Esqueleto /> : !lista.length ? fallos.length ? null : <div class="vacio">Nada pendiente{tipo ? ' de este tipo' : ''}.</div> : (
        <div class="tabla-caja">
          <table class="tabla tabla-bandeja">
            <thead><tr>
              <th class="c-marca">{fichVisibles.length > 0 && <label><input type="checkbox" aria-label="Marcar todos los fichajes" title="Marcar todos los fichajes" checked={marcados.size > 0 && marcados.size === fichVisibles.length} onChange={todos} /> <span class="solo-movil">Marcar todos los fichajes</span></label>}</th>
              <th class="c-tipo">Tipo</th><th>Qué</th><th class="c-ancha">Obra</th><th class="c-cuantos num">Cuántos</th><th class="c-urg">Desde</th><th class="c-accion">Acción</th>
            </tr></thead>
            <tbody>
              {lista.map((f) => { const [tono, txt] = urgencia(f.desde); return (
                <tr key={f.id} class={(f.id === sel ? 'sel' : '') + (f.otros ? ' otros' : '') + (marcados.has(f.id) ? ' marcada' : '')} onClick={() => setSel(f.id)}>
                  <td class="c-marca" onClick={(e) => e.stopPropagation()}>{f.fichaje && <input type="checkbox" aria-label={'Marcar ' + f.titulo} checked={marcados.has(f.id)} onChange={() => marcar(f.id)} />}</td>
                  <td class="c-tipo"><span class="chip">{tipoTxt(f.tipo)}</span></td>
                  <td class="trunc c-que" title={f.detalle ? `${f.titulo} · ${f.detalle}` : f.titulo}>{f.titulo}{f.detalle && <span class="sub"> · {f.detalle}</span>}</td>
                  <td class="trunc c-ancha">{f.fichaje ? (f.obra || <span class="falta">Sin obra</span>) : <span class="sub">—</span>}</td>
                  <td class={'c-cuantos num' + (f.fichaje ? ' uno' : '')}>{f.fichaje ? 1 : f.n}</td>
                  <td class="c-urg"><Estado tono={tono}>{txt}</Estado></td>
                  <td class="c-accion" onClick={(e) => e.stopPropagation()}>{f.fichaje
                    ? <button class="btn btn-sec btn-peq" disabled={busy} onClick={() => aceptar([f.id])}>Aceptar</button>
                    : <a class="btn btn-sec btn-peq" href={f.ruta}>{f.otros ? 'Ver' : 'Abrir'} ›</a>}</td>
                </tr>
              ); })}
            </tbody>
          </table>
          <div class="pie">{marcados.size ? `${marcados.size} fichajes marcados: «Aceptar» se aplica a todos` : <>Marca fichajes con la casilla<span class="solo-ancho"> o <Kbd>Espacio</Kbd> y acepta con <Kbd>A</Kbd></span>. Para rechazar uno, ábrelo en <a href="#/personal/fichajes">Personal y RRHH › Fichajes por revisar</a>.</>}</div>
        </div>
      )}
    </>
  );
}
