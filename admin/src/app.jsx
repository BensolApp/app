import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { supabase, teso, acceso, cargarBase, puede, esAdmin, permisos, veCostes, veExportar, esMares, sesionMarca, cambiarMarca, MARCAS, espacioMedicion } from './datos.js';
import { eur, fecha, porId, nombreObra, enCampo, conModificador, paletaAbierta } from './util.js';
import { Kbd, Esqueleto } from './comun.jsx';
import { Tesoreria } from './tesoreria.jsx';
import { Compras } from './compras.jsx';
import { Semana, hayPlanSemana } from './semana.jsx';
import { Inicio, Campana } from './inicio.jsx';
import { Bandeja } from './bandeja.jsx';
import { Obras, Obra, TodasCertificaciones, PESTANAS } from './obra.jsx';
import { Facturacion } from './facturacion.jsx';
import { Planificacion } from './planificacion.jsx';

// Rutas: #/modulo/vista/id  (p. ej. #/compras/gastos/<id>, #/compras/facturas/<id>)
// R5: rutas antiguas → módulos Compras y Tesorería y bancos (enlaces guardados, bandeja, paleta).
const ANTIGUAS = [
  [/^#\/facturas(?:\/[^/]*)?(?:\/([^/]*))?$/, (id) => `#/compras/facturas${id ? '/' + id : ''}`],
  [/^#\/tesoreria\/(gastos|sin-obra|proveedores)(\/.*)?$/, (v, r) => `#/compras/${v}${r || ''}`],
  [/^#\/tesoreria\/conciliar$/, () => '#/tesoreria/conciliacion'],
  [/^#\/tesoreria\/bancos$/, () => '#/tesoreria/movimientos'],
  [/^#\/contabilidad\/prevision$/, () => '#/tesoreria/prevision'],
  // R6: Contabilidad (impuestos) pasa a Facturación › Impuestos
  [/^#\/contabilidad(?:\/.*)?$/, () => '#/facturacion/impuestos'],
  // R7: Control horario y Personal pasan a Personal y RRHH
  [/^#\/control\/registro$/, () => '#/personal/registro'],
  [/^#\/control(?:\/.*)?$/, () => '#/personal/fichajes'],
  [/^#\/personal\/epi$/, () => '#/personal/epis'],
  [/^#\/personal\/-\/([^/]+)$/, (id) => `#/personal/plantilla/${id}`],
  // R8: Ajustes (usuarios y permisos, auditoría, reglas de banco, catálogos)
  [/^#\/(?:usuarios|permisos)$/, () => '#/ajustes/usuarios'],
  [/^#\/auditoria$/, () => '#/ajustes/auditoria'],
  [/^#\/tesoreria\/reglas$/, () => '#/ajustes/reglas'],
  [/^#\/(?:sistema|configuracion)$/, () => '#/ajustes/usuarios'],
];
const rutaNueva = (h) => { for (const [re, a] of ANTIGUAS) { const m = re.exec(h); if (m) return a(...m.slice(1)); } return h; };
const leerRuta = () => {
  const nueva = rutaNueva(location.hash);
  if (nueva !== location.hash) history.replaceState(null, '', nueva);
  const [mod, vista = '', foco = ''] = location.hash.replace(/^#\/?/, '').split('/');
  return { mod: mod || 'inicio', vista: vista === '-' ? '' : vista, foco };
};
// P1 (etapa192): módulo de permisos de cada ruta. Sin módulo (null): solo Administración
// (Panel y Bandeja son de caja y de aprobar; Documentos mezcla datos personales; Ajustes, siempre).
const MODULO = { comercial: 'comercial', inicio: null, bandeja: null, documentos: null, ajustes: null, medicion: null, obra: 'obras', certificaciones: 'certificaciones', semana: 'planificacion', planificacion: 'planificacion', compras: 'facturas', facturacion: 'facturas', tesoreria: 'tesoreria', personal: 'personal', informes: 'informes' };
// Impuestos (303/111/115), Proyectos (reparto a colaboradores) y Tesorería › Previsión: solo Administración en P1 (sin ver todo, las cifras saldrían incompletas).
const moduloDe = (mod, vista) => ((mod === 'facturacion' && ['impuestos', 'proyectos'].includes(vista)) || (mod === 'tesoreria' && vista === 'prevision') ? null : mod in MODULO ? MODULO[mod] : 'tesoreria');
// Los documentos laborales y los fichajes (con su GPS) siguen solo para Administración aunque se vea Personal.
// MAR-SIS-MEM-001 I2: con la marca activa Marès solo existe Comercial (su CRM). BENSOL tiene el suyo (BEN-SIS-MEM-026), con otras vistas.
const DE_BENSOL = ['contactos', 'contacto', 'etiquetas'];
const permitido = (mod, vista) => (mod === 'comercial' ? puede('comercial') && (['', 'bajas'].includes(vista) || DE_BENSOL.includes(vista) !== esMares()) : !esMares() && permitidoBensol(mod, vista));
const permitidoBensol = (mod, vista) => mod === 'medicion' ? espacioMedicion.ve : esAdmin() || (moduloDe(mod, vista) != null && puede(moduloDe(mod, vista)) && !(mod === 'personal' && ['documentos', 'fichajes', 'registro', 'coste'].includes(vista))
  && !(mod === 'compras' && !puede('facturas', 'ver_costes'))
  && !(moduloDe(mod, vista) === 'planificacion' && !puede('obras')));   // Planificación no abre las obras: exige además «ver obras»   // Compras (facturas recibidas y gastos) son costes
const hashPermitido = (h) => { if (!h || h[0] !== '#') return true; const [mod = 'inicio', vista = ''] = rutaNueva(h).replace(/^#\/?/, '').split('/'); return permitido(mod || 'inicio', vista); };
// Menú lateral agrupado por áreas (R0, BEN-SIS-MEM-015 §3). Mismos módulos y rutas que antes.
const MENU = [
  { grupo: 'General', h: '#/inicio', t: 'Panel', mod: 'inicio', g: 'i', ico: 'M3 3h7v9H3zM14 3h7v5h-7zM14 12h7v9h-7zM3 16h7v5H3z' },
  { h: '#/bandeja', t: 'Bandeja', mod: 'bandeja', g: 'b', ico: 'M9 11l3 3 8-8M20 12v7a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h9' },
  { grupo: 'Producción', h: '#/obra', t: 'Obras', mod: 'obra', g: 'o', ico: 'M3 21h18M5 21V8l7-5 7 5v13M9 21v-6h6v6' },
  { h: '#/semana', t: 'Semana', mod: 'semana', g: 's', ico: 'M4 5h16v16H4zM4 10h16M9 3v4M15 3v4' },
  { h: '#/planificacion/gantt', t: 'Planificación', mod: 'planificacion', g: 'l', ico: 'M4 6h10M8 12h12M4 18h8' },
  { grupo: 'Obra aparte', h: '#/medicion/avance', t: 'Obra por medición', mod: 'medicion', g: '', ico: 'M3 17 17 3l4 4L7 21zM8 12l2 2M11 9l2 2M14 6l2 2' },
  { grupo: 'Comercial', h: '#/comercial/contactos', t: 'Comercial', mod: 'comercial', v: ['contactos', 'contacto', 'bajas', 'etiquetas', ''], g: '', ico: 'M5 3h4l2 5-3 2a12 12 0 0 0 6 6l2-3 5 2v4a2 2 0 0 1-2 2A17 17 0 0 1 3 5a2 2 0 0 1 2-2z' },
  { grupo: 'Compras y finanzas', h: '#/compras/facturas', t: 'Compras', mod: 'compras', g: 'c', ico: 'M2 3h3l3 12h11l2-8H6M9 20h.01M18 20h.01' },
  { h: '#/tesoreria/movimientos', t: 'Tesorería y bancos', mod: 'tesoreria', g: 't', ico: 'M3 10h18M5 10v8M10 10v8M14 10v8M19 10v8M2 21h20M12 3l9 5H3z' },
  { h: '#/facturacion/emitidas', t: 'Facturación', mod: 'facturacion', g: 'f', ico: 'M6 2h9l5 5v15H6zM14 2v6h6M9 13h8M9 17h8' },
  { grupo: 'Personas', h: '#/personal', t: 'Personal y RRHH', mod: 'personal', g: 'h', ico: 'M9 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM2 21c0-4 3-6 7-6s7 2 7 6M17 11a3 3 0 1 0 0-6M22 21c0-3-2-5-4-5.5' },
  { h: '#/documentos', t: 'Documentos', mod: 'documentos', g: 'd', ico: 'M3 7h6l2 2h10v11H3zM3 7V4h6l2 2' },
  { h: '#/informes/listados', t: 'Informes', mod: 'informes', g: 'r', ico: 'M4 20V10M10 20V4M16 20v-7M22 20H2' },
  { grupo: 'Sistema', h: '#/ajustes/usuarios', t: 'Ajustes', mod: 'ajustes', g: 'a', ico: 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-2.8 1.2V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-2.8-1.2l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1A1.7 1.7 0 0 0 3.2 14H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.2-2.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1A1.7 1.7 0 0 0 10 3.1V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 2.8 1.2l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1A1.7 1.7 0 0 0 20.9 10H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z' },
  // Marès (marca activa MARES): CRM comercial. v: vista que marca la entrada como abierta.
  { grupo: 'Comercial', h: '#/comercial/bandeja', t: 'Bandeja de entradas', mod: 'comercial', v: ['bandeja', ''], g: '', ico: 'M22 12h-6l-2 3h-4l-2-3H2M5.5 5h13L22 12v7H2v-7z' },
  { h: '#/comercial/embudo', t: 'Embudo', mod: 'comercial', v: ['embudo', 'oportunidad', 'presupuesto'], g: '', ico: 'M3 4h18l-7 8v6l-4 2v-8z' },
  { h: '#/comercial/agenda', t: 'Agenda', mod: 'comercial', v: ['agenda'], g: '', ico: 'M8 2v4M16 2v4M3 10h18M5 4h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z' },
  { h: '#/comercial/administradores', t: 'Administradores', mod: 'comercial', v: ['administradores'], g: '', ico: 'M3 21h18M5 21V5h8v16M13 9h6v12M8 9h2M8 13h2M8 17h2' },
  { h: '#/comercial/indicadores', t: 'Indicadores', mod: 'comercial', v: ['indicadores'], g: '', ico: 'M3 3v18h18M7 15l4-4 3 3 5-6' },
  { h: '#/comercial/bajas', t: 'Bajas RGPD', mod: 'comercial', v: ['bajas'], g: '', ico: 'M12 2l8 3v6c0 5-3.5 9-8 11-4.5-2-8-6-8-11V5zM8 12h8' },
  { h: '#/comercial/precios', t: 'Precios y ajustes', mod: 'comercial', v: ['precios'], g: '', ico: 'M4 21V14M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M1 14h6M9 8h6M17 16h6' },
];
// P1: sin administración, Certificaciones va en el lateral (tras Obras) para quien tenga «ver certificaciones»
// sin «ver obras». El administrador ve el lateral de siempre.
const CERT = { h: '#/certificaciones', t: 'Certificaciones', mod: 'certificaciones', g: '', ico: 'M6 2h9l5 5v15H6zM14 2v6h6M9 13l2 2 4-4' };
const menuDe = (admin) => (admin ? MENU : [...MENU.slice(0, 3), CERT, ...MENU.slice(3)]);
// Migas de la barra superior: nombre de cada vista o pestaña de la ruta
const VISTAS = {
  movimientos: 'Movimientos', gastos: 'Gastos', conciliacion: 'Conciliación', 'sin-obra': 'Gastos sin obra', proveedores: 'Proveedores',
  facturas: 'Facturas recibidas', prevision: 'Previsión y saldo', impuestos: 'Impuestos',
  emitidas: 'Emitidas', vencidos: 'Vencidos', retenciones: 'Retenciones', libro: 'Libro de emitidas', proyectos: 'Proyectos', gantt: 'Gantt', carga: 'Carga por persona', 'mano-obra': 'Mano de obra', registro: 'Registro de jornada',
  plantilla: 'Plantilla', fichajes: 'Fichajes por revisar', epis: 'EPIs', documentos: 'Documentos laborales',
  obras: 'Obras', personas: 'Personas', empresa: 'Empresa', firmas: 'Firmas pendientes', listados: 'Listados', programados: 'Informes programados',
  avance: 'Avance', partes: 'Partes', presupuesto: 'Presupuesto', jefes: 'Jefes de obra',
  usuarios: 'Usuarios y permisos', auditoria: 'Auditoría', reglas: 'Reglas de banco', catalogos: 'Catálogos',
};
const VISTAS_COM = { contactos: 'Contactos', contacto: 'Contacto', etiquetas: 'Etiquetas', bandeja: 'Bandeja de entradas', embudo: 'Embudo', oportunidad: 'Oportunidad', administradores: 'Administradores', agenda: 'Agenda', indicadores: 'Indicadores', bajas: 'Bajas RGPD', presupuesto: 'Presupuesto', precios: 'Precios y ajustes' };
const enMenu = (m, ruta) => ruta.mod === m.mod && (!m.v || m.v.includes(ruta.vista));
function Migas({ ruta, base }) {
  if (ruta.mod === 'comercial') {
    const t = VISTAS_COM[ruta.vista] || VISTAS_COM[esMares() ? 'bandeja' : 'contactos'];
    return <nav class="migas" aria-label="Estás en"><a href={esMares() ? '#/comercial/bandeja' : '#/comercial/contactos'}>Comercial</a><span aria-hidden="true">›</span>
      {['oportunidad', 'presupuesto'].includes(ruta.vista) && <><a href="#/comercial/embudo">Embudo</a><span aria-hidden="true">›</span></>}<b aria-current="page">{t}</b></nav>;
  }
  const m = MENU.find((x) => x.mod === ruta.mod) || (ruta.mod === 'certificaciones' ? { t: 'Certificaciones' } : MENU.find((x) => x.mod === 'tesoreria'));
  const ms = [(m.mod === 'medicion' && espacioMedicion.nombre) || m.t];
  if (ruta.mod === 'obra' && ruta.vista) {
    const o = base && porId(base.obras, ruta.vista);
    ms.push(o ? nombreObra(o) : 'Obra', (PESTANAS.find(([k]) => k === ruta.foco) || PESTANAS[0])[1]);
  } else if (VISTAS[ruta.vista]) ms.push(VISTAS[ruta.vista]);
  return (
    <nav class="migas" aria-label="Estás en">
      {ms.map((t, i) => i < ms.length - 1
        ? <>{i === 0 && m.h ? <a href={m.h}>{t}</a> : i === 1 && ruta.mod === 'obra' ? <a href={`#/obra/${ruta.vista}`}>{t}</a> : <span>{t}</span>}<span aria-hidden="true">›</span></>
        : <b aria-current="page">{t}</b>)}
    </nav>
  );
}
// Tema claro / oscuro (R1, MEM-015): sigue al sistema hasta que se elige con el botón; se recuerda en este navegador.
const TEMA = 'bensol-panel-tema';
try { const t = localStorage.getItem(TEMA); if (t === 'light' || t === 'dark') document.documentElement.dataset.theme = t; } catch { /* sin almacenamiento */ }
const esOscuro = () => (document.documentElement.dataset.theme || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light')) === 'dark';
function BotonTema() {
  const [oscuro, setOscuro] = useState(esOscuro);
  const cambiar = () => {
    const t = oscuro ? 'light' : 'dark';
    document.documentElement.dataset.theme = t;
    try { localStorage.setItem(TEMA, t); } catch { /* sin almacenamiento */ }
    setOscuro(!oscuro);
  };
  const t = oscuro ? 'Tema claro' : 'Tema oscuro';
  return (
    <button class="ico-btn" onClick={cambiar} aria-label={t} title={t}>
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true">
        <path d={oscuro ? 'M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6l1.4 1.4M17 17l1.4 1.4M5.6 18.4 7 17M17 7l1.4-1.4M12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8z' : 'M20 14.5A8 8 0 0 1 9.5 4 8 8 0 1 0 20 14.5z'} />
      </svg>
    </button>
  );
}
// «G» y una letra: ir a un módulo (X2). En Movimientos la G guarda (como siempre): ahí, Ctrl K.
// R5: G C es Compras (Control horario pasa a G H); G G lleva a gastos.
// R6: G F es Facturación (emitidas); las recibidas quedan en Compras (G C). G N, Facturación › Impuestos.
// R7: G H es Personal y RRHH (plantilla); G J, su registro de jornada. G P deja de usarse.
// R8: G D Documentos, G R Informes y G A Ajustes (salen del menú).
const IR = { ...Object.fromEntries(MENU.filter((m) => m.g).map((m) => [m.g, m.h])), g: '#/compras/gastos', n: '#/facturacion/impuestos', j: '#/personal/registro' };
// Pantallas para la paleta («/»)
const PANTALLAS = [
  { t: 'Panel · caja, previsión, cobros, obras en marcha', h: '#/inicio', k: 'G I' },
  { t: 'Bandeja · todo lo pendiente (aceptar fichajes en bloque)', h: '#/bandeja', k: 'G B' },
  { t: 'Obras · venta, coste y margen', h: '#/obra', k: 'G O' },
  { t: 'Obra por medición · avance, partes, presupuesto y jefes de obra', h: '#/medicion/avance' },
  { t: 'Certificaciones de todas las obras', h: '#/certificaciones' },
  { t: 'Planificación · Gantt con línea base', h: '#/planificacion/gantt', k: 'G L' },
  { t: 'Planificación · carga por persona', h: '#/planificacion/carga' },
  { t: 'Planificación · mano de obra prevista y real', h: '#/planificacion/mano-obra' },
  { t: 'Tesorería y bancos · previsión de saldo 30/60/90 y previsiones manuales', h: '#/tesoreria/prevision' },
  { t: 'Facturación · facturas emitidas y su cobro (PDF al lado)', h: '#/facturacion/emitidas', k: 'G F' },
  { t: 'Facturación · vencidos por antigüedad y por cliente', h: '#/facturacion/vencidos' },
  { t: 'Facturación · retenciones en garantía', h: '#/facturacion/retenciones' },
  { t: 'Facturación · libro de emitidas por trimestre (CSV)', h: '#/facturacion/libro' },
  { t: 'Facturación · proyectos: margen y reparto entre colaboradores', h: '#/facturacion/proyectos' },
  { t: 'Facturación · impuestos: borradores 303, 111 y 115 (para la gestoría)', h: '#/facturacion/impuestos', k: 'G N' },
  { t: 'Semana · planificación de obras', h: '#/semana', k: 'G S' },
  { t: 'Tesorería y bancos · movimientos (aceptar sugerencias en bloque)', h: '#/tesoreria/movimientos', k: 'G T' },
  { t: 'Compras · facturas recibidas (PDF al lado)', h: '#/compras/facturas', k: 'G C' },
  { t: 'Compras · gastos', h: '#/compras/gastos', k: 'G G' },
  { t: 'Personal y RRHH · plantilla (documentos, EPIs y aviso GPS)', h: '#/personal', k: 'G H' },
  { t: 'Personal y RRHH · fichajes por revisar', h: '#/personal/fichajes' },
  { t: 'Personal y RRHH · registro de jornada (exportar y firmar)', h: '#/personal/registro', k: 'G J' },
  { t: 'Personal y RRHH · EPIs (entregar y reponer)', h: '#/personal/epis' },
  { t: 'Personal y RRHH · documentos laborales (firmados y pendientes de acuse)', h: '#/personal/documentos' },
  { t: 'Personal y RRHH · coste por hora (empresa, obra y persona)', h: '#/personal/coste' },
  { t: 'Tesorería y bancos · conciliación (gastos sin banco, facturas sin gasto)', h: '#/tesoreria/conciliacion' },
  { t: 'Compras · gastos sin obra', h: '#/compras/sin-obra' },
  { t: 'Compras · proveedores (IBAN y BIC)', h: '#/compras/proveedores' },
  { t: 'Documentos · archivo de obras, personas y empresa', h: '#/documentos', k: 'G D' },
  { t: 'Documentos · firmas pendientes', h: '#/documentos/firmas' },
  { t: 'Informes · listados exportables a CSV', h: '#/informes/listados', k: 'G R' },
  { t: 'Informes · informes programados (para quién y cuándo)', h: '#/informes/programados' },
  { t: 'Ajustes · usuarios y permisos', h: '#/ajustes/usuarios', k: 'G A' },
  { t: 'Ajustes · auditoría (quién cambió qué y cuándo)', h: '#/ajustes/auditoria' },
  { t: 'Ajustes · reglas de banco', h: '#/ajustes/reglas' },
  { t: 'Ajustes · catálogos (categorías, tipos, EPIs)', h: '#/ajustes/catalogos' },
  { t: 'Ajustes · seguridad (contraseña y código de acceso)', h: '#/ajustes/seguridad' },
  { t: 'Comercial · contactos a llamar y su filtro', h: '#/comercial/contactos' },
  { t: 'Comercial · etiquetas (segmentos, resultados, motivos y avisos)', h: '#/comercial/etiquetas' },
  { t: 'Comercial · bandeja de entradas (nuevas y vencidas)', h: '#/comercial/bandeja' },
  { t: 'Comercial · embudo de oportunidades', h: '#/comercial/embudo' },
  { t: 'Comercial · administradores de fincas', h: '#/comercial/administradores' },
  { t: 'Comercial · agenda de visitas (martes y jueves)', h: '#/comercial/agenda' },
  { t: 'Comercial · indicadores y gasto de campañas', h: '#/comercial/indicadores' },
  { t: 'Comercial · bajas RGPD (exclusiones de comunicaciones)', h: '#/comercial/bajas' },
  { t: 'Comercial · precios y ajustes del presupuesto (catálogo, precios provisionales)', h: '#/comercial/precios' },
];
// Atajos (pantalla «?»). Cada uno tiene también su botón o su enlace.
const ATAJOS = [
  ['Todo el panel', [['Ctrl K', 'Buscar: / pantallas · > acciones · # obras · @ personas'], ['G y letra', 'Ir a: I Panel · B Bandeja · O Obras · L Planificación · S Semana · C Compras (facturas recibidas) · G Gastos · F Facturación (emitidas) · N Impuestos · T Tesorería y bancos · H Personal y RRHH · J Registro de jornada · D Documentos · R Informes · A Ajustes'], ['Alt S', 'Semana'], ['?', 'Esta ayuda'], ['Esc', 'Cerrar (ayuda, búsqueda, PDF al lado)']]],
  ['Listas', [['↑ ↓ / J K', 'Moverse por la lista'], ['Clic en el título', 'Ordenar (otra vez: al revés; otra: sin orden)'], ['Espacio', 'Marcar la fila (Obras y Certificaciones): suma y exporta solo lo marcado'], ['Asa entre lista y detalle', 'Arrastrar o ← → para el ancho; doble clic, ancho normal']]],
  ['Tesorería · Movimientos', [['Espacio', 'Marcar el movimiento'], ['A', 'Aceptar las sugerencias marcadas (varias: pide confirmar)'], ['Intro', 'Ir al tipo'], ['G / S / Ctrl S', 'Guardar'], ['P', 'Provisional'], ['D', 'Descartar'], ['Ctrl Intro', 'Guardar desde un campo'], ['Esc', 'Salir del campo']]],
  ['Bandeja', [['Espacio', 'Marcar el fichaje'], ['A', 'Aceptar los fichajes marcados (varios: pide confirmar)'], ['Intro', 'Abrir su pantalla']]],
  ['Personal y RRHH · Fichajes por revisar', [['Espacio', 'Marcar'], ['A', 'Aceptar'], ['R', 'Rechazar']]],
  ['Semana', [['← →', 'Semana anterior / siguiente'], ['H', 'Esta semana'], ['C', 'Copiar la semana anterior']]],
];

export function App() {
  const [acc, setAcc] = useState(null);
  const [base, setBase] = useState(null);
  const [error, setError] = useState('');
  const [ruta, setRuta] = useState(leerRuta());
  const [paleta, setPaleta] = useState(false);
  const [ayuda, setAyuda] = useState(false);
  const [enLinea, setEnLinea] = useState(navigator.onLine);

  const recargar = async () => { try { setBase(await cargarBase()); } catch (e) { setError(e.message); } };
  useEffect(() => {
    acceso().then((a) => {
      setAcc(a);
      if (a.estado !== 'ok') return;
      recargar();
      // Marès: tema y título propios y, si la ruta no es de Comercial, a su bandeja.
      if (esMares()) {
        document.documentElement.dataset.marca = 'mares';
        document.title = 'Marès Fachadas · Comercial';
        if (!/^#\/comercial(\/|$)/.test(location.hash)) location.replace('#/comercial/bandeja');
        return;
      }
      // Sin administración y sin ruta: el primer módulo que puede ver.
      if (!esAdmin()) { if (!location.hash || location.hash === '#/inicio') { const m = menuDe(false).find((x) => hashPermitido(x.h)); if (m) location.replace(m.h); } return; }
      // Inicio: si esta semana no hay nada planificado, se abre «Semana».
      if (!location.hash) hayPlanSemana().then((hay) => { if (!hay && !location.hash) location.hash = '#/semana'; }).catch(() => {});
    }).catch((e) => setError(e.message));
    const { data } = supabase.auth.onAuthStateChange((ev) => { if (ev === 'SIGNED_OUT') setAcc({ estado: 'sin_sesion' }); });
    const h = () => setRuta(leerRuta());
    let g = 0;   // cuándo se pulsó la G (espera la letra 1,5 s)
    const k = (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); setPaleta(true); }
      if (e.altKey && e.code === 'KeyS' && hashPermitido('#/semana')) { e.preventDefault(); location.hash = '#/semana'; }   // atajo de «Semana»
      if (enCampo(e) || conModificador(e) || paletaAbierta()) return;
      const t = e.key.toLowerCase();
      if (Date.now() - g < 1500 && IR[t] && hashPermitido(IR[t])) { g = 0; e.preventDefault(); e.stopImmediatePropagation(); location.hash = IR[t]; return; }
      g = 0;
      if (e.key === '?') { e.preventDefault(); setAyuda((a) => !a); }
      else if (e.key === 'Escape') setAyuda(false);
      else if (t === 'g' && !document.querySelector('[data-tecla-g]')) { g = Date.now(); e.preventDefault(); e.stopImmediatePropagation(); }
    };
    const red = () => setEnLinea(navigator.onLine);
    addEventListener('hashchange', h); addEventListener('keydown', k, true); addEventListener('online', red); addEventListener('offline', red);
    return () => { data.subscription.unsubscribe(); removeEventListener('hashchange', h); removeEventListener('keydown', k, true); removeEventListener('online', red); removeEventListener('offline', red); };
  }, []);

  if (error && !base) return <Aviso titulo="No se pudo cargar">{error}</Aviso>;
  if (!acc) return <Aviso titulo="Cargando…" />;
  if (acc.estado === 'sin_sesion') return <Aviso titulo="Entra primero en la app">El panel usa la misma sesión que la app. Entra con tu PIN en la app y vuelve a esta página.<a class="btn btn-pri" href="/">Ir a la app</a></Aviso>;
  if (acc.estado === 'sin_permiso') return <Aviso titulo="Sin acceso al panel">Este panel es para Administración o para quien tenga permiso de ver algún módulo de BENSOL. Pídelo a Administración.<a class="btn btn-sec" href="/">Volver a la app</a></Aviso>;
  const admin = esAdmin();
  permisos.mod = moduloDe(ruta.mod, ruta.vista) || '';
  const libre = permitido(ruta.mod, ruta.vista);
  let grupo = '';
  const menu = menuDe(admin).map((m) => ({ ...m, t: m.mod === 'medicion' ? espacioMedicion.nombre || m.t : m.t, grupo: (grupo = m.grupo || grupo) })).filter((m) => permitido(m.mod, m.h.split('/')[2] || '') && (m.h !== '#/comercial/bajas' || esMares()))   // en BENSOL, Bajas va dentro de Comercial

    .filter((m) => admin || m.mod !== 'certificaciones' || !permitido('obra', ''));   // con «ver obras», Certificaciones ya está en Obras
  // Sin ninguna ruta permitida (lateral, pantallas de Ctrl K o certificaciones): sin acceso al panel
  if (!menu.length && !PANTALLAS.some((x) => hashPermitido(x.h)) && !hashPermitido(CERT.h)) return <Aviso titulo="Sin acceso al panel">Tus permisos no abren ningún módulo del panel (por ejemplo, Planificación necesita además «ver obras»). Pídelo a Administración.<a class="btn btn-sec" href="/">Volver a la app</a></Aviso>;

  return (
    <div class="marco">
      <nav class="lateral" aria-label="Módulos">
        {esMares() ? <a class="logo logo-mares" href="#/comercial/bandeja" aria-label="Marès Fachadas · Bandeja de entradas"><span><b>Marès</b> Fachadas</span></a>
          : <a class="logo" href="#/inicio" aria-label="BENSOL · Inicio"><img src="/logo-blanco.png?v=5" alt="BENSOL" /></a>}
        {menu.map((m, i) => <>
          {(i === 0 || menu[i - 1].grupo !== m.grupo) && <div class="lateral-etq">{m.grupo}</div>}
          <a href={m.h} title={m.g ? `${m.t} (G ${m.g.toUpperCase()})` : m.t} class={'menu' + (enMenu(m, ruta) ? ' on' : '')} aria-current={enMenu(m, ruta) ? 'page' : undefined}>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d={m.ico} /></svg>{m.t}{m.g && <span class="k">G {m.g.toUpperCase()}</span>}</a>
        </>)}
        <a class="menu menu-app" href="/">Volver a la app</a>
      </nav>
      <main class={'principal' + (admin ? '' : ' solo-lectura') + (veCostes() ? '' : ' sin-costes') + (veExportar() ? '' : ' sin-exportar')}>
        <header class="top">
          <Migas ruta={ruta} base={base} />
          <button class="buscador" onClick={() => setPaleta(true)} title="Buscar (Ctrl K)"><span>{esMares() ? 'Buscar pantallas o acciones' : 'Buscar facturas, gastos, obras, personas o acciones'}</span><Kbd>Ctrl K</Kbd></button>
          <button class="btn btn-sec btn-peq solo-escritorio" onClick={() => setAyuda(true)} title="Atajos de teclado (?)">Atajos <Kbd>?</Kbd></button>
          {sesionMarca.marcas.length > 1 && <select class="selector-marca" aria-label="Empresa" title="Empresa con la que trabajas" value={sesionMarca.activa} onChange={(e) => cambiarMarca(e.target.value)}>
            {sesionMarca.marcas.map((m) => <option value={m}>{MARCAS[m]}</option>)}</select>}
          {acc.estado === 'ok' && admin && !esMares() && <Campana ruta={ruta} />}
          <BotonTema />
          <span class="usuario" role="img" title={acc.emp.nombre} aria-label={`Usuario: ${acc.emp.nombre}`}>{(acc.emp.nombre || '?')[0].toUpperCase()}</span>
        </header>
        {!enLinea && <div class="aviso sin-red" role="status">Sin conexión: puedes consultar lo cargado; los cambios no se guardarán hasta que vuelva la red.</div>}
        {error && <div class="aviso aviso-error">{error}</div>}
        {!base ? <Esqueleto n={12} />
          : !libre ? <div class="vacio sin-acceso" role="alert"><h1>Sin acceso a este módulo</h1><p class="sub">Pide a Administración el permiso de verlo.</p>{menu[0] && <a class="btn btn-sec" href={menu[0].h}>Ir a {menu[0].t}</a>}</div>
          : ruta.mod === 'comercial' ? <Diferido key="com" carga={esMares() ? cargarComercial : cargarComercialBensol} props={{ vista: ruta.vista, foco: ruta.foco }} />
          : ruta.mod === 'inicio' ? <Inicio nombre={(acc.emp.nombre || '').split(' ')[0]} />
          : ruta.mod === 'bandeja' ? <Bandeja base={base} />
          : ruta.mod === 'obra' && ruta.vista ? <Obra key={ruta.vista} base={base} id={ruta.vista} pestana={ruta.foco} />
          : ruta.mod === 'obra' ? <Obras base={base} />
          : ruta.mod === 'certificaciones' ? <TodasCertificaciones base={base} />
          : ruta.mod === 'medicion' ? <Diferido key="med" carga={cargarMedicion} props={{ vista: ruta.vista }} />
          : ruta.mod === 'planificacion' ? <Planificacion base={base} vista={ruta.vista} />
          : ruta.mod === 'facturacion' ? <Facturacion base={base} vista={ruta.vista} foco={ruta.foco} proyectos={<Diferido key="pr" carga={cargarProyectos} props={{ foco: ruta.foco }} />} />
          : ruta.mod === 'semana' ? <Semana base={base} lunesRuta={ruta.vista} />
          : ruta.mod === 'personal' ? <Diferido key="p" carga={cargarRrhh} props={{ base, vista: ruta.vista, foco: ruta.foco }} />
          : ruta.mod === 'documentos' ? <Diferido key="d" carga={cargarDocumentos} props={{ base, vista: ruta.vista }} />
          : ruta.mod === 'informes' ? <Diferido key="i" carga={cargarInformes} props={{ base, vista: ruta.vista }} />
          : ruta.mod === 'ajustes' ? <Diferido key="a" carga={cargarAjustes} props={{ base, recargar, vista: ruta.vista, yo: acc.emp.id }} />
          : ruta.mod === 'compras' ? <Compras base={base} recargar={recargar} vista={ruta.vista} foco={ruta.foco} />
            : <Tesoreria base={base} recargar={recargar} vista={ruta.vista} foco={ruta.foco} />}
      </main>
      {paleta && base && <Paleta base={base} recargar={recargar} ayuda={() => setAyuda(true)} cerrar={() => setPaleta(false)} />}
      {ayuda && <Ayuda cerrar={() => setAyuda(false)} menu={menu} />}
    </div>
  );
}

// Proyectos (de Facturación), Personal y RRHH (R7), Documentos, Informes y Ajustes (R8) se cargan aparte: solo pesan al abrirlos.
const diferir = (cargar) => { let p; return () => (p ||= cargar().catch((e) => { p = null; throw e; })); };
const cargarProyectos = diferir(() => import('./proyectos.jsx').then((m) => m.Proyectos));
const cargarMedicion = diferir(() => import('./medicion.jsx').then((m) => m.Medicion));
const cargarRrhh = diferir(() => import('./rrhh.jsx').then((m) => m.Rrhh));
const cargarDocumentos = diferir(() => import('./documentos.jsx').then((m) => m.Documentos));
const cargarInformes = diferir(() => import('./informes.jsx').then((m) => m.Informes));
const cargarAjustes = diferir(() => import('./ajustes.jsx').then((m) => m.Ajustes));
const cargarComercial = diferir(() => import('./comercial.jsx').then((m) => m.Comercial));
const cargarComercialBensol = diferir(() => import('./comercial-bensol.jsx').then((m) => m.ComercialBensol));
// Pestaña abierta antes de un despliegue: el trozo de código que pide ya no existe (cambia el nombre con cada build).
// Se recarga la página una sola vez por sesión (marca en sessionStorage) para no entrar en bucle; si vuelve a fallar,
// se muestra el error con el botón «Recargar».
export function recargarPorVersion(e) {
  const m = String((e && e.message) || e || '');
  if (!/dynamically imported module|Importing a module script failed|error loading dynamically imported module|Unable to preload/i.test(m)) return false;
  try { if (sessionStorage.getItem('erpRecargaVersion') === '1') return false; sessionStorage.setItem('erpRecargaVersion', '1'); } catch (x) { return false; }
  location.reload();
  return true;
}
function Diferido({ carga, props }) {
  const [M, setM] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => { carga().then((c) => setM(() => c)).catch((e) => { if (!recargarPorVersion(e)) setError('No se pudo cargar la pantalla: ' + e.message); }); }, []);
  return error ? <div class="aviso aviso-error" role="alert">{error} <button class="btn btn-pri btn-peq" onClick={() => location.reload()}>Recargar</button></div> : M ? <M {...props} /> : <Esqueleto n={10} />;
}

const Aviso = ({ titulo, children }) => (
  <div class="pantalla-aviso"><img src="/logo-trans.png?v=5" alt="BENSOL" /><h1>{titulo}</h1><p>{children}</p></div>
);

// Búsqueda global (Ctrl K). Prefijos (X2): «/» pantallas, «>» acciones, «#» obras, «@» personas.
// Sin prefijo, busca en todo (también facturas y gastos ya cargados).
const PREFIJOS = { '/': 'pantalla', '>': 'accion', '#': 'obra', '@': 'persona' };
function Paleta({ base, recargar, ayuda, cerrar }) {
  const [q, setQ] = useState('');
  const [i, setI] = useState(0);
  const ref = useRef();
  useEffect(() => { ref.current.focus(); }, []);
  const costesCompras = puede('facturas', 'ver_costes');
  const todo = useMemo(() => [
    ...PANTALLAS.filter((p) => hashPermitido(p.h)).map((p) => ({ ...p, tipo: 'pantalla', ...(!esAdmin() && p.h === '#/obra' ? { t: 'Obras · lista y ficha de cada obra' } : {}) })),
    veExportar() && { tipo: 'accion', t: 'Exportar la lista a CSV (lo que se ve)', fn: () => { const b = document.querySelector('.tabla-barra [title^="Exportar"]'); if (b && !b.disabled) b.click(); } },
    { tipo: 'accion', t: 'Guardar la vista de la lista', fn: () => { const b = document.querySelector('.tabla-barra [title^="Guardar columnas"]'); if (b) b.click(); } },
    { tipo: 'accion', t: 'Recargar los datos', fn: recargar },
    { tipo: 'accion', t: 'Atajos de teclado', k: '?', fn: ayuda },
    { tipo: 'accion', t: 'Volver a la app', h: '/' },
    ...(hashPermitido('#/obra') ? base.obras : []).map((o) => ({ tipo: 'obra', t: `Obra · ${nombreObra(o)}`, d: 'ficha: venta, coste, margen', s: `${o.cliente || ''} ${o.poblacion || ''}`, h: `#/obra/${o.id}` })),
    ...(hashPermitido('#/compras') && costesCompras ? base.obras : []).map((o) => ({ tipo: 'obra', t: `Gastos · ${nombreObra(o)}`, d: 'en Compras', s: `${o.cliente || ''} ${o.poblacion || ''}`, h: `#/compras/gastos/obra=${o.id}` })),
    ...(hashPermitido('#/personal') ? base.empleados : []).filter((e) => e.activo !== false && ['operario', 'jefe'].includes(e.rol)).map((e) => ({ tipo: 'persona', t: `Persona · ${e.nombre}`, d: 'documentos y EPIs', s: e.nombre_completo || '', h: `#/personal/plantilla/${e.id}` })),
    ...(hashPermitido('#/compras') && costesCompras ? base.facturas : []).map((f) => ({ t: `Factura · ${f.proveedor || 'sin leer'} ${f.numero || ''}`, d: `${fecha(f.fecha)} · ${eur(f.total)}`, s: `${f.cif || ''} ${f.total}`, h: `#/compras/facturas/${f.id}` })),
    ...(hashPermitido('#/compras') && costesCompras ? base.gastos : []).map((g) => ({ t: `Gasto · ${(porId(base.terceros, g.tercero_id) || {}).nombre || g.concepto || g.nota || ''}`, d: `${fecha(g.fecha)} · ${eur(g.total)}`, s: `${g.numero || ''} ${g.total}`, h: `#/compras/gastos/${g.id}` })),
  ].filter(Boolean), [base]);
  const tipo = PREFIJOS[q[0]];
  const res = useMemo(() => {
    const t = teso.norm(tipo ? q.slice(1) : q);
    const de = tipo ? todo.filter((r) => r.tipo === tipo) : todo;
    return (t ? de.filter((r) => teso.norm(`${r.t} ${r.d || ''} ${r.s || ''}`).includes(t)) : tipo ? de : todo.filter((r) => r.tipo === 'pantalla')).slice(0, 30);
  }, [q, todo]);
  const ir = (r) => { if (!r) return; cerrar(); if (r.fn) r.fn(); else if (r.h[0] === '#') location.hash = r.h; else location.href = r.h; };
  const tecla = (e) => {
    if (e.key === 'Escape') cerrar();
    else if (e.key === 'ArrowDown') { e.preventDefault(); setI(Math.min(res.length - 1, i + 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setI(Math.max(0, i - 1)); }
    else if (e.key === 'Enter') ir(res[i]);
  };
  return (
    <div class="paleta-fondo" onClick={cerrar}>
      <div class="paleta" role="dialog" aria-modal="true" aria-label="Buscar" onClick={(e) => e.stopPropagation()}>
        <input ref={ref} value={q} placeholder="Buscar… ( / pantallas · > acciones · # obras · @ personas )" onInput={(e) => { setQ(e.target.value); setI(0); }} onKeyDown={tecla} />
        <ul>
          {res.map((r, j) => <li class={j === i ? 'sel' : ''} onMouseEnter={() => setI(j)} onClick={() => ir(r)}><span>{r.t}</span>{(r.d || r.k) && <span class="sub">{r.d}{r.k && <Kbd>{r.k}</Kbd>}</span>}</li>)}
          {!res.length && <li class="sub">Sin resultados.</li>}
        </ul>
        <div class="paleta-pie sub"><Kbd>/</Kbd> pantallas · <Kbd>&gt;</Kbd> acciones · <Kbd>#</Kbd> obras · <Kbd>@</Kbd> personas · <Kbd>?</Kbd> atajos</div>
      </div>
    </div>
  );
}

// «?»: lista de atajos (X2).
function Ayuda({ cerrar, menu }) {
  const ref = useRef();
  useEffect(() => { ref.current.focus(); }, []);
  return (
    <div class="paleta-fondo" onClick={cerrar}>
      <div class="paleta ayuda-atajos" role="dialog" aria-modal="true" aria-label="Atajos de teclado" onKeyDown={(e) => e.key === 'Escape' && cerrar()} onClick={(e) => e.stopPropagation()}>
        <div class="visor-cab"><h2>Atajos de teclado</h2><button ref={ref} class="btn btn-sec btn-peq" onClick={cerrar}>Cerrar <Kbd>Esc</Kbd></button></div>
        {(esAdmin() && !esMares() ? ATAJOS : [[ATAJOS[0][0], ATAJOS[0][1].map(([t, d]) => (t === 'G y letra' ? [t, 'Ir a: ' + menu.filter((m) => m.g).map((m) => `${m.g.toUpperCase()} ${m.t}`).join(' · ')] : [t, d])).filter(([t]) => t !== 'Alt S' || hashPermitido('#/semana'))], ATAJOS[1]]).map(([grupo, ls]) => (
          <section><h3>{grupo}</h3><table class="mini">{ls.map(([t, d]) => <tr><td class="ayuda-k"><Kbd>{t}</Kbd></td><td>{d}</td></tr>)}</table></section>
        ))}
        <p class="sub">Los atajos de letra no actúan mientras escribes en un campo. Todo lo que hacen también tiene su botón.</p>
      </div>
    </div>
  );
}
