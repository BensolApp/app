// Prueba del PDF de la certificación emitida (MEM-023): importes (regla S7) y documento. Datos ficticios.
// Uso: node tests/calculo/cert-pdf.test.mjs [raíz de la app]   (solo Node; no usa navegador ni servidor)
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const RAIZ = path.resolve(process.argv[2] || path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..'));
const { jsPDF } = createRequire(path.join(RAIZ, 'x.js'))('./vendor/jspdf.umd.min.js');
const { pdfCertificacion, importesCert, nombrePdfCert } = await import(pathToFileURL(path.join(RAIZ, 'admin/src/cert-pdf.js')).href);
let fallos = 0;
const ok = (cond, msg) => { console.log((cond ? 'OK   ' : 'FALLO') + ' ' + msg); if (!cond) fallos++; };
const igual = (a, b) => Math.abs(a - b) < 0.005;

// Obra ficticia: anticipo 50.000 (40 %), garantía 5 % a origen, IVA 10 %
const c = { id: 'c3', numero: 3, fecha: '2026-11-30', importe_origen: 120000, importe_anterior: 100000, importe_actual: 20000, coef_adjudicacion: 1, retencion_pct: 0 };
const k = { condiciones: true, amortizacion: 8000, retencion: 1000, base: 11000, tipo_iva: 10, cuota: 1100, regimen: 'ordinario', anticipo_pct: 40, anticipo_importe: 50000, anticipo_amortizado: 40000, retencion_pct: 5, retenido_antes: 5000 };

// 1. Sin factura: el cálculo de la base
let i = importesCert(c, null, [], k);
ok(i.fuente === 'calculo' && igual(i.base, 11000) && igual(i.total, 12100), 'sin factura: cálculo de las condiciones (base 11.000, total 12.100)');
ok(igual(i.amortizado_total, 48000) && igual(i.anticipo_pendiente, 2000) && igual(i.retenido_total, 6000), 'acumulados: anticipo 48.000 (pendiente 2.000), retenido 6.000');

// 2. Factura con desglose: manda la factura (aunque se ajustara a mano)
const f = { id: 'f3', serie: 'A', numero: '7', fecha: '2026-12-01', base: 11500, tipo_iva: 10, cuota_iva: 1150, amortizacion_anticipo: 7500, retencion_garantia: 1000, clave_operacion: '01', estado: 'emitida' };
i = importesCert(c, f, [], k);
ok(i.fuente === 'factura' && igual(i.amort, 7500) && igual(i.base, 11500) && igual(i.total, 12650), 'factura con desglose: amortización 7.500, base 11.500, total 12.650');

// 3. Factura antigua sin desglose + rectificativa de tipo 21 % → 10 %
const fv = { ...f, base: 12000, tipo_iva: 21, cuota_iva: 2520, amortizacion_anticipo: null, retencion_garantia: 0 };
const rect = [{ id: 'r1', rectifica_id: 'f3', fecha: '2026-12-10', base: 0, tipo_iva: 10, cuota_iva: -1320, estado: 'emitida' }];
i = importesCert(c, fv, rect, k);
ok(igual(i.amort, 8000) && igual(i.ret, 0) && igual(i.cuota, 1200) && i.tipo === 10 && igual(i.total, 13200), 'factura antigua: amortización = actual − base, IVA corregido por la rectificativa (10 %, 1.200)');

// 3b. Regularización negativa con inversión del sujeto pasivo: se reconoce por el texto de la clave R1
i = importesCert({ ...c, importe_actual: -2000 }, { ...f, base: -1100, tipo_iva: 0, cuota_iva: 0, amortizacion_anticipo: -800, retencion_garantia: -100, clave_operacion: 'R1 · cert. 3 · inversión del sujeto pasivo' }, [], k);
ok(i.regimen === 'isp' && igual(i.total, -1100), 'rectificativa R1 con ISP: régimen ISP, total −1.100');
ok(importesCert(c, null, [], { ...k, condiciones: false }).fuente === 'sin_condiciones', 'obra sin condiciones: se avisa en el PDF');

// 4. Documento con partidas: dos capítulos, salto de página y paginación
const filas = [];
const total = { imp_mes: 0, imp_origen: 0 };
for (const cap of ['01 Demoliciones', '02 Estructura']) {
  const sub = { _tipo: 'sub', resumen: 'Total ' + cap, imp_mes: 0, imp_origen: 0 };
  filas.push({ _tipo: 'cap', resumen: cap });
  for (let n = 1; n <= 40; n++) {
    const r = { codigo: `${cap.slice(0, 2)}.${n}`, resumen: 'Partida de prueba con una descripción larga que ocupa dos líneas en la columna', unidad: 'm2', precio: 10, ant: 2, cant: 3, mes: 1, imp_mes: 10, imp_origen: 30 };
    filas.push(r); sub.imp_mes += 10; sub.imp_origen += 30;
  }
  filas.push(sub); total.imp_mes += sub.imp_mes; total.imp_origen += sub.imp_origen;
}
const doc = pdfCertificacion(jsPDF, { c, calculo: k, factura: null, rectificativas: [], hoja: { filas, total }, logo: null, venta: { venta_contrato: 150000, venta_vigente: 150000 },
  obra: { codigo: 'OB-999', nombre: 'Obra de prueba', direccion: 'Calle Falsa 1' }, cliente: { nombre: 'Cliente de prueba', nif: '00000000T' } });
const paginas = doc.getNumberOfPages();
const txt = doc.output();
ok(paginas >= 2, `salta de página con 80 partidas (${paginas} páginas)`);
ok(txt.includes(`Pág. ${paginas} / ${paginas}`) && txt.includes('Pág. 1 / ' + paginas), 'paginación «Pág. n / N» en todas las páginas');
ok(txt.includes('BENSOL 01-111-F001') && txt.includes('TOTAL'), 'código del documento y caja de TOTAL');
ok(txt.includes('12.100,00') && txt.includes('11.000,00') && txt.includes('2.400,00'), 'cifras: total 12.100, base 11.000, total de partidas a origen 2.400');
ok(!/ 0 0 0 rg\s[^\n]*re\s*f/.test(txt), 'sin rellenos negros');
ok(nombrePdfCert(c, 'OB-999') === '261130 OB-999 Certificacion 3.pdf', 'nombre del archivo (AAMMDD código)');

console.log(fallos ? `\n${fallos} FALLOS` : '\nTodo OK');
process.exit(fallos ? 1 : 0);
