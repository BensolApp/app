-- etapa190_proteger_admin
-- R8 (BEN-SIS-MEM-015), revisión de permisos. Ajustes › Usuarios y permisos cambia el rol con
-- empleados.update({ rol }) y comprueba en pantalla que nadie se quita la administración ni deja la
-- empresa sin administrador. Esto lo lleva también a la base, para cualquier cliente (app, panel, SQL):
--  (a) un usuario no puede quitarse su propio rol de Administración (ni darse de baja, ni cambiarse
--      de marca, ni borrarse) mientras es administrador activo;
--  (b) ninguna marca se queda sin al menos un administrador activo con acceso (rol 'admin', activo,
--      sin fecha de baja y con user_id).
-- Solo actúa cuando la fila ANTES era un administrador activo con acceso y DESPUÉS deja de serlo en esa
-- marca. Altas (INSERT), bajas y cambios de cualquier otra persona no se tocan. El disparador d11
-- (AFTER, copia el rol a usuario_marcas) y el de escalada (BEFORE, rol/activo solo Administración) siguen igual.
-- pg_advisory_xact_lock por marca: dos cambios a la vez sobre administradores de la misma marca se
-- hacen uno tras otro, y el segundo cuenta ya con lo que confirmó el primero (READ COMMITTED: cada
-- consulta del disparador ve lo confirmado antes de ella).
-- Sin auth.uid() (service_role, postgres) no aplica (a), sí (b).
-- Vuelta atrás: etapa190_proteger_admin_down.sql. Prueba: etapa190_proteger_admin_prueba.sql (rollback).
create or replace function private.empleados_proteger_admin()
 returns trigger
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare
  v_era boolean := old.rol = 'admin' and old.activo is not false and old.fecha_baja is null and old.user_id is not null;
  v_sigue boolean := tg_op = 'UPDATE' and new.rol = 'admin' and new.activo is not false and new.fecha_baja is null
                     and new.user_id is not null and new.marca = old.marca;
begin
  if v_era and not v_sigue then
    if old.user_id = auth.uid() then
      raise exception 'No puedes quitarte la administración a ti mismo. Si hace falta, que lo haga otro administrador.';
    end if;
    perform pg_advisory_xact_lock(hashtext('empleados_admin:' || old.marca::text));
    if not exists (select 1 from public.empleados e
                    where e.marca = old.marca and e.id <> old.id and e.rol = 'admin'
                      and e.activo is not false and e.fecha_baja is null and e.user_id is not null) then
      raise exception '% se quedaría sin ningún administrador. Nombra antes a otra persona.', old.marca;
    end if;
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end $function$;

revoke all on function private.empleados_proteger_admin() from public, anon, authenticated;

drop trigger if exists trg_empleados_proteger_admin on public.empleados;
create trigger trg_empleados_proteger_admin
  before update or delete on public.empleados
  for each row execute function private.empleados_proteger_admin();
