-- =============================================================================
-- etapa115_g2_baja_quita_acceso
-- YA APLICADA EN PRODUCCIÓN. Se guarda aquí como registro.
--
-- QUÉ HACE: un empleado dado de baja (activo = false) deja de tener rol e
-- identidad en las políticas (rol_actual() y empleado_id_actual() devuelven null).
--
-- CÓMO REVERTIR: quitar «and e.activo is not false» de ambas funciones.
-- =============================================================================

create or replace function public.rol_actual()
 returns text language sql stable security definer set search_path to 'public'
as $function$
  select e.rol from public.empleados e
   where e.user_id = auth.uid() and e.activo is not false
   limit 1
$function$;

create or replace function public.empleado_id_actual()
 returns uuid language sql stable security definer set search_path to 'public'
as $function$
  select e.id from public.empleados e
   where e.user_id = auth.uid() and e.activo is not false
   limit 1
$function$;
