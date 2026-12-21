-- etapa196_crm_entrada_down
-- Vuelta atrás de etapa196_crm_entrada.sql: quita la entrada externa (public/private.crm_entrada), los disparadores de
-- crm_exclusiones y public.crm_crear_presupuesto. No borra datos: las oportunidades, actividades, presupuestos y bajas
-- ya creados se conservan. Antes, quitar la Edge crm-entrada (o dejará de funcionar con error 500).
drop function if exists public.crm_crear_presupuesto(uuid);
drop trigger if exists crm_exclusion_despues on public.crm_exclusiones;
drop trigger if exists crm_exclusion_antes on public.crm_exclusiones;
drop function if exists private.crm_exclusion_despues();
drop function if exists private.crm_exclusion_antes();
drop function if exists public.crm_entrada(jsonb);
drop function if exists private.crm_entrada(jsonb);
