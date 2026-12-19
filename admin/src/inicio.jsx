// Inicio (X3, BEN-SIS-MEM-007): tarjetas (caja, sin clasificar, cobros y pagos vencidos),
// obras en marcha con su margen devengado y la bandeja de tareas. Solo BENSOL.
// v_inicio_obras tarda (~330 ms la primera vez): se pide después del primer pintado.
import { useEffect, useMemo, useState } from 'preact/hooks';
import { supabase, leer, MARCA } from './datos.js';
import { eur, fecha, pct } from './util.js';
import { Esqueleto, useTeclas } from './comun.jsx';
import { TablaPro } from './tablapro.jsx';

// Las rutas de v_inicio_bandeja, llevadas a las pantallas del panel
const RUTAS = { '#/tesoreria': '#/tesoreria/movimientos', '#/tesoreria/conciliar': '#/tesoreria/conciliacion', '#/tesoreria/bancos': '#/tesoreria/movimientos', '#/personal/epi': '#/personal' };
export const rutaBandeja = (r) => RUTAS[r] || r || '#/inicio';

export const cargarBandeja = () => leer(supabase.from('v_inicio_bandeja').select('tipo,titulo,n,desde,ruta'));

export function Inicio() {
  const [t, setT] = useState(null);
  const [obras, setObras] = useState(null);
  const [aviso, setAviso] = useState('');
  const [sel, setSel] = useState(null);

  useEffect(() => {
    let vivo = true;
    Promise.all([
      leer(supabase.from('v_inicio_caja').select('*').eq('marca', MARCA)),
      leer(supabase.from('v_inicio_vencidos').select('*').eq('marca', MARCA)),
      cargarBandeja(),
      leer(supabase.from('ajustes').select('valor').eq('clave', 'inicio_cobros_cargados').maybeSingle()),
    ]).then(([caja, venc, bandeja, aj]) => vivo && setT({ caja, venc, bandeja, cobrosCargados: aj && aj.valor === 'si' }))
      .catch((e) => vivo && setAviso('No se pudo cargar el inicio: ' + e.message));
    // Obras: después del primer pintado (la vista es la más lenta)
    const id = setTimeout(() => requestAnimationFrame(() => {
      leer(supabase.from('v_inicio_obras').select('*').order('numero', { ascending: false }))
        .then((o) => vivo && setObras(o)).catch((e) => vivo && (setObras([]), setAviso('Obras: ' + e.message)));
    }), 0);
    return () => { vivo = false; clearTimeout(id); };
  }, []);
  useTeclas({ enter: () => sel && (location.hash = `#/obra/${sel}`) }, [sel]);

  const filas = useMemo(() => (obras || []).map((o) => ({ ...o, id: o.obra_id })), [obras]);
  const v = (s) => (t ? t.venc.find((x) => x.sentido === s) : null);
  const caja = t ? t.caja.reduce((a, c) => a + (Number(c.saldo) || 0), 0) : 0;
  const pend = t ? t.caja.reduce((a, c) => a + (Number(c.pendientes_n) || 0), 0) : 0;
  const pendImp = t ? t.caja.reduce((a, c) => a + (Number(c.pendientes_importe) || 0), 0) : 0;
  const cobro = v('cobro'), pago = v('pago');
  const bandeja = t ? t.bandeja.filter((b) => Number(b.n) > 0) : [];

  return (
    <div class="inicio">
      <header class="cab"><h1>Inicio</h1><span class="sub">BENSOL · {new Date().toLocaleDateString('es-ES', { weekday: 'long', day: 'numeric', month: 'long' })}</span></header>
      {aviso && <div class="aviso aviso-error">{aviso}</div>}
      {!t ? <Esqueleto n={3} /> : (
        <div class="tarjetas">
          <a class="tarjeta" href="#/tesoreria/movimientos"><span class="etq">Caja hoy</span><b class="tarjeta-n">{eur(caja)}</b>
            <span class="sub">{t.caja.length} {t.caja.length === 1 ? 'cuenta' : 'cuentas'}{t.caja[0] && t.caja[0].saldo_fecha ? ` · saldo a ${fecha(t.caja.map((c) => c.saldo_fecha).filter(Boolean).sort()[0])}` : ''}</span></a>
          <a class="tarjeta" href="#/tesoreria/movimientos"><span class="etq">Movimientos sin clasificar</span><b class="tarjeta-n">{pend}</b><span class="sub">{eur(pendImp)}</span></a>
          <a class={'tarjeta' + (cobro && cobro.n ? ' t-aviso' : '')} href="#/contabilidad/prevision"><span class="etq">Cobros vencidos</span>
            {t.cobrosCargados ? <><b class="tarjeta-n">{cobro ? eur(cobro.importe) : eur(0)}</b><span class="sub">{cobro ? `${cobro.n} · el más antiguo ${fecha(cobro.mas_antiguo)}` : 'Ninguno'}</span></>
              : <><b class="tarjeta-n sub">—</b><span class="sub">Pendiente de cargar cobros</span></>}</a>
          <a class={'tarjeta' + (pago && pago.n ? ' t-aviso' : '')} href="#/facturas"><span class="etq">Pagos vencidos</span><b class="tarjeta-n">{pago ? eur(pago.importe) : eur(0)}</b>
            <span class="sub">{pago ? `${pago.n} · el más antiguo ${fecha(pago.mas_antiguo)}` : 'Ninguno'}</span></a>
        </div>
      )}
      <div class="inicio-cuerpo">
        <section class="inicio-obras">
          <h2>Obras en marcha</h2>
          <TablaPro id="inicio-obras" filas={obras ? filas : null} sel={sel} onSel={setSel} vacio="No hay obras planificadas ni en curso."
            pie={<>{filas.length} obras · venta {eur(filas.reduce((a, o) => a + (Number(o.venta) || 0), 0))} · gastado {eur(filas.reduce((a, o) => a + (Number(o.gastado) || 0), 0))} · <kbd>Intro</kbd> abrir la ficha</>}
            cols={[
              { id: 'obra', t: 'Obra', f: (o) => <a class="trunc enlace-obra" href={`#/obra/${o.obra_id}`}>{o.codigo} · {o.nombre}</a>, v: (o) => o.codigo, cls: 'c-ancha' },
              { id: 'venta', t: 'Venta', f: (o) => eur(o.venta), v: (o) => Number(o.venta), cls: 'num c-imp', suma: true },
              { id: 'ingreso', t: 'Ingreso devengado', f: (o) => eur(o.ingreso_devengado), v: (o) => Number(o.ingreso_devengado), cls: 'num c-imp', suma: true },
              { id: 'gastado', t: 'Gastado', f: (o) => eur(o.gastado), v: (o) => Number(o.gastado), cls: 'num c-imp', suma: true },
              { id: 'margen', t: 'Margen devengado', f: (o) => <span class={Number(o.margen_devengado) < 0 ? 'falta' : ''}>{pct(o.margen_devengado_pct)}</span>, v: (o) => Number(o.margen_devengado_pct), cls: 'num c-numero' },
              { id: 'avisos', t: 'Avisos', f: (o) => <>{Number(o.dias_sin_coste) > 0 && <span class="chip chip-aviso">sin coste/h ({o.dias_sin_coste} d)</span>}{Number(o.partidas_sin_importe) > 0 && <span class="chip chip-aviso">{o.partidas_sin_importe} partidas sin importe</span>}</>, v: (o) => (Number(o.dias_sin_coste) > 0 ? 'sin coste/h ' : '') + (Number(o.partidas_sin_importe) > 0 ? 'partidas sin importe' : ''), cls: 'c-ancha' },
            ]} />
        </section>
        <aside class="bandeja">
          <h2>Bandeja</h2>
          {!t ? <Esqueleto n={4} /> : !bandeja.length ? <div class="vacio">Nada pendiente.</div> : (
            <ul>{bandeja.map((b) => (
              <li><a href={rutaBandeja(b.ruta)}><span>{b.titulo}</span><b class="contador">{b.n}</b></a>{b.desde && <span class="sub">desde {fecha(b.desde)}</span>}</li>
            ))}</ul>
          )}
        </aside>
      </div>
    </div>
  );
}

// Campana de la barra superior: Σ bandeja (fichajes incluidos: sustituye a la franja roja, R0) y la misma lista en un desplegable.
export function Campana({ ruta }) {
  const [b, setB] = useState(null);
  const [abierta, setAbierta] = useState(false);
  useEffect(() => {
    let vivo = true;
    const mirar = () => cargarBandeja().then((x) => vivo && setB(x.filter((i) => Number(i.n) > 0))).catch(() => {});
    mirar();
    const id = setInterval(mirar, 120000);
    return () => { vivo = false; clearInterval(id); };
  }, [ruta.mod]);
  useEffect(() => { setAbierta(false); }, [ruta.mod, ruta.vista, ruta.foco]);
  const n = (b || []).reduce((a, i) => a + Number(i.n), 0);
  return (
    <div class="campana">
      <button class="ico-btn" aria-expanded={abierta} aria-label={`Bandeja: ${n} pendientes`} title="Bandeja: tareas pendientes (también los fichajes fuera de sitio)" onClick={() => setAbierta(!abierta)}>
        <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M12 22a2.5 2.5 0 0 0 2.45-2h-4.9A2.5 2.5 0 0 0 12 22Zm7-6V11a7 7 0 0 0-5-6.71V3a2 2 0 1 0-4 0v1.29A7 7 0 0 0 5 11v5l-2 2v1h18v-1Z" /></svg>
        {n > 0 && <b class="n" aria-hidden="true">{n}</b>}
      </button>
      {abierta && (
        <div class="campana-menu" role="dialog" aria-label="Tareas pendientes" onKeyDown={(e) => e.key === 'Escape' && setAbierta(false)}>
          {!(b || []).length ? <div class="sub">Nada pendiente.</div>
            : <ul>{b.map((i) => <li><a href={rutaBandeja(i.ruta)}><span>{i.titulo}</span><b class="contador">{i.n}</b></a></li>)}</ul>}
          <a class="sub" href="#/inicio">Ver el inicio</a>
        </div>
      )}
    </div>
  );
}
