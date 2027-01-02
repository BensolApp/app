-- Revierte etapa237_obra_medicion. Se niega si hay partes, fotos o personas en el espacio: antes, decidir qué se hace con ellos.
set local lock_timeout = '5s';
do $$
begin
  if exists (select 1 from public.med_partes) or exists (select 1 from storage.objects where bucket_id = 'medicion')
     or exists (select 1 from public.empleados where marca::text = 'TUCUMAN') then
    raise exception 'etapa237_down: hay partes, fotos o personas en el espacio TUCUMAN. No se revierte nada.';
  end if;
end $$;
drop policy med_jefe_obra_solo on storage.objects;
drop policy med_jefe_obra_solo on public.empleados;
drop policy medicion_ver on storage.objects;
drop policy medicion_alta on storage.objects;
drop policy medicion_baja on storage.objects;
select set_config('storage.allow_delete_query', 'true', true);
delete from storage.buckets where id = 'medicion';
do $$
declare t text;
begin
  for t in select tablename from pg_policies where schemaname = 'public' and policyname = 'med_jefe_obra_no' loop
    execute format('drop policy med_jefe_obra_no on public.%I', t);
  end loop;
end $$;
drop function public.med_importar(uuid, jsonb, text, boolean);
drop function public.med_guardar_parte(jsonb);
drop function public.entrada_por_nombre(text);
drop view public.v_med_hoy, public.v_med_dias_sin_parte, public.v_med_avance;
drop table public.med_importaciones, public.med_obra_jefes, public.med_parte_ediciones, public.med_parte_fotos, public.med_parte_lineas, public.med_partes,
  public.med_partida_precios, public.med_partidas, public.med_obras;
drop function private.med_foto_rastro();
drop function private.med_parte_json(uuid);
drop function private.med_foto_editable(text);
drop function private.med_parte_editable(uuid);
drop function private.med_companeros();
drop function private.med_mis_obras();
create or replace function public.lista_login(p_marca text default 'BENSOL'::text)
 returns table(id uuid, nombre text, rol text, avatar_emoji text)
 language sql stable security definer set search_path to 'public'
as $function$
  select e.id, e.nombre, e.rol, e.avatar_emoji from public.empleados e
  where e.activo is not false and e.rol <> 'admin' and e.marca = p_marca order by e.nombre
$function$;
delete from public.usuario_marcas where marca::text = 'TUCUMAN';
alter table public.usuario_marcas drop constraint usuario_marcas_espacio;
alter table public.empleados drop constraint empleados_jefe_obra_espacio;
alter table public.empleados drop constraint empleados_rol_check;
alter table public.empleados add constraint empleados_rol_check
  check (rol = any (array['operario', 'jefe', 'admin', 'presupuestos', 'colaborador']));
-- auditoria puede conservar rastro con esta marca (alta de accesos): pasa a BENSOL para poder cerrar el dominio.
alter table public.auditoria disable trigger user;
update public.auditoria set marca = 'BENSOL' where marca::text = 'TUCUMAN';
alter table public.auditoria enable trigger user;
alter domain public.marca_t drop constraint marca_t_check;
alter domain public.marca_t add constraint marca_t_check check (value = any (array['BENSOL', 'MARES', 'PIONEROS', 'VERA']));
