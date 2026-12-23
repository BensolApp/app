// Filtro previo a presupuesto (BEN-COM-FI-001): cinco preguntas por obra. true = sí, false = no, null = sin preguntar.
export const PREGUNTAS = [
  ['filtro_dinero', 'Dinero', '¿Tiene ya el presupuesto o la financiación aprobados?', 'Cifra o banco concretos', '«Ya veremos», «depende de lo que salga»'],
  ['filtro_proyecto', 'Proyecto y licencia', '¿Hay proyecto? ¿La licencia está concedida o solicitada?', 'Proyecto y licencia concedida o solicitada', 'Solo una idea o un plano a mano'],
  ['filtro_fecha', 'Fecha', '¿Cuándo quiere empezar y cuándo tiene que estar acabado?', 'Mes concreto y un motivo', '«Cuando se pueda»'],
  ['filtro_decide', 'Quién decide', '¿Quién firma? ¿Puede estar en la visita?', 'Hablamos con quien firma', 'Intermediario sin acceso a la propiedad'],
  ['filtro_importe', 'Importe orientativo', '«Una obra así suele ir de … a … €/m² + IVA. ¿Le encaja?»', 'Le encaja o lo discute con una cifra propia', 'Se sorprende o evita contestar'],
];
// 4-5 síes, oferta completa; 2-3, estimación de una página; 0-1, volver a llamar en 2-3 meses. Sin las cinco, ''.
export const propuesta = (o) => {
  if (PREGUNTAS.some(([k]) => o[k] == null)) return '';
  const n = PREGUNTAS.filter(([k]) => o[k]).length;
  return n >= 4 ? 'oferta' : n >= 2 ? 'estimacion' : 'volver';
};
// Código de una etiqueta nueva: minúsculas sin tildes; si ya existe, con número detrás. No cambia al renombrarla.
export const codigoEtiqueta = (texto, usados = []) => {
  const base = String(texto).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 34) || 'etiqueta';
  let c = base;
  for (let i = 2; usados.includes(c); i++) c = `${base}_${i}`;
  return c;
};
