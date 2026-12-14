import { useEffect, useMemo, useState } from 'preact/hooks';
import { fr, teso } from './datos.js';
import { eur, fecha, trimestre, nombreObra, porId } from './util.js';
import { Tabla, Dato, EnlaceDrive } from './comun.jsx';

// El pago no se marca a mano: sale de la conciliación con el banco (v_factura_pago, etapa141).
const PAGO = { pendiente: 'Sin pagar', parcial: 'Pago parcial', pagada: 'Pagada' };

export function Facturas({ base, recargar, foco }) {
  const trims = useMemo(() => [...new Set(base.facturas.map((f) => trimestre(f.fecha)).filter(Boolean))].sort().reverse(), [base]);
  const [trim, setTrim] = useState(foco ? '' : trims[0] || '');
  const [estado, setEstado] = useState('');
  const [conGasto, setConGasto] = useState('');
  const [texto, setTexto] = useState('');
  const [sel, setSel] = useState(foco || null);
  const gastoDe = useMemo(() => new Map(base.gastos.filter((g) => g.factura_id).map((g) => [g.factura_id, g])), [base]);

  const filas = useMemo(() => {
    const t = texto.trim().toLowerCase();
    return base.facturas
      .filter((f) => (!trim || trimestre(f.fecha) === trim) && (!estado || f.estado === estado)
        && (!conGasto || (conGasto === 'sin') === !gastoDe.has(f.id))
        && (!t || [f.proveedor, f.numero, f.cif, f.concepto, String(f.total)].join(' ').toLowerCase().includes(t)))
      .sort((a, b) => String(b.fecha || '').localeCompare(String(a.fecha || '')));
  }, [base, trim, estado, conGasto, texto]);
  useEffect(() => { if (!filas.some((f) => f.id === sel)) setSel((filas[0] || {}).id || null); }, [filas]);
  const suma = (k) => filas.reduce((a, f) => a + (Number(f[k]) || 0), 0);
  const f = porId(filas, sel);

  return (
    <>
      <header class="cab"><h1>Facturas recibidas</h1></header>
      <div class="filtros">
        <select value={trim} onChange={(e) => setTrim(e.target.value)} aria-label="Trimestre">
          <option value="">Todos los trimestres</option>
          {trims.map((t) => <option value={t}>{t.replace('-', ' ')}</option>)}
        </select>
        <div class="segmentos">
          {[['', 'Todas'], ...Object.entries(fr.ESTADOS)].map(([k, t]) => <button class={estado === k ? 'on' : ''} onClick={() => setEstado(k)}>{t}</button>)}
        </div>
        <select value={conGasto} onChange={(e) => setConGasto(e.target.value)} aria-label="Gasto">
          <option value="">Con y sin gasto</option><option value="con">Con gasto</option><option value="sin">Sin gasto</option>
        </select>
        <input class="buscar" placeholder="Filtrar por proveedor, número, CIF o importe" value={texto} onInput={(e) => setTexto(e.target.value)} />
      </div>
      <div class="dividido">
        <Tabla filas={filas} sel={sel} onSel={setSel} vacio="No hay facturas con este filtro."
          pie={<>{filas.length} facturas · base {eur(suma('base'))} · IVA {eur(suma('iva'))} · <b>total {eur(suma('total'))}</b></>}
          cols={[
            { t: 'Fecha', f: (x) => fecha(x.fecha), cls: 'c-fecha' },
            { t: 'Proveedor', f: (x) => <div class="trunc">{x.proveedor || <span class="falta">Sin leer</span>}</div> },
            { t: 'Número', f: (x) => x.numero, cls: 'trunc c-numero' },
            { t: 'Total', f: (x) => eur(x.total), cls: 'num c-imp' },
            { t: 'Estado', f: (x) => <span class={'chip' + (x.estado === 'pendiente_revision' ? ' chip-aviso' : '')}>{fr.ESTADOS[x.estado] || x.estado}</span>, cls: 'c-media' },
            { t: 'Pago', f: (x) => PAGO[(base.pagos.get(x.id) || {}).estado_pago] || <span class="sub">—</span>, cls: 'c-media' },
            { t: 'Gasto', f: (x) => (gastoDe.has(x.id) ? '✓' : Number(x.total) ? <span class="falta">Sin gasto</span> : <span class="sub">0 €</span>), cls: 'c-gasto' },
          ]} />
        <aside class="detalle">{f ? <FichaFactura key={f.id} f={f} gasto={gastoDe.get(f.id)} base={base} /> : <div class="vacio">Elige una factura.</div>}</aside>
      </div>
    </>
  );
}

function FichaFactura({ f, gasto, base }) {
  const pago = base.pagos.get(f.id);
  return (
    <div class="ficha">
      <div class="etq">{fecha(f.fecha)} · {trimestre(f.fecha).replace('-', ' ')}</div>
      <div class="importe-grande">{eur(f.total)}</div>
      <div class="concepto">{f.proveedor || 'Proveedor sin leer'}</div>
      <div class="datos">
        <Dato k="Número">{f.numero}</Dato>
        <Dato k="CIF">{f.cif}</Dato>
        <Dato k="Base">{eur(f.base)}</Dato>
        <Dato k="IVA">{eur(f.iva)}</Dato>
        <Dato k="Estado">{fr.ESTADOS[f.estado] || f.estado}</Dato>
        <Dato k="Obra">{f.imputacion === teso.GENERAL ? `Estructura / general · ${f.motivo_general || ''}` : nombreObra(porId(base.obras, f.obra_id)) || null}</Dato>
        <Dato k="Categoría">{teso.CATEGORIAS[f.categoria] || null}</Dato>
        <Dato k="Pago">{pago ? `${PAGO[pago.estado_pago] || pago.estado_pago}${Number(pago.pagado) ? ` · ${eur(pago.pagado)}${pago.ultimo_pago ? ' el ' + fecha(pago.ultimo_pago) : ''}` : ''}` : null}</Dato>
      </div>
      {f.concepto && <p class="nota">{f.concepto}</p>}
      {f.drive_error && <div class="aviso aviso-error">Drive: {f.drive_error}</div>}
      <div class="acciones">
        <EnlaceDrive url={f.drive_url}>PDF en Drive</EnlaceDrive>
        <EnlaceDrive url={f.drive_obra_url}>Copia en la obra</EnlaceDrive>
        {!f.drive_url && <span class="sub">Sin copia en Drive.</span>}
      </div>
      <h2>Gasto</h2>
      {gasto ? (
        <div class="enlazado">
          <div>{fecha(gasto.fecha)} · {eur(gasto.total)} · {gasto.estado === 'pendiente_factura' ? 'falta factura' : 'completo'} · {(gasto.conc || []).length ? 'con banco' : 'sin banco'}</div>
          <a class="btn btn-sec" href={`#/tesoreria/gastos/${gasto.id}`}>Ver gasto</a>
        </div>
      ) : <div class="falta">Sin gasto.{Number(f.total) && f.estado !== 'pendiente_revision' ? <> <a href="#/tesoreria/conciliacion">Pasarla a gasto en Conciliación</a></> : ''}</div>}
    </div>
  );
}
