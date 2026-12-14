-- etapa153_d3_registro_jornada (BEN-SIS-MEM-002 · D3.3, E18 · RD-ley 8/2019, art. 34.9 ET)
-- Qué hace:
--   v_registro_jornada (security_invoker): un tramo por fichaje con trabajador, día, entrada/salida,
--     minutos reales y computables (mismo cálculo que v_presencia_diaria), obra, estado y las
--     correcciones (validar, rechazar, horas, anular, corregir) con su motivo, autor y fecha.
--   Conservación 4 años: se quita la política fichajes_delete (nadie borra desde la app) y un trigger
--     impide borrar fichajes de menos de 4 años (también con service_role). En su lugar:
--   anular_fichaje(p_id, p_motivo): jefe o Administración; deja 0 minutos computables con motivo y
--     rastro en fichaje_validaciones (accion 'anular'). El fichaje sigue en el registro.
--   Rastro de correcciones: trigger que apunta en fichaje_validaciones (accion 'corregir') cada cambio
--     de entrada, salida u obra de un fichaje ya cerrado, con quién y cuándo.
-- Permisos: la vista hereda RLS de fichajes (jefe/admin todo; cada trabajador lo suyo) y de
--   fichaje_validaciones (solo admin ve las correcciones). anon sin acceso.
-- Verificación: Σ minutos_computables del mes = Σ minutos_presencia de v_presencia_diaria;
--   delete from fichajes como authenticated → 0 filas; como service_role (< 4 años) → error.
-- DOWN:
--   drop trigger if exists trg_fichajes_conservar on public.fichajes; drop function if exists public.fichajes_conservar();
--   drop trigger if exists trg_fichajes_z_rastro on public.fichajes; drop function if exists public.fichajes_rastro();
--   drop function if exists public.anular_fichaje(uuid, text); drop view if exists public.v_registro_jornada;
--   create policy fichajes_delete on public.fichajes for delete to authenticated using (es_jefe() and estado = 'ok');
--   alter table public.fichaje_validaciones drop constraint fichaje_validaciones_accion_check,
--     add constraint fichaje_validaciones_accion_check check (accion in ('validar','rechazar','confirmar_horas','ajustar_horas'));
--   (antes, borrar o reasignar las filas con accion 'anular' o 'corregir')

alter table public.fichaje_validaciones drop constraint fichaje_validaciones_accion_check,
  add constraint fichaje_validaciones_accion_check
  check (accion in ('validar','rechazar','confirmar_horas','ajustar_horas','anular','corregir'));

create or replace view public.v_registro_jornada with (security_invoker = true) as
select f.id fichaje_id, f.empleado_id, coalesce(e.nombre_completo, e.nombre) trabajador,
       (f.entrada at time zone 'Europe/Madrid')::date dia, f.entrada, f.salida,
       case when f.salida is not null then round(extract(epoch from (f.salida - f.entrada)) / 60.0)::int end minutos_reales,
       case when f.salida is not null then round(coalesce(f.horas_computables_min::numeric, extract(epoch from (f.salida - f.entrada)) / 60.0))::int end minutos_computables,
       f.obra_id, o.numero obra_numero, coalesce(o.nombre, o.cliente) obra_nombre,
       f.estado, f.diferido, f.salida_diferida, f.fichado_por is not null and f.fichado_por <> f.empleado_id fichado_por_otro,
       exists (select 1 from public.fichaje_validaciones v where v.fichaje_id = f.id and v.accion = 'anular') anulado,
       (select string_agg(to_char(v.en at time zone 'Europe/Madrid', 'DD/MM/YYYY HH24:MI') || ' ' || v.accion
                          || coalesce(' (' || v.minutos || ' min)', '') || coalesce(': ' || v.comentario, '')
                          || coalesce(' · ' || coalesce(p.nombre_completo, p.nombre), ''), ' | ' order by v.en)
          from public.fichaje_validaciones v left join public.empleados p on p.id = v.por
         where v.fichaje_id = f.id) correcciones
  from public.fichajes f
  join public.empleados e on e.id = f.empleado_id
  left join public.obras o on o.id = f.obra_id;

revoke all on public.v_registro_jornada from anon;
grant select on public.v_registro_jornada to authenticated;

create or replace function public.anular_fichaje(p_id uuid, p_motivo text) returns public.fichajes
language plpgsql security definer set search_path = '' as $$
declare v_f public.fichajes; v_c text := nullif(btrim(coalesce(p_motivo, '')), '');
begin
  if not public.es_jefe() then raise exception 'Solo el encargado o Administración anulan fichajes.' using errcode = '42501'; end if;
  if v_c is null or length(v_c) < 3 then raise exception 'Para anular hay que escribir el motivo.'; end if;
  select * into v_f from public.fichajes where id = p_id for update;
  if not found then raise exception 'Fichaje no encontrado.'; end if;
  if v_f.salida is null then raise exception 'El fichaje sigue abierto: corrígelo con su salida y después anúlalo.'; end if;
  if exists (select 1 from public.fichaje_validaciones where fichaje_id = p_id and accion = 'anular') then
    raise exception 'Ese fichaje ya está anulado.';
  end if;
  perform set_config('bensol.validando', '1', true);
  update public.fichajes set horas_computables_min = 0, horas_revisadas_en = now(), horas_revisadas_por = public.empleado_id_actual()
   where id = p_id returning * into v_f;
  perform set_config('bensol.validando', '', true);
  insert into public.fichaje_validaciones (fichaje_id, accion, comentario, minutos, estado_antes, por, por_user_id)
  values (p_id, 'anular', v_c, 0, v_f.estado, public.empleado_id_actual(), auth.uid());
  return v_f;
end $$;
revoke all on function public.anular_fichaje(uuid, text) from public, anon;
grant execute on function public.anular_fichaje(uuid, text) to authenticated;

create or replace function public.fichajes_rastro() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_t text := '';
  h constant text := 'DD/MM HH24:MI';
begin
  if old.salida is null then return null; end if;   -- cerrar la jornada no es una corrección
  if new.entrada is distinct from old.entrada then
    v_t := v_t || 'entrada ' || to_char(old.entrada at time zone 'Europe/Madrid', h) || ' → ' || to_char(new.entrada at time zone 'Europe/Madrid', h) || '; ';
  end if;
  if new.salida is distinct from old.salida then
    v_t := v_t || 'salida ' || coalesce(to_char(old.salida at time zone 'Europe/Madrid', h), '—') || ' → ' || coalesce(to_char(new.salida at time zone 'Europe/Madrid', h), '—') || '; ';
  end if;
  if new.obra_id is distinct from old.obra_id then v_t := v_t || 'obra cambiada; '; end if;
  if v_t = '' then return null; end if;
  insert into public.fichaje_validaciones (fichaje_id, accion, comentario, estado_antes, por, por_user_id)
  values (new.id, 'corregir', left(rtrim(v_t, '; '), 500), old.estado, public.empleado_id_actual(), auth.uid());
  return null;
end $$;
revoke all on function public.fichajes_rastro() from public, anon;
create trigger trg_fichajes_z_rastro after update of entrada, salida, obra_id on public.fichajes
  for each row execute function public.fichajes_rastro();

create or replace function public.fichajes_conservar() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  if old.entrada > now() - interval '4 years' then
    raise exception 'Los fichajes se conservan 4 años (art. 34.9 ET): anúlalo con motivo en lugar de borrarlo.' using errcode = '42501';
  end if;
  return old;
end $$;
revoke all on function public.fichajes_conservar() from public, anon;
create trigger trg_fichajes_conservar before delete on public.fichajes
  for each row execute function public.fichajes_conservar();

drop policy if exists fichajes_delete on public.fichajes;
