-- =============================================================================
-- etapa124_facturas_imap
--
-- QUÉ HACE (aditiva; no cambia nada de lo que ya existe):
--   Crea el ajuste `facturas_correo_buzones` (vacío): direcciones de los buzones
--   IMAP (p. ej. Hostalia) que lee la Edge Function `facturas-correo` además de
--   los de Gmail, separadas por comas. La posición 1, 2, 3 corresponde a los
--   secretos IMAP_PASS_1, IMAP_PASS_2, IMAP_PASS_3 (servidor en IMAP_HOST y,
--   opcional, IMAP_PORT; 993 por defecto). Las direcciones se rellenan desde
--   Supabase, nunca en este repositorio. Vacío = IMAP desactivado.
--   (Marès, si llega a usarlo: clave `facturas_correo_buzones_mares` y
--   secretos MARES_IMAP_*.)
--   `facturas_correo_query` no se usa con IMAP (solo con Gmail).
--
-- REVERTIR:
--   delete from public.ajustes where clave = 'facturas_correo_buzones';
-- =============================================================================

insert into public.ajustes (clave, valor) values ('facturas_correo_buzones', '') on conflict (clave) do nothing;
