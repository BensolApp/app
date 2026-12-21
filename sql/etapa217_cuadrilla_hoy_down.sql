-- Bajada de etapa217: quita la función. La app oculta el botón «Fichar a toda la cuadrilla»
-- si la función no existe (cae a la lista completa del equipo, sin marcar).
drop function if exists public.cuadrilla_hoy(uuid);
