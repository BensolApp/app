// Mínimo de obra: aviso INTERNO del editor, no bloquea ni cambia importes. Las cifras vienen de presupuesto_parametros.
// Nunca pasa al PDF ni al total: el servidor no lo incluye en presupuesto_fachada_totales.
// Devuelve el mínimo que no se alcanza, o null si no hay nada que avisar.
export function minimoNoAlcanzado(base, nLineas, par, urgencia) {
  const v = par && (urgencia ? par.minimo_urgencia : par.minimo_obra);
  if (v == null || v === '' || !nLineas) return null;
  return Number(base) < Number(v) ? Number(v) : null;
}
