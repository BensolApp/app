// Informes (#/informes, R8 · BEN-SIS-MEM-015 §3): los listados que ya existen (cada uno se exporta a CSV desde su
// pantalla, con la protección contra fórmulas de R6) y los informes programados en solo lectura: qué hay, para
// quién y cuándo. El envío sigue desactivado mientras `ajustes.informes_programados_envio` no sea «activo».
// Ninguna escritura. Se carga aparte (import() desde app.jsx).
import { useEffect, useState } from 'preact/hooks';
import { supabase, MARCA, leer } from './datos.js';
import { fecha, porId } from './util.js';
import { Esqueleto, Estado, Vacio } from './comun.jsx';
import { TablaPro } from './tablapro.jsx';

const PESTANAS = [['listados', 'Listados'], ['programados', 'Informes programados']];
const LISTADOS = [
  ['Obras', 'Margen de obras', 'Venta, coste y margen de cada obra', '#/obra'],
  ['Obras', 'Certificaciones', 'Todas las certificaciones con su importe', '#/certificaciones'],
  ['Planificación', 'Mano de obra prevista y real', 'Horas previstas frente a las fichadas', '#/planificacion/mano-obra'],
  ['Compras', 'Facturas recibidas', 'Por trimestre, estado y pago', '#/compras/facturas'],
  ['Compras', 'Gastos', 'Gastos con sus líneas por obra', '#/compras/gastos'],
  ['Compras', 'Gastos sin obra', 'Líneas pendientes de imputar', '#/compras/sin-obra'],
  ['Compras', 'Proveedores', 'Proveedores con IBAN y BIC', '#/compras/proveedores'],
  ['Tesorería', 'Movimientos bancarios', 'Por cuenta y estado', '#/tesoreria/movimientos'],
  ['Tesorería', 'Previsión de saldo', 'A 30, 60 y 90 días', '#/tesoreria/prevision'],
  ['Facturación', 'Facturas emitidas y su cobro', 'Por trimestre y estado de cobro', '#/facturacion/emitidas'],
  ['Facturación', 'Vencidos por antigüedad', 'Por tramos y por cliente', '#/facturacion/vencidos'],
  ['Facturación', 'Retenciones en garantía', 'Retenido y a devolver', '#/facturacion/retenciones'],
  ['Facturación', 'Libro de emitidas', 'Por trimestre, para la gestoría', '#/facturacion/libro'],
  ['Personal', 'Registro de jornada', 'Por mes y trabajador', '#/personal/registro'],
  ['Personal', 'EPIs entregados', 'En uso y por reponer', '#/personal/epis'],
  ['Sistema', 'Auditoría', 'Quién cambió qué y cuándo', '#/ajustes/auditoria'],
].map(([area, t, d, h], i) => ({ id: String(i), area, t, d, h }));
const INFORMES = { tesoreria_prevista: 'Previsión de tesorería', vencidos: 'Cobros vencidos', margen_obras: 'Margen de obras', bandeja: 'Pendientes de la bandeja' };
const DIAS = ['', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado', 'Domingo'];
const msg = (e) => (e && e.message) || String(e);

export function Informes({ base, vista }) {
  const v = PESTANAS.some(([k]) => k === vista) ? vista : 'listados';
  return (
    <>
      <header class="cab">
        <div><h1>Informes</h1><span class="sub">Listados exportables y envíos programados · solo Administración</span></div>
      </header>
      <nav class="pestanas pestanas-obra" aria-label="Informes">
        {PESTANAS.map(([id, t]) => <a href={`#/informes/${id}`} class={v === id ? 'on' : ''} aria-current={v === id ? 'page' : undefined}>{t}</a>)}
      </nav>
      {v === 'programados' ? <Programados base={base} /> : <Listados />}
    </>
  );
}

function Listados() {
  const [sel, setSel] = useState(null);
  return (
    <>
      <p class="sub">Cada listado se abre en su pantalla con sus filtros; «Exportar CSV» descarga lo que se ve (Excel lo abre directamente y los textos que empiezan por = + - @ no se ejecutan como fórmula).</p>
      <TablaPro id="informes-listados" filas={LISTADOS} sel={sel} onSel={setSel} vacio=""
        pie={`${LISTADOS.length} listados`}
        cols={[
          { id: 'area', t: 'Área', f: (x) => x.area, v: (x) => x.area, cls: 'c-media', agrupar: true },
          { id: 't', t: 'Listado', f: (x) => <a href={x.h}>{x.t}</a>, v: (x) => x.t },
          { id: 'd', t: 'Qué incluye', f: (x) => <div class="trunc">{x.d}</div>, v: (x) => x.d, cls: 'c-ancha' },
          { id: 'abrir', t: '', f: (x) => <a class="btn btn-sec btn-peq" href={x.h}>Abrir</a>, v: () => '', cls: 'c-numero' },
        ]} />
    </>
  );
}

function Programados({ base }) {
  const [d, setD] = useState(null);
  const [aviso, setAviso] = useState('');
  const [sel, setSel] = useState(null);
  useEffect(() => {
    Promise.all([
      leer(supabase.from('informes_programados').select('id,nombre,informe,dia_semana,hora,activo,ultimo_envio').eq('marca', MARCA).order('dia_semana').order('hora')),
      leer(supabase.from('informe_destinatarios').select('informe_id,empleado_id').eq('marca', MARCA)),
      leer(supabase.from('ajustes').select('clave,valor').eq('clave', 'informes_programados_envio')),
    ]).then(([inf, dest, aj]) => setD({ inf, dest, envio: (aj[0] || {}).valor === 'activo' }))
      .catch((e) => { setAviso('No se pudo cargar: ' + msg(e)); setD({ inf: [], dest: [], envio: false }); });
  }, []);
  if (!d) return <Esqueleto n={6} />;
  const para = (x) => d.dest.filter((y) => y.informe_id === x.id).map((y) => (porId(base.empleados, y.empleado_id) || {}).nombre || 'Persona de baja').join(', ');
  const estado = (x) => (!x.activo ? ['gr', 'En pausa'] : !d.envio ? ['av', 'Envío desactivado'] : ['ok', 'Activo']);
  const cuando = (x) => `${DIAS[x.dia_semana] || '—'} · ${String(x.hora || '').slice(0, 5)}`;
  return (
    <>
      {aviso && <div class="aviso aviso-error" role="alert">{aviso}</div>}
      <div class={'aviso ' + (d.envio ? 'aviso-ok' : 'sin-red')} role="status">
        {d.envio ? 'Envío automático activo: cada informe sale por correo el día y la hora indicados.'
          : 'Envío automático desactivado: los informes programados no se mandan todavía. Aquí se ve qué hay, para quién y cuándo.'}
      </div>
      {!d.inf.length ? <Vacio>No hay informes programados.</Vacio> : (
        <TablaPro id="informes-programados" filas={d.inf} sel={sel} onSel={setSel} vacio=""
          pie={`${d.inf.length} ${d.inf.length === 1 ? 'informe programado' : 'informes programados'} · solo consulta`}
          cols={[
            { id: 'nombre', t: 'Nombre', f: (x) => <div class="trunc">{x.nombre}</div>, v: (x) => x.nombre },
            { id: 'informe', t: 'Informe', f: (x) => INFORMES[x.informe] || 'Otro informe', v: (x) => INFORMES[x.informe] || 'Otro informe', cls: 'trunc', agrupar: true },
            { id: 'cuando', t: 'Cuándo', f: cuando, v: cuando, cls: 'trunc' },
            { id: 'para', t: 'Para', f: (x) => <div class="trunc">{para(x) || <span class="falta">Sin destinatarios</span>}</div>, v: para, cls: 'c-ancha' },
            { id: 'ultimo', t: 'Último envío', f: (x) => (x.ultimo_envio ? fecha(x.ultimo_envio) : 'Nunca'), v: (x) => x.ultimo_envio, cls: 'c-fecha' },
            { id: 'estado', t: 'Estado', f: (x) => { const [t, s] = estado(x); return <Estado tono={t}>{s}</Estado>; }, v: (x) => estado(x)[1], cls: 'c-media', agrupar: true },
          ]} />
      )}
    </>
  );
}
