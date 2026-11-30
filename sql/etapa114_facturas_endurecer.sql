-- =============================================================================
-- etapa114_facturas_endurecer
--
-- QUÉ HACE: ajusta permisos de `facturas_recibidas`.
--   1. Las filas solo las crea la Edge Function `factura-recibida` (service
--      role): se retira INSERT a authenticated y se borra la política de insert.
--   2. UPDATE de authenticated solo en los campos que revisa la persona:
--      proveedor, cif, numero, fecha, base, iva, total, concepto, obra_id.
--      El resto (estado, rutas, Drive, marca, autor, datos de la IA…) solo lo
--      cambia la Edge Function. La política de update (quién y qué filas) no
--      cambia.
--   SELECT y DELETE quedan igual. `anon` sigue sin permisos.
--
-- CÓMO REVERTIR:
--   grant insert, update on public.facturas_recibidas to authenticated;
--   create policy facturas_recibidas_insert on public.facturas_recibidas
--     for insert to authenticated
--     with check (es_comercial() and creado_por = empleado_id_actual());
-- =============================================================================

revoke insert on public.facturas_recibidas from authenticated;
drop policy if exists facturas_recibidas_insert on public.facturas_recibidas;

revoke update on public.facturas_recibidas from authenticated;
grant update (proveedor, cif, numero, fecha, base, iva, total, concepto, obra_id)
  on public.facturas_recibidas to authenticated;
