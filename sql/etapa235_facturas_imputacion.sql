-- Etapa 235 · Facturas recibidas: la app puede guardar la imputación, el motivo, la categoría y la copia de Drive por obra
-- Aplicada el 26/12/2026
grant update (imputacion, motivo_general, categoria, drive_obra_id, drive_obra_url)
  on public.facturas_recibidas to authenticated;
