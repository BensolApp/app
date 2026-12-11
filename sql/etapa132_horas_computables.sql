-- etapa132_horas_computables
-- APLICADA el 11-12-2026 (probada antes en Postgres local; totales de 30 días sin ajustes idénticos antes/después).
-- Qué hace: las horas computables que fija Administración en un fichaje
-- rechazado (etapa130, revisar_horas_fichaje: «Quitar / ajustar horas»)
-- descuentan en los totales. Donde exista horas_computables_min se usa ese
-- valor; si no, los minutos reales (salida − entrada), exactamente igual que
-- antes. Un rechazado sin ajuste sigue contando sus horas reales.
--   · v_presencia_diaria (la lee la app y la integración de horas).
--   · presencia_minutos_dia (la usan disponible_imputar_minutos y
--     proponer_imputaciones: tope de imputación).
-- La entrada y la salida reales no cambian (registro de jornada, art. 34.9 ET).
-- Mismas columnas, mismos permisos y security_invoker de antes.
--
-- Revertir: volver a crear las dos con la fórmula
--   round(sum(extract(epoch from (salida - entrada)) / 60.0))::int
-- (texto anterior al final del archivo).

create or replace view public.v_presencia_diaria
with (security_invoker = true) as
 select empleado_id,
    ((entrada at time zone 'Europe/Madrid'::text))::date as fecha,
    (round(sum(coalesce(horas_computables_min::numeric, extract(epoch from (salida - entrada)) / 60.0))))::integer as minutos_presencia,
    count(*) filter (where (salida is null)) as fichajes_abiertos
   from public.fichajes f
  where (salida is not null)
  group by empleado_id, (((entrada at time zone 'Europe/Madrid'::text))::date);

create or replace function public.presencia_minutos_dia(p_empleado uuid, p_fecha date)
returns integer
language sql
stable security definer
set search_path to 'public'
as $function$
  select coalesce(round(sum(coalesce(f.horas_computables_min::numeric, extract(epoch from (f.salida - f.entrada)) / 60.0)))::int, 0)
    from public.fichajes f
   where f.empleado_id = p_empleado
     and f.salida is not null
     and (f.entrada at time zone 'Europe/Madrid')::date = p_fecha
$function$;

-- Texto anterior:
--   v_presencia_diaria: ... (round(sum((extract(epoch from (salida - entrada)) / 60.0))))::integer as minutos_presencia ...
--   presencia_minutos_dia: select coalesce(round(sum(extract(epoch from (f.salida - f.entrada)) / 60.0))::int, 0) ...
