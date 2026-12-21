-- etapa211_cuadrilla_hoy (S8 · «Fichar a toda la cuadrilla», MEM-021)
-- Qué hace: función public.cuadrilla_hoy(p_obra) para el jefe de obra: devuelve quién forma
--   la cuadrilla de esa obra HOY, para fichar a todos en un toque (la app enseña la lista con
--   casillas y cada fichaje entra en la cola local con su id).
--   Criterio (el más fiable primero):
--     1) 'plan': personas planificadas hoy en esa obra (planificacion, fecha = hoy en Madrid);
--     2) 'ultimo_dia': si no hay plan, quienes ficharon en esa obra el último día anterior a hoy
--        con fichajes en ella (fichajes.obra_id lo pone el servidor: geo, plan o asignación).
--   Solo empleados activos de la misma marca que la obra (BENSOL y Marès no se mezclan).
-- Seguridad: SECURITY DEFINER (el jefe no ve la planificación de otros por RLS), con guarda:
--   solo es_jefe() o es_admin(), que vea la obra (ve_obra) y de una marca suya. Devuelve solo
--   id y nombre. EXECUTE solo para authenticated (anon y public, revocado).
-- Bajada: etapa211_cuadrilla_hoy_down.sql
create or replace function public.cuadrilla_hoy(p_obra uuid)
returns table (empleado_id uuid, nombre text, origen text)
language plpgsql stable security definer
set search_path = public
as $$
declare
  v_hoy date := (now() at time zone 'Europe/Madrid')::date;
  v_marca text := private.marca_obra(p_obra);
  v_dia date;
begin
  if p_obra is null or not (public.es_jefe() or public.es_admin()) or not public.ve_obra(p_obra)
     or v_marca is null or not (v_marca = any (private.marcas_usuario())) then
    raise exception 'No autorizado' using errcode = '42501';
  end if;
  if exists (select 1 from public.planificacion p where p.obra_id = p_obra and p.fecha = v_hoy) then
    return query
      select distinct e.id, e.nombre::text, 'plan'::text
        from public.planificacion p join public.empleados e on e.id = p.empleado_id
       where p.obra_id = p_obra and p.fecha = v_hoy and coalesce(e.activo, true)
         and private.marca_empleado(e.id) = v_marca;
    return;
  end if;
  select max((f.entrada at time zone 'Europe/Madrid')::date) into v_dia
    from public.fichajes f
   where f.obra_id = p_obra and f.entrada < (v_hoy::timestamp at time zone 'Europe/Madrid')
     and f.entrada > now() - interval '30 days';
  if v_dia is null then return; end if;
  return query
    select distinct e.id, e.nombre::text, 'ultimo_dia'::text
      from public.fichajes f join public.empleados e on e.id = f.empleado_id
     where f.obra_id = p_obra and (f.entrada at time zone 'Europe/Madrid')::date = v_dia
       and coalesce(e.activo, true) and private.marca_empleado(e.id) = v_marca;
end $$;
revoke all on function public.cuadrilla_hoy(uuid) from public, anon;
grant execute on function public.cuadrilla_hoy(uuid) to authenticated;
comment on function public.cuadrilla_hoy(uuid) is 'Cuadrilla de hoy de una obra (plan de hoy; si no, quienes ficharon el último día en ella). etapa211.';
