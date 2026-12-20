// Documentos (#/documentos, R8 · BEN-SIS-MEM-015 §3): archivo único de solo consulta, por obra, por persona
// y por empresa, a partir de lo que ya existe: documentos de obra (albaranes, recibos…), certificaciones y
// facturas emitidas con PDF, facturas recibidas con PDF y documentos laborales. Las firmas pendientes enlazan
// a Personal y RRHH, donde se resuelven. Ninguna escritura. Se carga aparte (import() desde app.jsx).
import { useEffect, useMemo, useState } from 'preact/hooks';
import { supabase, MARCA, leer, leerTodo } from './datos.js';
import { fecha, porId, nombreObra } from './util.js';
import { Dato, Dividido, EnlaceDrive, Esqueleto, Estado, Visor, urlVisor, useTeclas } from './comun.jsx';
import { TablaPro } from './tablapro.jsx';

const AMBITOS = [['', 'Todo'], ['obras', 'Obras'], ['personas', 'Personas'], ['empresa', 'Empresa'], ['firmas', 'Firmas pendientes']];
const DE_AMBITO = { obras: 'obra', personas: 'persona', empresa: 'empresa' };
const OBRA_TIPOS = { albaran: 'Albarán', recibo: 'Recibo', factura: 'Factura', otro: 'Documento de obra' };
const LAB_TIPOS = { contrato: 'Contrato', nomina: 'Nómina', finiquito: 'Finiquito', prorroga: 'Prórroga', despido: 'Despido', sancion: 'Sanción', alta_ss: 'Alta en la Seguridad Social',
  baja_ss: 'Baja en la Seguridad Social', variacion_ss: 'Variación en la Seguridad Social', certificado_empresa: 'Certificado de empresa', rgpd: 'Protección de datos',
  consentimiento_imagen: 'Consentimiento de imagen', consentimiento_gps: 'Consentimiento GPS', epi: 'Registro de EPI', autorizacion_equipo: 'Autorización de equipo',
  formacion_prl: 'Formación PRL', informacion_prl: 'Información PRL', aviso_gps: 'Aviso GPS' };
const LAB_ESTADO = { pendiente_trabajador: ['av', 'Pendiente del trabajador'], pendiente_empresa: ['in', 'Pendiente de mi firma'], firmado: ['ok', 'Firmado'], acusado: ['ok', 'Recibido'], entregado: ['ok', 'Entregado'], anulado: ['gr', 'Anulado'] };
// Dónde se resuelve cada firma pendiente (Personal y RRHH)
const RESOLVER = { pendiente_trabajador: ['#/personal/documentos/pendientes', 'Ver acuses pendientes'], pendiente_empresa: ['#/personal', 'Contrafirmar en Plantilla'] };
const FE_ESTADO = { emitida: ['ok', 'Emitida'], borrador: ['av', 'Borrador'], anulada: ['gr', 'Anulada'] };
const AMBITO_TXT = { obra: 'Obra', persona: 'Persona', empresa: 'Empresa' };
const msg = (e) => (e && e.message) || String(e);

export function Documentos({ base, vista }) {
  const ambito = AMBITOS.some(([k]) => k === vista) ? vista : '';
  const [docs, setDocs] = useState(null);
  const [aviso, setAviso] = useState('');
  const [obra, setObra] = useState('');
  const [persona, setPersona] = useState('');
  const [tipo, setTipo] = useState('');
  const [sel, setSel] = useState(null);
  const [visor, setVisor] = useState(false);

  useEffect(() => {
    const obras = new Set(base.obras.map((o) => o.id));
    // Solo personas de BENSOL: los documentos laborales de otra empresa no se mezclan aquí
    const gente = new Map(base.empleados.filter((e) => e.marca === MARCA).map((e) => [e.id, e]));
    // Filtro en el servidor: documentos de obras de BENSOL y documentos laborales de personas de BENSOL (en trozos, por la URL)
    const trozos = (ids) => { const t = []; for (let i = 0; i < ids.length; i += 150) t.push(ids.slice(i, i + 150)); return t; };
    const porTrozos = async (ids, q) => (await Promise.all(trozos(ids).map((t) => leerTodo(() => q(t))))).flat();
    const obrasMarca = async () => (await leerTodo(() => supabase.from('obras').select('id').eq('marca', MARCA).order('id'))).map((o) => o.id);
    Promise.all([
      obrasMarca().then((ids) => porTrozos(ids, (t) => supabase.from('obra_documentos').select('id,obra_id,tipo,proveedor,fecha,nota,ruta,nombre,creado_en').in('obra_id', t).order('id')))
        .catch((e) => { setAviso('Documentos de obra: ' + msg(e)); return []; }),   // si fallan, el resto del archivo se sigue viendo
      leerTodo(() => supabase.from('certificaciones').select('id,obra_id,numero,fecha,estado,drive_url').eq('marca', MARCA).not('drive_url', 'is', null).order('id')),
      leerTodo(() => supabase.from('facturas_emitidas').select('id,obra_id,numero,fecha,cliente_nombre,estado,drive_url').eq('marca', MARCA).not('drive_url', 'is', null).order('id')),
      porTrozos([...gente.keys()], (t) => supabase.from('documentos_laborales').select('id,empleado_id,tipo,titulo,periodo,estado,firmado_en,enviado_en,drive_url,anulado_en').in('empleado_id', t).order('id')),
    ]).then(([od, certs, fe, lab]) => setDocs([
      ...od.filter((x) => obras.has(x.obra_id)).map((x) => ({ id: 'od-' + x.id, ambito: 'obra', obra_id: x.obra_id, tipo: OBRA_TIPOS[x.tipo] || 'Documento de obra', titulo: x.nombre || x.nota || 'Sin nombre', de: x.proveedor || '', deEtq: 'Proveedor', fecha: x.fecha || x.creado_en, ruta: x.ruta })),
      ...certs.filter((x) => obras.has(x.obra_id)).map((x) => ({ id: 'ce-' + x.id, ambito: 'obra', obra_id: x.obra_id, tipo: 'Certificación', titulo: `Certificación nº ${x.numero}`, ref: `nº ${x.numero}`, fecha: x.fecha, drive_url: x.drive_url, estado: x.estado === 'emitida' ? ['ok', 'Emitida'] : ['av', 'Borrador'] })),
      ...fe.map((x) => ({ id: 'fe-' + x.id, ambito: obras.has(x.obra_id) ? 'obra' : 'empresa', obra_id: obras.has(x.obra_id) ? x.obra_id : null, tipo: 'Factura emitida', titulo: `Factura ${x.numero || ''}`.trim(), ref: x.numero, de: x.cliente_nombre || '', deEtq: 'Cliente', fecha: x.fecha, drive_url: x.drive_url, estado: FE_ESTADO[x.estado] || null })),
      ...base.facturas.filter((x) => x.drive_url).map((x) => ({ id: 'fr-' + x.id, ambito: obras.has(x.obra_id) ? 'obra' : 'empresa', obra_id: obras.has(x.obra_id) ? x.obra_id : null, tipo: 'Factura recibida', titulo: `Factura ${x.numero || ''}`.trim(), ref: x.numero, de: x.proveedor || '', deEtq: 'Proveedor', fecha: x.fecha, drive_url: x.drive_url })),
      ...lab.filter((x) => gente.has(x.empleado_id)).map((x) => {
        const e = x.estado || (x.firmado_en ? 'acusado' : 'pendiente_trabajador');
        return { id: 'dl-' + x.id, ambito: 'persona', empleado_id: x.empleado_id, tipo: LAB_TIPOS[x.tipo] || 'Documento laboral', titulo: x.titulo || 'Documento laboral', ref: x.periodo || '', fecha: x.enviado_en, drive_url: x.drive_url, estado: LAB_ESTADO[e] || ['gr', 'Sin estado'], firma: RESOLVER[e] ? e : null };
      }),
    ].sort((a, b) => String(b.fecha || '').localeCompare(String(a.fecha || ''))))).catch((e) => { setAviso('No se pudo cargar: ' + msg(e)); setDocs([]); });
  }, [base]);

  const nombrePersona = (id) => { const e = porId(base.empleados, id); return e ? e.nombre_completo || e.nombre : ''; };
  const deQuien = (x) => (x.ambito === 'persona' ? nombrePersona(x.empleado_id) : x.obra_id ? nombreObra(porId(base.obras, x.obra_id)) : 'BENSOL');
  const enAmbito = (x, a) => (!a ? true : a === 'firmas' ? !!x.firma : x.ambito === DE_AMBITO[a]);
  const filas = useMemo(() => (docs || []).filter((x) => enAmbito(x, ambito) && (!obra || x.obra_id === obra) && (!persona || x.empleado_id === persona) && (!tipo || x.tipo === tipo)), [docs, ambito, obra, persona, tipo]);
  useEffect(() => { if (!filas.some((x) => x.id === sel)) setSel((filas[0] || {}).id || null); }, [filas]);
  const x = porId(filas, sel);
  const pdf = visor && x && urlVisor(x.drive_url);
  useTeclas({ escape: () => setVisor(false) }, []);
  const ponFiltros = (f) => { setObra(f.obra ?? ''); setPersona(f.persona ?? ''); setTipo(f.tipo ?? ''); };

  if (!docs) return <><Cabecera /><Esqueleto n={10} /></>;
  const cuenta = (a) => docs.filter((y) => enAmbito(y, a)).length;
  const conObra = base.obras.filter((o) => docs.some((y) => y.obra_id === o.id));
  const conPersona = [...new Set(docs.filter((y) => y.empleado_id).map((y) => y.empleado_id))].map((id) => [id, nombrePersona(id)]).sort((a, b) => a[1].localeCompare(b[1], 'es'));
  const tipos = [...new Set(docs.map((y) => y.tipo))].sort((a, b) => a.localeCompare(b, 'es'));
  return (
    <>
      <Cabecera />
      {aviso && <div class="aviso aviso-error" role="alert">{aviso}</div>}
      <nav class="pestanas pestanas-obra" aria-label="Documentos">
        {AMBITOS.map(([k, t]) => <a href={`#/documentos${k ? '/' + k : ''}`} class={ambito === k ? 'on' : ''} aria-current={ambito === k ? 'page' : undefined}>{t} · {cuenta(k)}</a>)}
      </nav>
      <div class="filtros">
        <select value={obra} onChange={(e) => setObra(e.target.value)} aria-label="Obra">
          <option value="">Todas las obras</option>{conObra.map((o) => <option value={o.id}>{nombreObra(o)}</option>)}
        </select>
        <select value={persona} onChange={(e) => setPersona(e.target.value)} aria-label="Persona">
          <option value="">Todas las personas</option>{conPersona.map(([id, t]) => <option value={id}>{t}</option>)}
        </select>
        <select value={tipo} onChange={(e) => setTipo(e.target.value)} aria-label="Tipo">
          <option value="">Todos los tipos</option>{tipos.map((t) => <option value={t}>{t}</option>)}
        </select>
        <span class="ayuda">Solo consulta. Los documentos se suben desde la app o desde su pantalla.</span>
      </div>
      <Dividido visor={pdf && <Visor url={pdf} titulo={x.titulo} cerrar={() => setVisor(false)} />}>
        <TablaPro id="documentos" filas={filas} sel={sel} onSel={setSel} vacio={ambito === 'firmas' ? 'No hay firmas pendientes.' : 'No hay documentos con este filtro.'}
          filtros={{ obra, persona, tipo }} ponFiltros={ponFiltros}
          chips={[obra && { t: `Obra: ${nombreObra(porId(base.obras, obra))}`, quitar: () => setObra('') },
            persona && { t: `Persona: ${nombrePersona(persona)}`, quitar: () => setPersona('') },
            tipo && { t: `Tipo: ${tipo.toLowerCase()}`, quitar: () => setTipo('') }].filter(Boolean)}
          pie={`${filas.length} ${filas.length === 1 ? 'documento' : 'documentos'}`}
          cols={[
            { id: 'fecha', t: 'Fecha', f: (y) => fecha(y.fecha), v: (y) => y.fecha, cls: 'c-fecha' },
            { id: 'ambito', t: 'De', f: (y) => AMBITO_TXT[y.ambito], v: (y) => AMBITO_TXT[y.ambito], cls: 'c-numero', agrupar: true, oculta: true },
            { id: 'tipo', t: 'Tipo', f: (y) => y.tipo, v: (y) => y.tipo, cls: 'trunc c-media', agrupar: true },
            { id: 'titulo', t: 'Documento', f: (y) => <div class="trunc">{y.titulo}</div>, v: (y) => y.titulo },
            { id: 'quien', t: 'Obra, persona o empresa', f: (y) => <div class="trunc">{deQuien(y)}</div>, v: deQuien, cls: 'c-ancha', agrupar: true },
            { id: 'ref', t: 'Referencia', f: (y) => y.ref || '', v: (y) => y.ref || '', cls: 'trunc c-numero', oculta: true },
            { id: 'estado', t: 'Estado', f: (y) => (y.estado ? <Estado tono={y.estado[0]}>{y.estado[1]}</Estado> : <span class="sub">—</span>), v: (y) => (y.estado ? y.estado[1] : ''), cls: 'c-media', agrupar: true },
          ]} />
        <aside class="detalle">{x ? <Ficha key={x.id} x={x} quien={deQuien(x)} verPdf={() => setVisor(true)} /> : <div class="vacio">Elige un documento.</div>}</aside>
      </Dividido>
    </>
  );
}

const Cabecera = () => (
  <header class="cab">
    <div><h1>Documentos</h1><span class="sub">Archivo de obras, personas y empresa · solo consulta</span></div>
  </header>
);

function Ficha({ x, quien, verPdf }) {
  const [aviso, setAviso] = useState('');
  // Documentos de obra: enlace firmado de 10 minutos (como en la ficha de obra). La ventana se abre dentro del clic.
  const abrir = async () => {
    setAviso('');
    const w = window.open('', '_blank');
    const { data, error } = await supabase.storage.from('obra-docs').createSignedUrl(x.ruta, 600);
    if (error || !data) { if (w) w.close(); setAviso(msg(error || 'No se pudo abrir el documento.')); }
    else if (w) { w.opener = null; w.location = data.signedUrl; } else window.open(data.signedUrl, '_blank', 'noopener');
  };
  const [ir, irTxt] = x.firma ? RESOLVER[x.firma] : [];
  return (
    <div class="ficha">
      <span class="etq">{x.tipo}{x.ref ? ' · ' + x.ref : ''}</span>
      <div class="concepto">{x.titulo}</div>
      {x.estado && <div><Estado tono={x.estado[0]}>{x.estado[1]}</Estado></div>}
      <div class="datos">
        <Dato k={AMBITO_TXT[x.ambito]}>{quien}</Dato>
        {x.de && <Dato k={x.deEtq}>{x.de}</Dato>}
        <Dato k="Fecha">{fecha(x.fecha) || '—'}</Dato>
      </div>
      {aviso && <div class="aviso aviso-error">{aviso}</div>}
      <div class="acciones">
        {ir && <a class="btn btn-pri" href={ir}>{irTxt}</a>}
        {urlVisor(x.drive_url) && <button class="btn btn-sec solo-escritorio" onClick={verPdf}>Ver PDF al lado</button>}
        <EnlaceDrive url={x.drive_url}>Abrir en Drive</EnlaceDrive>
        {x.ruta && <button class="btn btn-sec" onClick={abrir}>Abrir</button>}
        {x.obra_id && <a class="btn btn-sec" href={`#/obra/${x.obra_id}/documentos`}>Ir a la obra</a>}
        {x.empleado_id && <a class="btn btn-sec" href={`#/personal/plantilla/${x.empleado_id}`}>Ir a la persona</a>}
        {!x.drive_url && !x.ruta && <span class="sub">Sin copia en Drive todavía.</span>}
      </div>
    </div>
  );
}
