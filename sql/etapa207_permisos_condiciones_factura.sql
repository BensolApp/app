-- etapa207 · obra_condiciones_factura: authenticated solo select/insert/update (quita los privilegios por defecto:
-- TRUNCATE se salta RLS). Bajada: no hace falta (solo restringe).
revoke delete, truncate, trigger, references on public.obra_condiciones_factura from authenticated;
