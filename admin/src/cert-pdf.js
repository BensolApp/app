// PDF de una certificación emitida (MEM-023): documento BENSOL 01-111-F001, generado en el navegador.
// Solo lee lo emitido; no escribe nada. Sin dependencias del DOM para poder probarlo en Node.
import { eur, fecha, num, pct } from './util.js';

const r2 = (x) => Math.round(x * 100) / 100;
const N = (x) => Number(x) || 0;
const NEGRO = [26, 26, 26], GRIS_ETQ = [242, 242, 242], REJILLA = [191, 191, 191], SECUND = [92, 92, 92], AMARILLO = [250, 191, 16];
const EMPRESA = 'BENSOL Ingeniería, S.R.L. · CIF B56564701 · C/ Can Calafat 21, Nave 1, Pol. Ind. Son Oms, 07199 Palma de Mallorca · info@bensolic.es · www.bensolic.es';
const RGPD = 'Los datos personales de este documento los trata BENSOL Ingeniería, S.R.L. para gestionar la obra contratada (RGPD y LOPDGDD). Puede ejercer sus derechos en info@bensolic.es.';
// Fuentes estándar de jsPDF (WinAnsi): sin signo menos tipográfico ni espacios finos
const t = (s) => String(s ?? '').replace(/[\u2212\u2013]/g, '-').replace(/[\u202f\u2009]/g, ' ');
const menos = (x) => (N(x) ? '- ' + eur(x) : eur(0));

// Importes de la certificación (regla S7, MEM-020): factura con desglose → la factura; factura antigua sin desglose →
// retención = actual × % de la certificación y amortización = actual − base − retención (como el cálculo de la base);
// sin factura → certificacion_factura_calculo. IVA = factura + rectificativas (cambio de tipo); sin factura, condiciones.
export function importesCert(c, factura, rects = [], k = null) {
  const actual = N(c.importe_actual);
  let amort, ret, base, tipo, cuota, regimen, fuente;
  if (factura) {
    base = N(factura.base);
    if (factura.amortizacion_anticipo != null) { amort = N(factura.amortizacion_anticipo); ret = N(factura.retencion_garantia); }
    else { ret = r2((actual * N(c.retencion_pct)) / 100); amort = r2(actual - base - ret); }
    const rs = rects.filter((x) => x.estado !== 'anulada').sort((a, b) => String(a.fecha).localeCompare(String(b.fecha)));
    base = r2(base + rs.reduce((a, x) => a + N(x.base), 0));
    cuota = r2(N(factura.cuota_iva) + rs.reduce((a, x) => a + N(x.cuota_iva), 0));
    tipo = rs.length ? N(rs[rs.length - 1].tipo_iva) : N(factura.tipo_iva);
    regimen = /^S2|sujeto pasivo/i.test(String(factura.clave_operacion || '')) ? 'isp' : 'ordinario';
    fuente = 'factura';
  } else if (k) {
    amort = N(k.amortizacion); ret = N(k.retencion); base = N(k.base); tipo = N(k.tipo_iva); cuota = N(k.cuota); regimen = k.regimen; fuente = k.condiciones ? 'calculo' : 'sin_condiciones';
  } else {
    amort = 0; ret = 0; base = actual; tipo = 0; cuota = 0; regimen = 'ordinario'; fuente = 'ninguna';
  }
  const ret_antes = k ? N(k.retenido_antes) : null;
  const am_antes = k ? N(k.anticipo_amortizado) : null;
  return {
    actual, amort, ret, base, tipo, cuota, total: r2(base + cuota), regimen, fuente,
    anticipo_pct: k ? N(k.anticipo_pct) : null, anticipo_importe: k ? N(k.anticipo_importe) : null,
    retencion_pct: k ? N(k.retencion_pct) : null,
    retenido_antes: ret_antes, retenido_total: ret_antes == null ? null : r2(ret_antes + ret),
    amortizado_antes: am_antes, amortizado_total: am_antes == null ? null : r2(am_antes + amort),
    anticipo_pendiente: k ? r2(Math.max(0, N(k.anticipo_importe) - am_antes - amort)) : null,
  };
}

// d: { c, obra: {codigo, nombre, direccion}, cliente: {nombre, nif}, venta, hoja, factura, rectificativas, calculo, logo: {data, w, h}, aviso }
export function pdfCertificacion(JsPDF, d) {
  const { c } = d;
  const doc = new JsPDF({ unit: 'mm', format: 'a4' });
  const X0 = 15, X1 = 195, W = X1 - X0, ALTO_UTIL = 272;
  const imp = importesCert(c, d.factura, d.rectificativas, d.calculo);
  const origen = N(c.importe_origen), anterior = N(c.importe_anterior);
  const coef = N(c.coef_adjudicacion) || 1;
  const fuente = (estilo = 'normal', tam = 8, color = NEGRO) => { doc.setFont('helvetica', estilo); doc.setFontSize(tam); doc.setTextColor(...color); };
  const raya = (grosor = 0.2, color = REJILLA) => { doc.setLineWidth(grosor); doc.setDrawColor(...color); };

  // 1. Cabecera de control (en cada página; la paginación se escribe al final)
  const cabecera = () => {
    raya(0.3, NEGRO);
    doc.rect(X0, 10, W, 20);
    doc.line(62, 10, 62, 30); doc.line(145, 10, 145, 30);
    doc.line(145, 16.67, X1, 16.67); doc.line(145, 23.33, X1, 23.33);
    if (d.logo) { const h = 14, w = Math.min(42, (h * d.logo.w) / d.logo.h); doc.addImage(d.logo.data, 'PNG', X0 + (47 - w) / 2, 13, w, h); }
    else { fuente('bold', 14); doc.text('BENSOL', X0 + 3, 22); }
    fuente('bold', 15); doc.text(t(`CERTIFICACIÓN Nº ${c.numero}`), 103.5, 19, { align: 'center' });
    fuente('normal', 8, SECUND); doc.text(t(`${d.obra.codigo} · ${d.obra.nombre || ''}`).slice(0, 60), 103.5, 25, { align: 'center' });
    fuente('bold', 8); doc.text('BENSOL 01-111-F001', 148, 14.5);
    fuente('normal', 8); doc.text(t(`Rev. 00 · ${fecha(c.fecha)}`), 148, 21.2);
    doc.setFillColor(...AMARILLO); doc.rect(X0, 31, W, 0.8, 'F');
    if (d.aviso) { fuente('bold', 9, SECUND); doc.text(t(d.aviso), X1, 36, { align: 'right' }); }
    return 40;
  };
  let y = cabecera();
  const salto = (alto) => { if (y + alto > ALTO_UTIL) { doc.addPage(); y = cabecera(); return true; } return false; };
  const titulo = (txt) => {
    salto(14);
    fuente('bold', 9.5); doc.text(t(txt.toUpperCase()), X0, y + 4);
    raya(0.53, NEGRO); doc.line(X0, y + 5.5, X1, y + 5.5);
    y += 8.5;
  };

  // 2. Datos: pares etiqueta / valor (etiqueta en gris)
  const datos = [
    ['Cliente', d.cliente.nombre || '—', 'NIF', d.cliente.nif || '—'],
    ['Obra', `${d.obra.codigo} · ${d.obra.nombre || ''}`, 'Fecha', fecha(c.fecha)],
    ['Dirección', d.obra.direccion || '—', 'Periodo', c.periodo_desde || c.periodo_hasta ? `${fecha(c.periodo_desde)} - ${fecha(c.periodo_hasta)}` : '—'],
    ['Contratista', 'BENSOL Ingeniería, S.R.L.', 'CIF', 'B56564701'],
    ['Coef. adjudicación', num(coef, 4), 'Factura', d.factura ? `${d.factura.serie ? d.factura.serie + ' ' : ''}${d.factura.numero} · ${fecha(d.factura.fecha)}` : 'Pendiente de facturar'],
  ];
  const fila = 6.2, ce = [X0, 42, 125, 145];   // etiqueta, valor, etiqueta, valor
  datos.forEach(([a, b, e, f]) => {
    raya(0.2, REJILLA);
    doc.setFillColor(...GRIS_ETQ); doc.rect(ce[0], y, ce[1] - ce[0], fila, 'FD'); doc.rect(ce[2], y, ce[3] - ce[2], fila, 'FD');
    doc.rect(ce[1], y, ce[2] - ce[1], fila); doc.rect(ce[3], y, X1 - ce[3], fila);
    fuente('bold', 7.5, SECUND); doc.text(t(a), ce[0] + 1.5, y + 4.2); doc.text(t(e), ce[2] + 1.5, y + 4.2);
    fuente('normal', 8); doc.text(doc.splitTextToSize(t(b), ce[2] - ce[1] - 3)[0], ce[1] + 1.5, y + 4.2); doc.text(doc.splitTextToSize(t(f), X1 - ce[3] - 3)[0], ce[3] + 1.5, y + 4.2);
    y += fila;
  });
  y += 5;

  // Rejilla técnica: columnas [{t, w, der}], filas de texto; estilo por fila
  const rejilla = (cols, filas, opc = {}) => {
    const cab = () => {
      raya(0.2, REJILLA); fuente('bold', 7, SECUND);
      let x = X0; cols.forEach((k) => { doc.text(t(k.t), k.der ? x + k.w - 1.2 : x + 1.2, y + 3.6, k.der ? { align: 'right' } : undefined); x += k.w; });
      raya(0.3, NEGRO); doc.line(X0, y + 5, X1, y + 5); y += 5;
    };
    cab();
    filas.forEach((f) => {
      fuente(f.negrita ? 'bold' : 'normal', 7);
      const celdas = f.unida ? [doc.splitTextToSize(t(f.unida), W - 2.4)] : f.v.map((v, i) => (cols[i].der ? [t(v)] : doc.splitTextToSize(t(v), cols[i].w - 2.4)));
      const alto = Math.max(...celdas.map((x) => x.length)) * 3 + 1.6;
      if (salto(alto + 5)) cab();
      fuente(f.negrita ? 'bold' : 'normal', 7);
      if (f.unida) doc.text(celdas[0], X0 + 1.2, y + 3.4);
      else { let x = X0; celdas.forEach((ln, i) => { const k = cols[i]; doc.text(ln, k.der ? x + k.w - 1.2 : x + 1.2, y + 3.4, k.der ? { align: 'right' } : undefined); x += k.w; }); }
      raya(f.linea ? 0.3 : 0.15, f.linea ? NEGRO : REJILLA); doc.line(X0, y + alto, X1, y + alto);
      y += alto;
    });
    y += opc.despues ?? 4;
  };

  // 3a. Cuadro de la obra
  titulo('Situación de la obra');
  const v = d.venta || {};
  const vigente = v.venta_vigente != null ? N(v.venta_vigente) : null;
  const C2 = [{ t: 'Concepto', w: 120 }, { t: 'Importe', w: 60, der: true }];
  rejilla(C2, [
    { v: ['Presupuesto de contrato', eur(v.venta_contrato)] },
    { v: ['Adicionales aprobados', eur(v.adicionales)] },
    { v: ['Precios contradictorios aprobados', eur(r2(N(v.contradictorios) + N(v.contradictorios_sustitucion)))] },
    { v: ['Presupuesto vigente', eur(vigente)], negrita: true, linea: true },
    { v: ['Certificado anteriormente', eur(anterior)] },
    { v: [`Importe de la certificación nº ${c.numero}`, eur(imp.actual)] },
    { v: ['Certificado a origen', eur(origen)], negrita: true },
    { v: [`Pendiente de certificar${vigente ? ` (certificado ${pct(Math.round((1000 * origen) / vigente) / 10)})` : ''}`, vigente == null ? '—' : eur(r2(vigente - origen))] },
  ]);

  // 3b. Partidas por capítulo (o importe global)
  titulo('Relación valorada por capítulos y partidas');
  if (d.hoja && d.hoja.filas.length) {
    const C9 = [{ t: 'Código', w: 14 }, { t: 'Descripción', w: 47 }, { t: 'Ud', w: 8 }, { t: 'Precio', w: 17, der: true }, { t: 'Cant. ant.', w: 15, der: true },
      { t: 'Cant. origen', w: 16, der: true }, { t: 'Imp. anterior', w: 21, der: true }, { t: 'Imp. actual', w: 21, der: true }, { t: 'Imp. a origen', w: 21, der: true }];
    const q = (x) => (x == null ? '—' : num(x, 3));
    const filas = d.hoja.filas.map((r) => (r._tipo === 'cap' ? { unida: r.resumen, negrita: true }
      : r._tipo === 'sub' ? { v: ['', r.resumen, '', '', '', '', eur(r2(r.imp_origen - r.imp_mes)), eur(r.imp_mes), eur(r.imp_origen)], negrita: true, linea: true }
      : { v: [r.codigo || '', r.resumen || '', r.unidad || '', eur(r.precio), q(r.ant), q(r.cant), eur(r2(r.imp_origen - r.imp_mes)), eur(r.imp_mes), eur(r.imp_origen)] }));
    const T = d.hoja.total;
    filas.push({ v: ['', 'TOTAL', '', '', '', '', eur(r2(T.imp_origen - T.imp_mes)), eur(T.imp_mes), eur(T.imp_origen)], negrita: true, linea: true });
    rejilla(C9, filas);
  } else {
    fuente('normal', 8, SECUND); doc.text(t('Certificación por importe global, sin desglose por partidas.'), X0, y + 3); y += 6;
    rejilla([{ t: 'Concepto', w: 60 }, { t: 'Anterior', w: 40, der: true }, { t: 'Actual', w: 40, der: true }, { t: 'A origen', w: 40, der: true }],
      [{ v: ['Obra ejecutada', eur(anterior), eur(imp.actual), eur(origen)], negrita: true }]);
  }

  // 4. Resumen económico
  titulo('Resumen económico');
  const pem = r2(origen / coef);
  const isp = imp.regimen === 'isp';
  const notaAnt = imp.anticipo_importe ? ` (${pct(imp.anticipo_pct)} · amortizado ${eur(imp.amortizado_total)} de ${eur(imp.anticipo_importe)}, pendiente ${eur(imp.anticipo_pendiente)})` : '';
  const notaRet = imp.retencion_pct ? ` (${pct(imp.retencion_pct)} a origen · retenido antes ${eur(imp.retenido_antes)}, total ${eur(imp.retenido_total)})` : '';
  const res = [
    { v: ['Presupuesto de ejecución material (PEM) a origen', eur(pem)] },
    { v: ['Gastos generales y beneficio industrial', 'incluidos en los precios'] },
    { v: [`Baja de adjudicación (coef. ${num(coef, 4)})`, menos(r2(pem - origen))] },
    { v: ['Importe certificado a origen', eur(origen)], negrita: true },
    { v: ['Certificado anteriormente', menos(anterior)] },
    { v: [`IMPORTE DE LA CERTIFICACIÓN Nº ${c.numero}`, eur(imp.actual)], negrita: true, linea: true },
    { v: [`Amortización del anticipo${notaAnt}`, menos(imp.amort)] },
    { v: [`Retención en garantía${notaRet}`, menos(imp.ret)] },
    { v: ['Base imponible (certificación deducidas retenciones)', eur(imp.base)], negrita: true },
    { v: [isp ? 'IVA: inversión del sujeto pasivo (art. 84.Uno.2.f LIVA), lo declara el cliente' : `IVA ${pct(imp.tipo)}`, eur(imp.cuota)] },
  ];
  rejilla([{ t: 'Concepto', w: 135 }, { t: 'Importe', w: 45, der: true }], res, { despues: 0 });
  salto(12);
  doc.setFillColor(...AMARILLO); raya(0.3, NEGRO); doc.rect(X1 - 80, y + 1.5, 80, 8, 'FD');
  fuente('bold', 10); doc.text('TOTAL', X1 - 77, y + 7); doc.text(t(eur(imp.total)), X1 - 2, y + 7, { align: 'right' });
  y += 12;
  const nota = imp.fuente === 'factura' ? (d.rectificativas || []).length ? 'IVA según la factura y sus rectificativas.' : 'Importes según la factura emitida.'
    : imp.fuente === 'calculo' ? 'Pendiente de facturar: anticipo, garantía e IVA según las condiciones de la obra.'
    : imp.fuente === 'sin_condiciones' ? 'Pendiente de facturar: la obra no tiene condiciones de facturación (sin anticipo ni garantía; IVA por defecto).' : '';
  if (nota) { fuente('normal', 7, SECUND); doc.text(t(nota), X0, y); y += 4; }
  if (c.nota) { fuente('normal', 7, SECUND); const l = doc.splitTextToSize(t('Nota: ' + c.nota), W); salto(l.length * 3 + 2); doc.text(l, X0, y); y += l.length * 3 + 2; }

  // 5. Certificación y firmas
  salto(36);
  y += 1;
  fuente('normal', 8);
  const txt = `La Dirección Facultativa CERTIFICA que el importe de la presente certificación nº ${c.numero} de la obra ${d.obra.codigo} asciende a ${eur(imp.actual)}`
    + ` y que, deducidos el anticipo y la retención en garantía, el importe a abonar es de ${eur(imp.base)} más IVA, conforme al contrato.`;
  const l = doc.splitTextToSize(t(txt), W); doc.text(l, X0, y + 3); y += l.length * 3.6 + 2;
  const fw = (W - 8) / 3;
  ['La Dirección Facultativa', 'El contratista · BENSOL', 'Conforme, la Propiedad'].forEach((s, i) => {
    const x = X0 + i * (fw + 4);
    raya(0.2, REJILLA); doc.rect(x, y, fw, 24);
    fuente('bold', 7.5, SECUND); doc.text(t(s), x + 2, y + 4);
    fuente('normal', 7, SECUND); doc.text('Fdo.:', x + 2, y + 19); doc.text('Fecha:', x + 2, y + 22.5);
  });

  // Pie y paginación en todas las páginas
  const total = doc.getNumberOfPages();
  for (let p = 1; p <= total; p++) {
    doc.setPage(p);
    fuente('normal', 8); doc.text(`Pág. ${p} / ${total}`, 148, 27.9);
    raya(0.2, REJILLA); doc.line(X0, 279, X1, 279);
    fuente('normal', 6.3, SECUND); doc.text(t(EMPRESA), 105, 282.5, { align: 'center' });
    doc.text(doc.splitTextToSize(t(RGPD), W), 105, 285.5, { align: 'center' });
  }
  return doc;
}

export const nombrePdfCert = (c, codigo) => `${String(c.fecha || '').slice(2, 10).replace(/-/g, '')} ${codigo} Certificacion ${c.numero}.pdf`;   // sin acentos: Chrome descarta nombres no ASCII en algunos casos
