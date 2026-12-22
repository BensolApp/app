// Estado de una partida en palabras (ficha de obra): tres cosas distintas que no se mezclan.
// · Precio: el importe o «Sin precio» (undefined = quien mira no ve costes: «—»).
// · Certificado (obra_partidas.certificado_estado): null no se enseña.
// · Aprobación escrita: solo AD y PC. Una descartada ya no espera nada.
// Aquí no se calcula ni la venta ni el margen: salen del servidor. Módulo puro (se prueba con node --test).
import { eur } from './util.js';

const n = (x) => (x == null || x === '' ? null : Number(x));
const r2 = (x) => Math.round(x * 100) / 100;
export const importe = (p) => (n(p.medicion) != null && n(p.precio) != null ? r2(n(p.medicion) * n(p.precio)) : null);
export const descartada = (p) => p.certificado_estado === 'descartada';
export const pendiente = (p) => p.clase !== 'contrato' && !p.aprobado && !descartada(p);

export const precioTxt = (p) => (p.precio === undefined ? '—' : n(p.precio) == null ? 'Sin precio' : eur(p.precio));
const CERTIFICADO = { sin_certificar: ['av', 'Sin certificar'], certificada: ['in', 'Certificada, sin cobrar'], pagada: ['ok', 'Certificada y pagada'], descartada: ['gr', 'Descartada'] };
export const certificadoTxt = (p) => CERTIFICADO[p.certificado_estado] || null;   // [tono, texto]
export const aprobacionTxt = (p) => (p.clase === 'contrato' ? null : p.aprobado ? ['ok', 'Aprobada'] : descartada(p) ? null : ['av', 'Falta aprobación escrita']);

// El servidor cuenta las descartadas como «sin importe» y como pendientes de aprobar: en pantalla se quitan.
// m: fila con partidas_sin_importe y pendiente_aprobar (v_obra_margen u obra_venta); desc: descartadas de esa obra, con precio.
export const sinDescartadas = (m, desc) => {
  if (!m || !desc.length) return m;
  const r = { ...m };
  if (m.partidas_sin_importe != null) r.partidas_sin_importe = Math.max(0, Number(m.partidas_sin_importe) - desc.filter((p) => importe(p) == null).length);
  if (m.pendiente_aprobar != null) r.pendiente_aprobar = Math.max(0, r2(Number(m.pendiente_aprobar) - desc.filter((p) => p.clase !== 'contrato' && !p.aprobado).reduce((a, p) => a + (importe(p) || 0), 0)));
  return r;
};
