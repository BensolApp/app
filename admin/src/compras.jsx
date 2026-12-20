// Compras (#/compras, R5 · BEN-SIS-MEM-015 §3): facturas recibidas (con el PDF al lado), gastos,
// líneas sin obra y proveedores bajo un módulo con pestañas. Mismas tablas, vistas y escrituras de antes.
import { useMemo } from 'preact/hooks';
import { teso } from './datos.js';
import { eur, trimestre, hoyIso } from './util.js';
import { Kpi } from './comun.jsx';
import { Facturas } from './facturas.jsx';
import { Gastos, Proveedores } from './tesoreria.jsx';
import { SinObra } from './conciliacion.jsx';

const PESTANAS = [['facturas', 'Facturas recibidas'], ['gastos', 'Gastos'], ['sin-obra', 'Sin obra'], ['proveedores', 'Proveedores']];

export function Compras({ base, recargar, vista, foco }) {
  const v = PESTANAS.some(([k]) => k === vista) ? vista : 'facturas';
  const k = useMemo(() => {
    const hoy = hoyIso(), trim = trimestre(hoy);
    const revisar = base.facturas.filter((f) => f.estado === 'pendiente_revision');
    // Pendiente de pago: lo que v_factura_pago da por pagar de las facturas ya revisadas (el pago sale de la conciliación)
    const porPagar = base.facturas.filter((f) => f.estado !== 'pendiente_revision').map((f) => [f, Number((base.pagos.get(f.id) || {}).pendiente) || 0]).filter(([, p]) => Math.abs(p) > 0.005);
    const del = base.facturas.filter((f) => trimestre(f.fecha) === trim);
    const sinObra = base.gastos.flatMap((g) => (g.lineas || []).filter((l) => !l.obra_id && l.imputacion !== teso.GENERAL));
    return {
      trim, revisar: revisar.length,
      pendiente: porPagar.reduce((a, [, p]) => a + p, 0),
      vencido: porPagar.filter(([f]) => f.vencimiento && f.vencimiento < hoy).reduce((a, [, p]) => a + p, 0),
      compras: del.reduce((a, f) => a + (Number(f.total) || 0), 0), proveedores: new Set(del.map((f) => f.tercero_id || f.cif || f.proveedor)).size,
      sinObra: sinObra.length, sinObraImp: sinObra.reduce((a, l) => a + (Number(l.importe) || 0), 0),
    };
  }, [base]);
  return (
    <>
      <header class="cab">
        <div><h1>Compras</h1><span class="sub">Facturas recibidas, gastos y proveedores</span></div>
      </header>
      <div class="tarjetas tarjetas-2">
        <Kpi href="#/compras/facturas" e="Facturas por revisar" v={k.revisar} aviso={k.revisar > 0} nota="leídas, falta confirmarlas en la app" />
        <Kpi e="Pendiente de pago" v={eur(k.pendiente)} aviso={k.vencido > 0} nota={k.vencido > 0 ? `${eur(k.vencido)} vencido` : 'nada vencido'} />
        <Kpi e={`Compras del ${k.trim.slice(-1)}.º trimestre`} v={eur(k.compras)} nota={`${k.proveedores} ${k.proveedores === 1 ? 'proveedor' : 'proveedores'}`} />
        <Kpi href="#/compras/sin-obra" e="Líneas sin obra" v={k.sinObra} aviso={k.sinObra > 0} nota={eur(k.sinObraImp)} />
      </div>
      <nav class="pestanas pestanas-obra" aria-label="Compras">
        {PESTANAS.map(([id, t]) => <a href={`#/compras/${id}`} class={v === id ? 'on' : ''} aria-current={v === id ? 'page' : undefined}>{t}</a>)}
      </nav>
      {v === 'gastos' ? <Gastos key={foco || ''} base={base} foco={foco} />
        : v === 'sin-obra' ? <SinObra base={base} recargar={recargar} />
        : v === 'proveedores' ? <Proveedores base={base} recargar={recargar} foco={foco} />
        : <Facturas key={foco || ''} base={base} recargar={recargar} foco={foco} />}
    </>
  );
}
