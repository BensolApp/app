// Panel (#/inicio, R2 · BEN-SIS-MEM-015 §3): saludo, KPIs de empresa, obras en marcha y la
// bandeja resumida (la completa, en #/bandeja). Solo BENSOL. Sin cambios de base de datos:
// v_inicio_caja, v_prevision_tesoreria, v_emitida_cobro (+ facturas_emitidas, R6), v_obra_margen y v_inicio_bandeja.
// v_obra_margen tarda (~330 ms la primera vez): se pide después del primer pintado.
import { useEffect, useMemo, useState } from 'preact/hooks';
import { supabase, leer, MARCA } from './datos.js';
import { eur, fecha, pct } from './util.js';
import { Esqueleto, useTeclas, Kpi, Estado } from './comun.jsx';
import { TablaPro } from './tablapro.jsx';
import { EstadoObra, leerDescartadas, conDescartadas } from './obra.jsx';
import { cargarCobros, resumenCobros } from './facturacion.jsx';

// Las rutas de v_inicio_bandeja, llevadas a las pantallas del panel
const RUTAS = { '#/': '#/inicio', '#/tesoreria': '#/tesoreria/movimientos', '#/tesoreria/conciliar': '#/tesoreria/conciliacion', '#/tesoreria/bancos': '#/tesoreria/movimientos', '#/facturas': '#/compras/facturas', '#/control': '#/personal/fichajes', '#/personal': '#/personal/documentos/pendientes', '#/personal/contrafirma': '#/personal', '#/personal/epi': '#/personal/epis', '#/contabilidad': '#/facturacion/impuestos' };
export const rutaBandeja = (r) => RUTAS[r] || r || '#/inicio';

export const cargarBandeja = () => leer(supabase.from('v_inicio_bandeja').select('*'));
// Lo que espera a otra persona se enseña aparte y no cuenta como pendiente de la empresa
export const espera = (b) => b.de_quien === 'otros';
const sumar = (l) => l.filter((b) => !espera(b)).reduce((a, b) => a + n(b.n), 0);

// Tipos de v_inicio_bandeja, en palabras (chips de la bandeja)
export const TIPOS = { fichajes: 'Fichajes', movimientos: 'Banco', facturas: 'Facturas', conciliacion: 'Conciliar', acuses: 'Esperando firma', contrafirma: 'Tu firma', caducidades: 'EPIs', banco: 'Consentimiento del banco', certificaciones: 'Certificaciones', marca: 'Control de marca' };
export const tipoTxt = (t) => TIPOS[t] || 'Otros';
// Urgencia por antigüedad: más de 30 días, rojo; más de 7 o con fecha que vence, ámbar; el resto, informativo.
export const urgencia = (desde) => {
  if (!desde) return ['in', 'sin fecha'];
  const d = Math.floor((Date.now() - new Date(String(desde).slice(0, 10) + 'T00:00:00')) / 864e5);
  return d < 0 ? ['av', `vence ${fecha(desde)}`] : [d > 30 ? 'ko' : d > 7 ? 'av' : 'in', `desde ${fecha(desde)}`];
};
const saludo = () => { const h = new Date().getHours(); return h < 14 ? 'Buenos días' : h < 21 ? 'Buenas tardes' : 'Buenas noches'; };
const n = (x) => Number(x) || 0;

export function Inicio({ nombre }) {
  const [t, setT] = useState(null);
  const [obras, setObras] = useState(null);
  const [aviso, setAviso] = useState('');
  const [sel, setSel] = useState(null);

  useEffect(() => {
    let vivo = true;
    Promise.all([
      leer(supabase.from('v_inicio_caja').select('*').eq('marca', MARCA)),
      leer(supabase.from('v_prevision_tesoreria').select('dias,saldo_firme,saldo_previsto').eq('marca', MARCA).eq('dias', 30)),
      cargarCobros(),   // R6: mismas cifras que Facturación (rectificativas restan; garantía aparte)
      cargarBandeja(),
      leer(supabase.from('v_inicio_vencidos').select('sentido,n,importe').eq('marca', MARCA).eq('sentido', 'pago')),
      leer(supabase.from('ajustes').select('valor').eq('clave', 'inicio_cobros_cargados').maybeSingle()),
    ]).then(([caja, prev, cobros, bandeja, pagos, aj]) => vivo && setT({ caja, prev: prev[0], cobros, bandeja, pago: pagos[0], cobrosCargados: aj && aj.valor === 'si' }))
      .catch((e) => vivo && setAviso('No se pudo cargar el panel: ' + e.message));
    // Obras: después del primer pintado (la vista es la más lenta)
    const id = setTimeout(() => requestAnimationFrame(() => {
      leer(supabase.from('v_obra_margen').select('obra_id,numero,codigo,nombre,estado,venta_presupuestada,certificado,pendiente_certificar,ingreso_devengado,gastado,margen_devengado,margen_devengado_pct,dias_sin_coste,partidas_sin_importe')
        .eq('marca', MARCA).in('estado', ['planificada', 'en_curso']).order('numero', { ascending: false }))
        .then(async (o) => { const ds = await leerDescartadas().catch((e) => { if (vivo) setAviso('Partidas descartadas: ' + e.message); return []; }); if (vivo) setObras(conDescartadas(o, ds)); }).catch((e) => vivo && (setObras([]), setAviso('Obras: ' + e.message)));
    }), 0);
    return () => { vivo = false; clearTimeout(id); };
  }, []);
  useTeclas({ enter: () => sel && (location.hash = `#/obra/${sel}`) }, [sel]);

  const filas = useMemo(() => (obras || []).map((o) => ({ ...o, id: o.obra_id, venta: o.venta_presupuestada })), [obras]);
  const enCurso = filas.filter((o) => o.estado === 'en_curso');
  const caja = t ? t.caja.filter((c) => c.tipo === 'empresa').reduce((a, c) => a + n(c.saldo), 0) : 0;
  const pagoVenc = t && t.pago && n(t.pago.n) ? t.pago : null;
  const rc = t ? resumenCobros(t.cobros) : { pendiente: 0, n: 0, vencido: 0, nVenc: 0 };
  const cobro = rc.pendiente, vencido = rc.vencido;
  const porCert = enCurso.reduce((a, o) => a + n(o.pendiente_certificar), 0);
  const ingreso = enCurso.reduce((a, o) => a + n(o.ingreso_devengado), 0);
  const margen = ingreso ? enCurso.reduce((a, o) => a + n(o.margen_devengado), 0) / ingreso * 100 : null;
  const perdidas = enCurso.filter((o) => n(o.margen_devengado) < 0).length;
  const bandeja = t ? t.bandeja.filter((b) => n(b.n) > 0) : [];
  const pend = sumar(bandeja);
  const borradores = n((bandeja.find((b) => b.tipo === 'certificaciones') || {}).n);

  return (
    <div class="inicio">
      <header class="cab">
        <div><h1>{saludo()}{nombre ? `, ${nombre}` : ''}</h1>
          <span class="sub">BENSOL · {new Date().toLocaleDateString('es-ES', { weekday: 'long', day: 'numeric', month: 'long' })}{obras ? ` · ${filas.length} ${filas.length === 1 ? 'obra' : 'obras'} en marcha` : ''}</span></div>
        <div class="cab-acc">
          <a class="btn btn-sec btn-peq" href="#/tesoreria/prevision">Previsión de tesorería</a>
          <a class="btn btn-pri btn-peq" href="#/bandeja">Abrir la bandeja{pend ? ` · ${pend}` : ''}</a>
        </div>
      </header>
      {aviso && <div class="aviso aviso-error">{aviso}</div>}
      {!t ? <Esqueleto n={3} /> : (
        <div class="tarjetas">
          <Kpi href="#/tesoreria/movimientos" e="Caja hoy" v={eur(caja)}
            nota={`${t.caja.length} ${t.caja.length === 1 ? 'cuenta' : 'cuentas'}${t.caja[0] && t.caja[0].saldo_fecha ? ` · saldo a ${fecha(t.caja.map((c) => c.saldo_fecha).filter(Boolean).sort()[0])}` : ''}`} />
          <Kpi href="#/tesoreria/prevision" e="Previsión a 30 días · firme" aviso={!!(t.prev && n(t.prev.saldo_firme) < 0) || !!pagoVenc} falta={!!(t.prev && n(t.prev.saldo_firme) < 0)}
            v={t.prev ? eur(t.prev.saldo_firme) : <span class="sub">—</span>}
            nota={(t.prev ? `con estimados ${eur(t.prev.saldo_previsto)}` : 'Sin previsión') + (pagoVenc ? ` · ${eur(pagoVenc.importe)} en pagos vencidos` : '')} />
          <Kpi href={vencido > 0 ? '#/facturacion/vencidos' : '#/facturacion/emitidas'} e="Pendiente de cobro" aviso={vencido > 0}
            v={t.cobrosCargados ? eur(cobro) : <span class="sub">—</span>}
            nota={!t.cobrosCargados ? 'Pendiente de cargar cobros' : (vencido > 0 ? `${eur(vencido)} vencido · ${rc.nVenc} ${rc.nVenc === 1 ? 'factura' : 'facturas'}` : `${rc.n} ${rc.n === 1 ? 'factura' : 'facturas'} · nada vencido`) + (rc.devolver > 0.005 ? ` · ${eur(rc.devolver)} a devolver` : '')} />
          <Kpi href="#/certificaciones" e="Pendiente de certificar" v={obras ? eur(porCert) : <span class="sub">…</span>}
            nota={`${enCurso.length} ${enCurso.length === 1 ? 'obra' : 'obras'} en curso${borradores ? ` · ${borradores} en borrador` : ''}`} />
          <Kpi href="#/obra" e="Margen medio en curso" falta={margen != null && margen < 0} v={!obras ? <span class="sub">…</span> : margen == null ? <span class="sub">—</span> : pct(margen)}
            nota={!obras ? '' : perdidas ? `${perdidas} ${perdidas === 1 ? 'obra' : 'obras'} con pérdidas` : 'ninguna obra con pérdidas'} />
        </div>
      )}
      <div class="inicio-cuerpo">
        <section class="inicio-obras">
          <h2>Obras en marcha <a class="mas" href="#/obra">Ver todas ›</a></h2>
          <TablaPro id="inicio-obras" filas={obras ? filas : null} sel={sel} onSel={setSel} vacio="No hay obras planificadas ni en curso."
            pie={<>{filas.length} obras · venta {eur(filas.reduce((a, o) => a + n(o.venta), 0))} · gastado {eur(filas.reduce((a, o) => a + n(o.gastado), 0))} · <kbd>Intro</kbd> abrir la ficha</>}
            cols={[
              { id: 'obra', t: 'Obra', f: (o) => <a class="trunc enlace-obra" href={`#/obra/${o.obra_id}`} title={`${o.codigo} · ${o.nombre}`}>{o.codigo} · {o.nombre}</a>, v: (o) => o.codigo },
              { id: 'estado', t: 'Estado', f: (o) => <EstadoObra e={o.estado} />, v: (o) => o.estado, cls: 'c-estado' },
              { id: 'venta', t: 'Venta', f: (o) => eur(o.venta), v: (o) => n(o.venta), cls: 'num c-imp', suma: true },
              { id: 'certificado', t: 'Certificado', f: (o) => eur(o.certificado), v: (o) => n(o.certificado), cls: 'num c-imp', suma: true },
              { id: 'ingreso', t: 'Ingreso devengado', f: (o) => eur(o.ingreso_devengado), v: (o) => n(o.ingreso_devengado), cls: 'num c-imp', suma: true, oculta: true },
              { id: 'gastado', t: 'Gastado', f: (o) => eur(o.gastado), v: (o) => n(o.gastado), cls: 'num c-imp', suma: true, oculta: true },
              { id: 'margen', t: 'Margen devengado', f: (o) => <span class={n(o.margen_devengado) < 0 ? 'falta' : ''}>{pct(o.margen_devengado_pct)}</span>, v: (o) => n(o.margen_devengado_pct), cls: 'num c-numero' },
              { id: 'avisos', t: 'Avisos', f: (o) => <span class="avisos">{n(o.dias_sin_coste) > 0 && <span class="chip chip-aviso" title={`${o.dias_sin_coste} días con horas sin coste por hora`}>sin coste/h · {o.dias_sin_coste} d</span>}{n(o.partidas_sin_importe) > 0 && <span class="chip chip-aviso" title={`${o.partidas_sin_importe} partidas sin importe`}>{o.partidas_sin_importe} sin importe</span>}</span>, v: (o) => (n(o.dias_sin_coste) > 0 ? 'sin coste/h ' : '') + (n(o.partidas_sin_importe) > 0 ? 'partidas sin importe' : ''), cls: 'c-avisos' },
            ]} />
        </section>
        <aside class="bandeja">
          <h2>Bandeja <a class="mas" href="#/bandeja">Abrir ›</a></h2>
          {!t ? <Esqueleto n={4} /> : !bandeja.length ? <div class="vacio">Nada pendiente.</div> : (
            <ul>{bandeja.map((b) => { const [tono, txt] = urgencia(b.desde); return (
              <li><a href={rutaBandeja(b.ruta)}><span>{b.titulo}{espera(b) && <span class="sub"> · espera a otros</span>}</span><b class={espera(b) ? 'sub' : 'contador'}>{b.n}</b></a><Estado tono={tono}>{txt}</Estado></li>
            ); })}</ul>
          )}
        </aside>
      </div>
    </div>
  );
}

// Campana de la barra superior: lo que le toca a la empresa (fichajes incluidos) y enlace a la bandeja completa (R2).
// Se actualiza al cambiar de pantalla, al volver a la app y tras decidir algo ('bandeja-cambia').
export function Campana({ ruta }) {
  const [b, setB] = useState(null);
  useEffect(() => {
    let vivo = true;
    const mirar = () => cargarBandeja().then((x) => vivo && setB(x)).catch(() => {});
    mirar();
    const id = setInterval(mirar, 120000), alVolver = () => document.visibilityState === 'visible' && mirar();
    addEventListener('bandeja-cambia', mirar); document.addEventListener('visibilitychange', alVolver);
    return () => { vivo = false; clearInterval(id); removeEventListener('bandeja-cambia', mirar); document.removeEventListener('visibilitychange', alVolver); };
  }, [ruta.mod, ruta.vista]);
  const total = sumar(b || []);
  return (
    <a class="ico-btn campana" href="#/bandeja" aria-current={ruta.mod === 'bandeja' ? 'page' : undefined} aria-label={`Bandeja: ${total} pendientes`} title="Bandeja: todo lo pendiente (también los fichajes fuera de sitio)">
      <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M12 22a2.5 2.5 0 0 0 2.45-2h-4.9A2.5 2.5 0 0 0 12 22Zm7-6V11a7 7 0 0 0-5-6.71V3a2 2 0 1 0-4 0v1.29A7 7 0 0 0 5 11v5l-2 2v1h18v-1Z" /></svg>
      {total > 0 && <b class="n" aria-hidden="true">{total}</b>}
    </a>
  );
}
