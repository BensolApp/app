// Presupuesto de fachada de Marès (MAR-SIS-MEM-002; A6 de MAR-SIS-MEM-001). Se abre desde la ficha de la oportunidad.
// Datos (etapa216): presupuesto_catalogo (77 partidas MARES; precio nulo = sin precio), presupuesto_lineas_fachada,
// presupuesto_parametros (por marca: interruptor «precios provisionales», SS, IVA, mínimo, K pem/coste, validez).
// La fórmula es la del motor (mares-app/herramientas/motor_fachada.py) y la de presupuesto_fachada_totales (SQL):
// pu = redondeo(precio × coef) a 2 decimales (4 si < 1 €), importe = redondeo(medición × pu), SS sobre la suma,
// IVA sobre la base (el mínimo de obra es solo un aviso interno: minimo-obra.js). Las partidas sin precio salen «A valorar» y no suman.
// El PDF (jsPDF del panel) usa los totales que devuelve presupuesto_fachada_emitir (la base manda). Con precios
// provisionales lleva la banda en cada página; el definitivo lo bloquea la base si quedan provisionales o sin precio.
import { useEffect, useMemo, useState } from 'preact/hooks';
import { supabase, leer, marcaActiva, puede } from './datos.js';
import { eur, fecha, num } from './util.js';
import { Dato, Esqueleto, Estado } from './comun.jsx';
import { minimoNoAlcanzado } from './minimo-obra.js';

const msg = (e) => (e && e.message) || String(e);
// jsPDF del propio panel (/vendor), como el registro de EPI de Personal.
let jspdf = null;
const cargarJsPDF = () => jspdf || (jspdf = new Promise((res, rej) => {
  if (window.jspdf) return res(window.jspdf.jsPDF);
  const s = document.createElement('script'); s.src = '/vendor/jspdf.umd.min.js';
  s.onload = () => res(window.jspdf.jsPDF); s.onerror = () => { jspdf = null; rej(new Error('No se pudo cargar el generador de PDF')); };
  document.head.appendChild(s);
}));

// ---------- Cálculo (igual que presupuesto_fachada_totales) ----------
const red = (x, d) => { const n = Number(x); if (!Number.isFinite(n) || Math.abs(n) < 1e-9) return 0; return Number(Math.round(Number(Number(n.toFixed(8)) + 'e' + d)) + 'e-' + d); };
export const r2 = (x) => red(x, 2);
export const rpu = (x) => red(x, Math.abs(Number(x)) < 1 ? 4 : 2);
export const sinPrecio = (l) => l.precio == null || l.precio === '';
// Medición, precio y coeficiente con la precisión de la base (numeric 14,3 · 14,6 · 8,4), para que pantalla y PDF coincidan.
export const pu = (l) => (sinPrecio(l) ? null : rpu(red(l.precio, 6) * red(l.coef || 1, 4)));
export const importe = (l) => (sinPrecio(l) ? null : r2(red(l.medicion || 0, 3) * pu(l)));
export function calcular(lineas, par, ivaPct) {
  const caps = new Map();
  for (const l of lineas) {
    const c = caps.get(l.capitulo) || { capitulo: l.capitulo, importe: 0, sin_precio: 0 };
    if (sinPrecio(l)) c.sin_precio += 1; else c.importe += importe(l);
    caps.set(l.capitulo, c);
  }
  const capitulos = [...caps.values()].map((c) => ({ ...c, importe: r2(c.importe) })).sort((a, b) => String(a.capitulo).localeCompare(String(b.capitulo)));
  const suma = r2(capitulos.reduce((s, c) => s + c.importe, 0));
  const ssPct = Number((par && par.ss_pct) || 0);
  const ss = r2(suma * ssPct / 100);
  const base = r2(suma + ss);
  const iva = r2(base * Number(ivaPct || 0) / 100);
  return { capitulos, suma, ss_pct: ssPct, ss, base, iva_pct: Number(ivaPct || 0), iva, total: r2(base + iva),
    lineas: lineas.length, sin_precio: lineas.filter(sinPrecio).length, precios_provisionales: !par || par.precios_provisionales !== false };
}
// Precio de venta desde el catálogo (MOTOR.md §1): pem × K pem, coste × K coste; el resto tal cual. Sin redondear: el
// redondeo va al multiplicar por el coeficiente, como en el motor.
export const precioVenta = (c, par) => (c.precio == null ? null
  : Number((Number(c.precio) * (c.tipo_precio === 'pem' ? Number(par.k_pem) : c.tipo_precio === 'coste' ? Number(par.k_coste) : 1)).toFixed(6)));

const nuevoId = () => (crypto.randomUUID ? crypto.randomUUID() : 'xxxxxxxx-xxxx-4xxx-8xxx-xxxxxxxxxxxx'.replace(/x/g, () => (Math.random() * 16 | 0).toString(16)));
const CAMPOS = ['capitulo', 'codigo', 'descripcion', 'unidad', 'medicion', 'precio', 'coef', 'tipo_precio', 'precio_catalogo', 'notas', 'orden'];
const limpia = (l) => ({ id: l.id, ...Object.fromEntries(CAMPOS.map((k) => [k, l[k] === '' ? null : l[k]])),
  medicion: red(l.medicion || 0, 3), coef: red(l.coef, 4), precio: sinPrecio(l) ? null : red(l.precio, 6) });
// Error de una línea antes de guardar (la base lo rechazaría con un mensaje técnico).
const fallaLinea = (l) => (!String(l.descripcion || '').trim() ? 'sin descripción'
  : !(Number(l.coef) > 0) ? 'coeficiente vacío o 0' : !(Number(l.medicion) >= 0) || l.medicion === '' ? 'medición vacía o negativa'
  : !sinPrecio(l) && !(Number(l.precio) >= 0) ? 'precio negativo' : '');
const LIBRE = '19 Otros trabajos';
const TIPOS = { venta: 'venta', pem: 'PEM × K', coste: 'coste × K', estimado: 'estimado', tasa: 'tasa', criterio: 'criterio' };

// ---------- Editor ----------
export function EditorPresupuesto({ id }) {
  const [d, setD] = useState(null);        // { pre, op, par, cat }
  const [lineas, setLineas] = useState([]);
  const [borradas, setBorradas] = useState([]);
  const [sucias, setSucias] = useState(new Set());
  const [iva, setIva] = useState(null);
  const [urgencia, setUrgencia] = useState(false);
  const [buscar, setBuscar] = useState('');
  const [error, setError] = useState('');
  const [aviso, setAviso] = useState('');
  const [busy, setBusy] = useState(false);
  const [dialogo, setDialogo] = useState(false);
  const cargar = async () => {
    try {
      const [pre] = await leer(supabase.from('presupuestos').select('id,titulo,iva_pct,marca,ajustes,validez_dias,created_at,updated_at,total_venta').eq('id', id).eq('marca', marcaActiva()));
      if (!pre) { setD(false); return; }
      const [op] = await leer(supabase.from('crm_oportunidades').select('id,codigo,titulo,direccion,municipio,etapa,importe_presupuesto,contacto:crm_contactos(nombre),empresa:crm_empresas(nombre)')
        .eq('presupuesto_id', id).eq('marca', marcaActiva()));
      const [par] = await leer(supabase.from('presupuesto_parametros').select('*').eq('marca', marcaActiva()));
      const cat = await leer(supabase.from('presupuesto_catalogo').select('id,codigo,capitulo,descripcion,unidad,precio,tipo_precio,fuente,coeficientes,notas,orden')
        .eq('marca', marcaActiva()).eq('activo', true).order('orden'));
      const ls = await leer(supabase.from('presupuesto_lineas_fachada').select('id,capitulo,codigo,descripcion,unidad,medicion,precio,coef,tipo_precio,precio_catalogo,notas,orden')
        .eq('presupuesto_id', id).order('orden'));
      setD({ pre, op: op || null, par: par || null, cat });
      setLineas(ls.map((l) => ({ ...l, precio: l.precio == null ? null : Number(Number(l.precio).toFixed(6)), medicion: Number(l.medicion), coef: Number(l.coef) }))); setBorradas([]); setSucias(new Set()); setIva(Number(pre.iva_pct)); setUrgencia(!!(pre.ajustes && pre.ajustes.urgencia));
    } catch (e) { setError(msg(e)); setD((x) => x || false); }
  };
  useEffect(() => { cargar(); }, [id]);
  const edita = puede('comercial', 'editar');
  const t = useMemo(() => (d && d.par !== undefined ? calcular(lineas, d.par, iva) : null), [lineas, d, iva]);
  const resultados = useMemo(() => {
    if (!d || !buscar.trim()) return [];
    const q = buscar.trim().toLowerCase();
    return d.cat.filter((c) => c.codigo.toLowerCase().includes(q) || c.descripcion.toLowerCase().includes(q) || c.capitulo.toLowerCase().includes(q)).slice(0, 12);
  }, [buscar, d]);
  if (d === null) return error ? <div class="aviso aviso-error" role="alert">{error}</div> : <Esqueleto n={12} />;
  if (d === false) return <div class="vacio" role="alert"><h1>Presupuesto no encontrado</h1><p class="sub">{error || 'No existe o no tienes permiso para verlo.'}</p><a class="btn btn-sec" href="#/comercial/embudo">Ir al embudo</a></div>;
  if (!d.par) return <div class="aviso aviso-error" role="alert">Faltan los parámetros de presupuesto de esta marca (Comercial › Precios y ajustes).</div>;
  const { pre, op, par } = d;
  const provisional = par.precios_provisionales !== false;
  const cambios = sucias.size + borradas.length + (iva !== Number(pre.iva_pct) ? 1 : 0) + (urgencia !== !!(pre.ajustes && pre.ajustes.urgencia) ? 1 : 0);
  const minimo = minimoNoAlcanzado(t.base, t.lineas, par, urgencia);
  const marcar = (lid) => setSucias((s) => new Set(s).add(lid));
  const poner = (lid, k) => (e) => { const v = e.target.value; setLineas((ls) => ls.map((l) => (l.id === lid ? { ...l, [k]: v } : l))); marcar(lid); };
  const sig = () => (lineas.reduce((m, l) => Math.max(m, Number(l.orden) || 0), 0) + 10);
  const anadir = (c) => {
    const l = { id: nuevoId(), capitulo: c ? c.capitulo : LIBRE, codigo: c ? c.codigo : null, descripcion: c ? c.descripcion : '', unidad: c ? c.unidad : 'ud',
      medicion: 0, precio: c ? precioVenta(c, par) : null, coef: 1, tipo_precio: c ? c.tipo_precio : null, precio_catalogo: c ? c.precio : null, notas: c && c.coeficientes ? 'Coeficientes del motor: ' + c.coeficientes.replace(/\|/g, ', ') : null, orden: sig(), _nueva: true };
    setLineas((ls) => [...ls, l]); marcar(l.id); setBuscar('');
  };
  const quitar = (l) => { setLineas((ls) => ls.filter((x) => x.id !== l.id)); setSucias((s) => { const n = new Set(s); n.delete(l.id); return n; }); if (!l._nueva) setBorradas((b) => [...b, l.id]); };
  const guardar = async () => {
    setBusy(true); setError(''); setAviso('');
    try {
      const mala = lineas.find((l) => sucias.has(l.id) && fallaLinea(l));
      if (mala) throw new Error(`Revisa la partida ${mala.codigo || mala.descripcion || 'libre'}: ${fallaLinea(mala)}.`);
      // Todo en una transacción (etapa218): si falla algo no se borra nada; si otra persona guardó antes, se avisa.
      await leer(supabase.rpc('presupuesto_fachada_guardar', { p_presupuesto: id, p_lineas: lineas.filter((l) => sucias.has(l.id)).map(limpia),
        p_borrar: borradas, p_iva: iva, p_version: pre.updated_at, p_urgencia: urgencia }));
      await cargar(); setAviso('Presupuesto guardado.');
    } catch (e) { setError(msg(e)); }
    setBusy(false);
  };
  const grupos = t.capitulos.map((c) => ({ ...c, lineas: lineas.filter((l) => l.capitulo === c.capitulo).sort((a, b) => (Number(a.orden) || 0) - (Number(b.orden) || 0)) }));
  const capitulosCat = [...new Set([...d.cat.map((c) => c.capitulo), LIBRE])];
  return (
    <>
      <header class="cab">
        <div><span class="sub">{op ? `${op.codigo} · ` : ''}Presupuesto de fachada · creado el {fecha(pre.created_at)}</span><h1>{pre.titulo || 'Presupuesto Marès'}</h1></div>
        <div class="acciones presu-acciones">
          {op && <a class="btn btn-sec" href={`#/comercial/oportunidad/${op.id}`}>Volver a la oportunidad</a>}
          {edita && <button class="btn btn-sec" disabled={busy || !cambios} onClick={guardar}>Guardar{cambios ? ` · ${cambios}` : ''}</button>}
          <button class="btn btn-pri" disabled={busy || !lineas.length || cambios > 0} title={cambios ? 'Guarda antes los cambios' : !lineas.length ? 'Añade al menos una partida' : ''} onClick={() => setDialogo(true)}>Generar PDF</button>
        </div>
      </header>
      {provisional && <div class="banda-provisional" role="note">PRECIOS PROVISIONALES · pendientes de aprobación de precios, coeficientes e IVA</div>}
      {error && <div class="aviso aviso-error" role="alert">{error}</div>}
      {aviso && <div class="aviso aviso-ok" role="status">{aviso}</div>}
      {t.sin_precio > 0 && <div class="aviso" role="note">{t.sin_precio} partida{t.sin_precio === 1 ? '' : 's'} sin precio: sale{t.sin_precio === 1 ? '' : 'n'} «A valorar» y no suma{t.sin_precio === 1 ? '' : 'n'}. Bloquea{t.sin_precio === 1 ? '' : 'n'} el PDF definitivo, no el provisional.</div>}
      {minimo != null && <div class="aviso" role="note">Por debajo del mínimo {urgencia ? 'de urgencia o pequeña reparación' : 'de obra'}: {eur(t.base)} sin IVA, mínimo {eur(minimo)}{t.sin_precio ? ' (faltan partidas por valorar)' : ''}. Aviso interno: no bloquea ni sale en el PDF.</div>}
      <div class="presu-editor">
        <section class="presu-lineas">
          {edita && <div class="presu-buscar buscar-emp">
            <label class="campo"><span class="etq">Añadir partida del catálogo de Marès ({d.cat.length})</span>
              <input type="search" placeholder="Código o texto: canto, andamio, pintura…" value={buscar} onInput={(e) => setBuscar(e.target.value)} /></label>
            {resultados.length > 0 && <ul role="listbox">{resultados.map((c) => (
              <li role="option" onClick={() => anadir(c)} onKeyDown={(e) => e.key === 'Enter' && anadir(c)} tabIndex={0}>
                <b>{c.codigo}</b> {c.descripcion} <span class="sub">· {c.unidad} · {c.precio == null ? <Estado tono="av">sin precio</Estado> : eur(precioVenta(c, par))}</span>
              </li>))}</ul>}
            <button class="btn btn-ter btn-peq" onClick={() => anadir(null)}>Partida libre</button>
          </div>}
          {!lineas.length && <div class="vacio"><p>Sin partidas. Busca en el catálogo o añade una partida libre.</p></div>}
          <datalist id="presu-capitulos">{capitulosCat.map((c) => <option value={c} />)}</datalist>
          {grupos.map((g) => (
            <div class="presu-cap">
              <h2><span>{g.capitulo}</span><span class="num">{g.sin_precio ? <span class="sub">{g.sin_precio} a valorar · </span> : ''}{eur(g.importe)}</span></h2>
              {g.lineas.map((l) => (
                <fieldset class={'presu-fila' + (sinPrecio(l) ? ' sin-precio' : '')} disabled={!edita || busy}>
                  <div class="presu-desc">
                    <span class="sub">{l.codigo || 'Libre'}{l.tipo_precio ? ` · ${TIPOS[l.tipo_precio] || l.tipo_precio}` : ''}{l.notas ? ` · ${l.notas}` : ''}</span>
                    <textarea rows={1} aria-label="Descripción" value={l.descripcion} onInput={poner(l.id, 'descripcion')} />
                    {!l.codigo && <input list="presu-capitulos" aria-label="Capítulo" value={l.capitulo} onInput={poner(l.id, 'capitulo')} />}
                  </div>
                  <label><span class="etq">Ud</span><input aria-label="Unidad" value={l.unidad} onInput={poner(l.id, 'unidad')} /></label>
                  <label><span class="etq">Medición</span><input type="number" min="0" step="0.01" class="num" aria-label="Medición" value={l.medicion} onInput={poner(l.id, 'medicion')} /></label>
                  <label><span class="etq">Precio</span><input type="number" min="0" step="0.01" class="num" aria-label="Precio de venta" placeholder="sin precio" value={l.precio ?? ''} onInput={poner(l.id, 'precio')} /></label>
                  <label><span class="etq">Coef.</span><input type="number" min="0.01" step="0.01" class="num" aria-label="Coeficiente" value={l.coef} onInput={poner(l.id, 'coef')} /></label>
                  <span class="num"><span class="etq">P. unitario</span>{sinPrecio(l) ? '—' : eur(pu(l))}</span>
                  <span class="num presu-imp"><span class="etq">Importe</span>{sinPrecio(l) ? <Estado tono="av">A valorar</Estado> : eur(importe(l))}</span>
                  {edita ? <button type="button" class="btn btn-ter btn-peq" aria-label="Quitar partida" title="Quitar" onClick={() => quitar(l)}>Quitar</button> : <span />}
                </fieldset>
              ))}
            </div>
          ))}
        </section>
        <aside class="detalle presu-resumen">
          <h2>Resumen</h2>
          <table class="desglose"><tbody>
            {t.capitulos.map((c) => <tr><td>{c.capitulo}</td><td class="num">{eur(c.importe)}</td></tr>)}
            <tr class="total"><td>Suma de capítulos</td><td class="num">{eur(t.suma)}</td></tr>
            <tr><td>Seguridad y salud ({num(t.ss_pct)} %)</td><td class="num">{eur(t.ss)}</td></tr>
            <tr class="total"><td>Total sin IVA</td><td class="num"><b>{eur(t.base)}</b></td></tr>
            <tr><td><label class="presu-iva">IVA <select disabled={!edita || busy} value={String(iva)} onChange={(e) => setIva(Number(e.target.value))}>
              {[10, 21].map((v) => <option value={v}>{v} %</option>)}</select></label></td><td class="num">{eur(t.iva)}</td></tr>
            <tr class="total"><td><b>TOTAL</b></td><td class="num"><b>{eur(t.total)}</b></td></tr>
          </tbody></table>
          <div class="datos">
            <label class="check"><input type="checkbox" checked={urgencia} disabled={!edita || busy} onChange={(e) => setUrgencia(e.target.checked)} /> Urgencia o pequeña reparación</label>
            <Dato k="Mínimo (interno)">{(() => { const v = urgencia ? par.minimo_urgencia : par.minimo_obra; return v == null ? 'sin fijar' : eur(v); })()}</Dato>
            <Dato k="Validez">{pre.validez_dias} días</Dato>
            <Dato k="Precios">{provisional ? 'provisionales' : 'aprobados'}</Dato>
            {op && <Dato k="Oportunidad">{op.codigo} · {op.etapa.replace(/_/g, ' ')}</Dato>}
            {pre.ajustes && pre.ajustes.ultimo_pdf && <Dato k="Último PDF">{fecha(pre.ajustes.ultimo_pdf.at)} · {pre.ajustes.ultimo_pdf.definitivo ? 'definitivo' : 'provisional'} · {eur(pre.ajustes.ultimo_pdf.total_con_iva ?? pre.ajustes.ultimo_pdf.total)} con IVA</Dato>}
          </div>
          <p class="sub">P. unitario = precio × coeficiente, redondeado. Precio de catálogo: venta tal cual; PEM × {num(par.k_pem, 4)}; coste × {num(par.k_coste, 4)}.</p>
        </aside>
      </div>
      {dialogo && <DialogoPdf pre={pre} op={op} t={t} provisional={provisional} edita={edita} cerrar={() => setDialogo(false)}
        hecho={async (m) => { setDialogo(false); setAviso(m); await cargar(); }} />}
    </>
  );
}

// ---------- Diálogo del PDF ----------
const ANTES_DE_ENVIAR = ['nuevo', 'contactado', 'visita_agendada', 'visitado'];
function DialogoPdf({ pre, op, t, provisional, edita, cerrar, hecho }) {
  const bloqueo = provisional ? 'Los precios siguen marcados como provisionales (Comercial › Precios y ajustes).' : t.sin_precio ? `${t.sin_precio} partida(s) sin precio.` : '';
  const [definitivo, setDefinitivo] = useState(false);
  const [pasar, setPasar] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const puedePasar = edita && op && (ANTES_DE_ENVIAR.includes(op.etapa) || op.etapa === 'presupuesto_enviado');
  const generar = async () => {
    setBusy(true); setError('');
    try {
      const srv = await leer(supabase.rpc('presupuesto_fachada_emitir', { p_presupuesto: pre.id, p_definitivo: definitivo }));
      const ls = await leer(supabase.from('presupuesto_lineas_fachada').select('capitulo,codigo,descripcion,unidad,medicion,precio,coef,orden').eq('presupuesto_id', pre.id).order('orden'));
      await pdfPresupuesto({ pre, op, t: srv, lineas: ls, provisional: !definitivo });
      let extra = '';
      if (pasar && puedePasar) {
        const cambios = { importe_presupuesto: Number(srv.base), ...(ANTES_DE_ENVIAR.includes(op.etapa) ? { etapa: 'presupuesto_enviado' } : {}) };
        const r = await leer(supabase.from('crm_oportunidades').update(cambios).eq('id', op.id).eq('marca', marcaActiva()).select('id'));
        if (!r.length) throw new Error('PDF generado, pero la oportunidad no se actualizó: sin permiso.');
        extra = cambios.etapa ? ` La oportunidad pasa a «Presupuesto enviado» con ${eur(srv.base)} sin IVA.` : ` Importe presupuestado: ${eur(srv.base)} sin IVA.`;
      }
      await hecho(`PDF ${definitivo ? 'definitivo' : 'con PRECIOS PROVISIONALES'} generado (${eur(srv.total)} con IVA).${extra}`);
    } catch (e) { setError(msg(e)); setBusy(false); }
  };
  return (
    <div class="paleta-fondo" onClick={cerrar}>
      <div class="paleta dialogo" role="dialog" aria-modal="true" aria-label="Generar PDF del presupuesto" onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.key === 'Escape' && cerrar()}>
        <div class="visor-cab"><h2>Generar PDF del presupuesto</h2></div>
        <div class="dialogo-cuerpo">
          <fieldset class="sin-borde" disabled={busy}>
            <label class="check"><input type="radio" name="tipo" checked={!definitivo} onChange={() => setDefinitivo(false)} /> Provisional, con la banda «PRECIOS PROVISIONALES» en cada página</label>
            <label class="check"><input type="radio" name="tipo" checked={definitivo} disabled={!!bloqueo} onChange={() => setDefinitivo(true)} /> Definitivo{bloqueo ? ` · bloqueado: ${bloqueo}` : ''}</label>
            {puedePasar && <label class="check"><input type="checkbox" checked={pasar} onChange={(e) => setPasar(e.target.checked)} />
              {ANTES_DE_ENVIAR.includes(op.etapa) ? ` Pasar la oportunidad ${op.codigo} a «Presupuesto enviado» con importe ${eur(t.base)} sin IVA` : ` Actualizar el importe presupuestado de ${op.codigo} a ${eur(t.base)} sin IVA`}</label>}
            <p class="sub">Total {eur(t.total)} con IVA {num(t.iva_pct)} %. El PDF se descarga en este equipo; enviarlo al cliente es un paso aparte.</p>
          </fieldset>
          {error && <div class="aviso aviso-error" role="alert">{error}</div>}
          <div class="acciones"><button class="btn btn-pri" disabled={busy} onClick={generar}>{busy ? 'Generando…' : 'Generar PDF'}</button><button class="btn btn-sec" onClick={cerrar}>Cancelar</button></div>
        </div>
      </div>
    </div>
  );
}

// ---------- PDF con la marca Marès ----------
// Colores de marca: verde #1E5A44 / #164433, marès #B98B4E, cal #F7F8F5, tinta #16201C. Tipografía del PDF: Helvetica
// (las de pantalla, Archivo e Instrument Sans, no están en TTF dentro del panel). Logo en texto: «Marès Fachadas».
const C = { verde: [30, 90, 68], verdeO: [22, 68, 51], mares: [185, 139, 78], cal: [247, 248, 245], tinta: [22, 32, 28], gris: [110, 118, 114] };
const EMPRESA = 'Marès Fachadas · marca de BENSOL INGENIERIA, S.L. · NIF B56564701 · C/ Can Calafat 21, Nave 2, Pol. Ind. Son Oms, 07199 Palma';
const CONTACTO = 'info@maresfachadas.es · maresfachadas.es';
const e2 = (n) => Number(n).toLocaleString('es-ES', { minimumFractionDigits: 2, maximumFractionDigits: 2, useGrouping: 'always' });
const eu = (n) => e2(n) + ' €';
const pun = (n) => Number(n).toLocaleString('es-ES', { minimumFractionDigits: 2, maximumFractionDigits: Math.abs(n) < 1 ? 4 : 2, useGrouping: 'always' }) + ' €';

export async function pdfPresupuesto({ pre, op, t, lineas, provisional }) {
  const JsPDF = await cargarJsPDF();
  const doc = new JsPDF({ unit: 'mm', format: 'a4' });
  const X0 = 15, X1 = 195, YMAX = 272;
  const hoy = new Date();
  const ref = op ? op.codigo : String(pre.id).slice(0, 8).toUpperCase();
  const color = (c, tipo = 'text') => (tipo === 'fill' ? doc.setFillColor(...c) : tipo === 'draw' ? doc.setDrawColor(...c) : doc.setTextColor(...c));
  const cabecera = () => {
    color(C.verde); doc.setFont('helvetica', 'bold'); doc.setFontSize(20); doc.text('Marès', X0, 20);
    const w = doc.getTextWidth('Marès '); doc.setFont('helvetica', 'normal'); doc.text('Fachadas', X0 + w, 20);
    color(C.mares, 'fill'); doc.rect(X0, 23, 40, 0.9, 'F');
    color(C.tinta); doc.setFont('helvetica', 'bold'); doc.setFontSize(12); doc.text('PRESUPUESTO', X1, 16, { align: 'right' });
    doc.setFont('helvetica', 'normal'); doc.setFontSize(9);
    doc.text(`Ref. ${ref} · ${hoy.toLocaleDateString('es-ES')}`, X1, 21, { align: 'right' });
    doc.text(`Validez: ${pre.validez_dias || 15} días`, X1, 25.5, { align: 'right' });
    let y = 30;
    if (provisional) {
      color(C.mares, 'fill'); doc.rect(X0, y, X1 - X0, 8, 'F');
      color([255, 255, 255]); doc.setFont('helvetica', 'bold'); doc.setFontSize(11);
      doc.text('PRECIOS PROVISIONALES', X0 + (X1 - X0) / 2, y + 5.4, { align: 'center', charSpace: 0.6 });
      y += 11;
      color(C.mares); doc.setFont('helvetica', 'normal'); doc.setFontSize(7.5);
      doc.text('Importes orientativos pendientes de aprobación de precios, coeficientes e IVA. No es una oferta vinculante.', X0, y);
      y += 4;
    }
    return y + 2;
  };
  const pie = () => {
    const n = doc.getNumberOfPages();
    for (let i = 1; i <= n; i++) {
      doc.setPage(i);
      color(C.verde, 'draw'); doc.setLineWidth(0.3); doc.line(X0, 280, X1, 280);
      color(C.gris); doc.setFont('helvetica', 'normal'); doc.setFontSize(7);
      doc.text(EMPRESA, X0, 284); doc.text(CONTACTO, X0, 288);
      doc.text(`Página ${i} de ${n}${provisional ? ' · PRECIOS PROVISIONALES' : ''}`, X1, 288, { align: 'right' });
    }
  };
  let y = cabecera();
  // Datos de la obra
  color(C.cal, 'fill'); doc.rect(X0, y, X1 - X0, 20, 'F');
  color(C.tinta); doc.setFontSize(9);
  const datos = [['Obra', (op && op.titulo) || pre.titulo || ''], ['Dirección', op ? [op.direccion, op.municipio].filter(Boolean).join(', ') : ''],
    ['Atención', op ? [op.contacto && op.contacto.nombre, op.empresa && op.empresa.nombre].filter(Boolean).join(' · ') : '']];
  datos.forEach(([k, v], i) => {
    doc.setFont('helvetica', 'bold'); doc.text(k, X0 + 3, y + 6 + i * 5.5);
    doc.setFont('helvetica', 'normal'); doc.text(doc.splitTextToSize(v || '—', X1 - X0 - 30)[0], X0 + 25, y + 6 + i * 5.5);
  });
  y += 26;
  // Tabla
  const COL = { cod: X0, desc: X0 + 19, ud: 121, med: 153, pre: 173, imp: X1 };
  const cabTabla = () => {
    color(C.verde, 'fill'); doc.rect(X0, y - 4.2, X1 - X0, 6, 'F');
    color([255, 255, 255]); doc.setFont('helvetica', 'bold'); doc.setFontSize(8);
    doc.text('Código', COL.cod + 1.5, y); doc.text('Descripción', COL.desc, y); doc.text('Ud', COL.ud, y);
    doc.text('Medición', COL.med, y, { align: 'right' }); doc.text('Precio', COL.pre, y, { align: 'right' }); doc.text('Importe', COL.imp - 1.5, y, { align: 'right' });
    y += 6;
  };
  let enTabla = true;   // la cabecera de la tabla solo se repite si siguen las líneas
  const salto = (alto) => { if (y + alto > YMAX) { doc.addPage(); y = cabecera(); if (enTabla) cabTabla(); } };
  cabTabla();
  const caps = [...new Set(lineas.map((l) => l.capitulo))].sort((a, b) => String(a).localeCompare(String(b)));
  const capImp = Object.fromEntries((t.capitulos || []).map((c) => [c.capitulo, c.importe]));
  const aValorar = [];
  for (const cap of caps) {
    salto(14);
    color(C.verdeO); doc.setFont('helvetica', 'bold'); doc.setFontSize(9.5); doc.text(cap, X0, y);
    color(C.mares, 'draw'); doc.setLineWidth(0.3); doc.line(X0, y + 1.3, X1, y + 1.3);
    y += 5.5;
    for (const l of lineas.filter((x) => x.capitulo === cap)) {
      doc.setFont('helvetica', 'normal'); doc.setFontSize(8.5);
      const txt = doc.splitTextToSize(l.descripcion || '', COL.ud - COL.desc - 3);
      const alto = Math.max(1, txt.length) * 3.8 + 1.6;
      salto(alto);
      color(C.tinta);
      doc.text(l.codigo || '', COL.cod + 1.5, y); doc.text(txt, COL.desc, y); doc.text(l.unidad || '', COL.ud, y);
      doc.text(e2(l.medicion), COL.med, y, { align: 'right' });
      if (sinPrecio(l)) {
        aValorar.push(l);
        color(C.mares); doc.setFont('helvetica', 'bold'); doc.text('—', COL.pre, y, { align: 'right' }); doc.text('A valorar', COL.imp - 1.5, y, { align: 'right' });
      } else {
        doc.text(pun(pu(l)), COL.pre, y, { align: 'right' }); doc.text(eu(importe(l)), COL.imp - 1.5, y, { align: 'right' });
      }
      y += alto;
    }
    salto(7);
    color(C.tinta); doc.setFont('helvetica', 'bold'); doc.setFontSize(8.5);
    doc.text(`Total ${cap}`, COL.pre, y, { align: 'right' }); doc.text(eu(capImp[cap] || 0), COL.imp - 1.5, y, { align: 'right' });
    y += 7;
  }
  // Resumen
  enTabla = false;
  const filas = [...(t.capitulos || []).map((c) => [c.capitulo, eu(c.importe)]), ['Suma de capítulos', eu(t.suma)],
    [`Seguridad y salud (${e2(t.ss_pct).replace(',00', '')} %)`, eu(t.ss)],
    ['Total sin IVA', eu(t.base)], [`IVA ${e2(t.iva_pct).replace(',00', '')} %`, eu(t.iva)]];
  salto(filas.length * 5.2 + 22);
  y += 2;
  color(C.verdeO); doc.setFont('helvetica', 'bold'); doc.setFontSize(10); doc.text('Resumen', X0, y);
  color(C.mares, 'draw'); doc.line(X0, y + 1.3, X1, y + 1.3); y += 6.5;
  doc.setFontSize(9);
  for (const [k, v] of filas) {
    const fuerte = k === 'Total sin IVA' || k === 'Suma de capítulos';
    color(C.tinta); doc.setFont('helvetica', fuerte ? 'bold' : 'normal'); doc.text(k, 110, y); doc.text(v, X1 - 1.5, y, { align: 'right' }); y += 5.2;
  }
  color(C.verde, 'fill'); doc.rect(105, y - 3.6, X1 - 105, 8, 'F');
  color([255, 255, 255]); doc.setFont('helvetica', 'bold'); doc.setFontSize(11);
  doc.text('TOTAL', 110, y + 1.6); doc.text(eu(t.total), X1 - 1.5, y + 1.6, { align: 'right' });
  y += 12;
  // Notas
  const notas = [
    aValorar.length ? `Partidas «A valorar» (${aValorar.length}): ${aValorar.map((l) => l.codigo || l.descripcion.slice(0, 40)).join(', ')}. No están incluidas en el importe.` : '',
    `Validez de la oferta: ${pre.validez_dias || 15} días desde la fecha. Mediciones según visita; se liquidará por medición real.`,
  ].filter(Boolean);
  doc.setFont('helvetica', 'normal'); doc.setFontSize(8); color(C.tinta);
  for (const n of notas) { const tx = doc.splitTextToSize(n, X1 - X0); salto(tx.length * 3.6 + 2); doc.text(tx, X0, y); y += tx.length * 3.6 + 2; }
  pie();
  const nombre = `${ref} Presupuesto fachada${provisional ? ' PROVISIONAL' : ''}.pdf`;
  doc.save(nombre);
  return { doc, nombre };
}

// ---------- Precios y ajustes (interruptor por marca y catálogo) ----------
export function PreciosAjustes() {
  const [par, setPar] = useState(null);
  const [f, setF] = useState(null);
  const [cat, setCat] = useState(null);
  const [soloSin, setSoloSin] = useState(false);
  const [error, setError] = useState('');
  const [aviso, setAviso] = useState('');
  const [busy, setBusy] = useState(false);
  const cargar = async () => {
    try {
      const [p] = await leer(supabase.from('presupuesto_parametros').select('*').eq('marca', marcaActiva()));
      setPar(p || false); setF(p ? { ...p, minimo_obra: p.minimo_obra ?? '', minimo_urgencia: p.minimo_urgencia ?? '' } : null);
      setCat(await leer(supabase.from('presupuesto_catalogo').select('id,codigo,capitulo,descripcion,unidad,precio,tipo_precio,fuente,activo,orden').eq('marca', marcaActiva()).order('orden')));
    } catch (e) { setError(msg(e)); }
  };
  useEffect(() => { cargar(); }, []);
  if (par === null || cat === null) return error ? <div class="aviso aviso-error" role="alert">{error}</div> : <Esqueleto n={10} />;
  const p = (k) => (e) => setF({ ...f, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value });
  const CAMPOS_PAR = ['precios_provisionales', 'ss_pct', 'iva_pct', 'minimo_obra', 'minimo_urgencia', 'k_pem', 'k_coste', 'validez_dias'];
  const cambios = par ? Object.fromEntries(CAMPOS_PAR.filter((k) => String(f[k] ?? '') !== String(par[k] ?? ''))
    .map((k) => [k, k === 'precios_provisionales' ? f[k] : f[k] === '' ? null : Number(f[k])])) : {};
  const guardar = async () => {
    setBusy(true); setError(''); setAviso('');
    try {
      const r = await leer(supabase.from('presupuesto_parametros').update(cambios).eq('marca', marcaActiva()).select('marca'));
      if (!r.length) throw new Error('No se guardó: solo la administración de la marca puede cambiar estos ajustes.');
      setAviso('Ajustes guardados.'); await cargar();
    } catch (e) { setError(msg(e)); }
    setBusy(false);
  };
  const conPrecio = cat.filter((c) => c.precio != null).length;
  const filas = soloSin ? cat.filter((c) => c.precio == null) : cat;
  return (
    <>
      <header class="cab"><div><h1>Precios y ajustes</h1><span class="sub">Parámetros del presupuesto de fachada y catálogo de partidas de Marès. Los cambia solo la administración de la marca.</span></div></header>
      {error && <div class="aviso aviso-error" role="alert">{error}</div>}
      {aviso && <div class="aviso aviso-ok" role="status">{aviso}</div>}
      {!par ? <div class="aviso aviso-error">Esta marca no tiene parámetros de presupuesto.</div> : <section class="detalle presu-ajustes">
        {f.precios_provisionales && <div class="banda-provisional" role="note">PRECIOS PROVISIONALES</div>}
        <label class="check interruptor"><input type="checkbox" checked={!!f.precios_provisionales} onChange={p('precios_provisionales')} />
          <span><b>Precios provisionales</b> · banda en pantalla y en el PDF; el PDF definitivo queda bloqueado. Apagar solo cuando estén fijados precios, coeficientes e IVA.</span></label>
        <div class="presu-par">
          <label class="campo"><span class="etq">Seguridad y salud (%)</span><input type="number" step="0.01" min="0" value={f.ss_pct} onInput={p('ss_pct')} /></label>
          <label class="campo"><span class="etq">IVA por defecto</span><select value={String(Number(f.iva_pct))} onChange={p('iva_pct')}><option value="10">10 %</option><option value="21">21 %</option></select></label>
          <label class="campo"><span class="etq">Aviso de mínimo de obra (€ sin IVA, vacío = sin aviso)</span><input type="number" step="0.01" min="0" value={f.minimo_obra} onInput={p('minimo_obra')} /></label>
          <label class="campo"><span class="etq">Aviso de mínimo en urgencias (€ sin IVA)</span><input type="number" step="0.01" min="0" value={f.minimo_urgencia} onInput={p('minimo_urgencia')} /></label>
          <label class="campo"><span class="etq">K precio PEM → venta</span><input type="number" step="0.0001" min="0.01" value={f.k_pem} onInput={p('k_pem')} /></label>
          <label class="campo"><span class="etq">K precio coste → venta</span><input type="number" step="0.0001" min="0.01" value={f.k_coste} onInput={p('k_coste')} /></label>
          <label class="campo"><span class="etq">Validez (días)</span><input type="number" step="1" min="1" value={f.validez_dias} onInput={p('validez_dias')} /></label>
        </div>
        {par.notas && <p class="sub">{par.notas}</p>}
        <div class="acciones"><button class="btn btn-pri" disabled={busy || !Object.keys(cambios).length} onClick={guardar}>Guardar ajustes{Object.keys(cambios).length ? ` · ${Object.keys(cambios).length}` : ''}</button>
          <span class="sub">Última modificación: {fecha(par.updated_at)}</span></div>
      </section>}
      <div class="presu-cat-cab">
        <h2>Catálogo · {cat.length} partidas · {conPrecio} con precio · {cat.length - conPrecio} sin precio</h2>
        <label class="check"><input type="checkbox" checked={soloSin} onChange={(e) => setSoloSin(e.target.checked)} /> Solo sin precio</label>
      </div>
      <div class="tabla-caja tabla-scroll"><table class="tabla presu-cat"><thead><tr><th class="c-cod">Código</th><th>Partida</th><th>Ud</th><th class="num">Precio</th><th>Tipo</th><th>Fuente</th></tr></thead>
        <tbody>{filas.map((c) => <tr class={c.activo ? '' : 'inactiva'}>
          <td class="c-cod">{c.codigo}</td><td><span class="sub">{c.capitulo}</span><br />{c.descripcion}{c.activo ? '' : ' (se calcula en el resumen)'}</td><td>{c.unidad}</td>
          <td class="num">{c.precio == null ? <Estado tono="av">sin precio</Estado> : num(c.precio, 4)}</td><td>{c.tipo_precio ? TIPOS[c.tipo_precio] || c.tipo_precio : ''}</td><td class="sub">{c.fuente || ''}</td></tr>)}</tbody></table></div>
    </>
  );
}
