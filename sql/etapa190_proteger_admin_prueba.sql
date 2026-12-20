-- etapa190_proteger_admin_prueba: prueba de etapa190 SIN dejar rastro. Todo va en una transacción:
-- aplica el disparador, crea usuarios y empleados ficticios «PRUEBA etapa190» en la marca VERA (hoy sin
-- empleados; nada de BENSOL ni de Marès), comprueba y lo deshace todo. Ejecutar entero (SQL editor o
-- execute_sql) como postgres. Si algo falla sale «FALLO …»; si todo pasa, acaba con el error
-- PRUEBA_OK_TODO (que también deshace la transacción).
begin;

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

do $prueba$
declare u1 uuid := gen_random_uuid(); u2 uuid := gen_random_uuid(); u3 uuid := gen_random_uuid();
  a uuid; b uuid; c uuid; d uuid; k int; err text;
  fallo_esperado text;
begin
  if exists (select 1 from public.empleados where marca = 'VERA') then raise exception 'FALLO 0: VERA ya tiene empleados; elegir otra marca'; end if;
  insert into auth.users (id, email, aud, role) values
    (u1, 'prueba190-a@example.invalid', 'authenticated', 'authenticated'),
    (u2, 'prueba190-b@example.invalid', 'authenticated', 'authenticated'),
    (u3, 'prueba190-c@example.invalid', 'authenticated', 'authenticated');

  -- 1 · altas normales (y d11 copia el rol a usuario_marcas)
  insert into public.empleados (nombre, rol, marca, user_id) values ('PRUEBA etapa190 A', 'admin', 'VERA', u1) returning id into a;
  insert into public.empleados (nombre, rol, marca, user_id) values ('PRUEBA etapa190 B', 'admin', 'VERA', u2) returning id into b;
  insert into public.empleados (nombre, rol, marca, user_id) values ('PRUEBA etapa190 C', 'operario', 'VERA', u3) returning id into c;
  insert into public.empleados (nombre, rol, marca) values ('PRUEBA etapa190 D', 'operario', 'VERA') returning id into d;
  select count(*) into k from public.usuario_marcas where marca = 'VERA' and user_id in (u1, u2, u3);
  if k <> 3 then raise exception 'FALLO 1: d11 no copió las marcas (%)', k; end if;
  raise notice 'OK 1: altas normales y d11';

  -- como A (administrador de VERA)
  perform set_config('request.jwt.claims', json_build_object('sub', u1, 'role', 'authenticated')::text, true);

  -- 2 · quitarse a sí mismo: rol, baja, marca y borrado
  foreach fallo_esperado in array array['rol', 'activo', 'fecha_baja', 'marca', 'borrar'] loop
    begin
      if fallo_esperado = 'rol' then update public.empleados set rol = 'jefe' where id = a;
      elsif fallo_esperado = 'activo' then update public.empleados set activo = false where id = a;
      elsif fallo_esperado = 'fecha_baja' then update public.empleados set fecha_baja = current_date where id = a;
      elsif fallo_esperado = 'marca' then update public.empleados set marca = 'PIONEROS' where id = a;
      else delete from public.empleados where id = a; end if;
      raise exception 'FALLO 2: se dejó quitarse la administración (%)', fallo_esperado;
    exception when raise_exception then
      get stacked diagnostics err = message_text;
      if err not like 'No puedes quitarte la administración a ti mismo%' then raise exception '%', err; end if;
    end;
  end loop;
  raise notice 'OK 2: nadie se quita su propia administración';

  -- 3 · A cambia a B (queda A): se permite y d11 copia el rol
  update public.empleados set rol = 'jefe' where id = b;
  if (select rol from public.usuario_marcas where user_id = u2 and marca = 'VERA') <> 'jefe' then raise exception 'FALLO 3: d11 no copió el rol'; end if;
  raise notice 'OK 3: cambiar a otro administrador, con otro que queda';

  -- 4 · cambios que no son de administración: igual que antes
  update public.empleados set activo = false, fecha_baja = current_date where id = c;
  update public.empleados set nombre = 'PRUEBA etapa190 A2' where id = a;
  update public.empleados set rol = 'admin' where id = a;   -- sigue siendo admin: no cambia nada
  delete from public.empleados where id = d;
  raise notice 'OK 4: bajas, borrados y cambios normales';

  -- 5 · sin sesión (service_role / postgres): no aplica (a), sí (b): A es el último administrador de VERA
  perform set_config('request.jwt.claims', '', true);
  foreach fallo_esperado in array array['rol', 'borrar', 'user_id'] loop
    begin
      if fallo_esperado = 'rol' then update public.empleados set rol = 'jefe' where id = a;
      elsif fallo_esperado = 'user_id' then update public.empleados set user_id = null where id = a;
      else delete from public.empleados where id = a; end if;
      raise exception 'FALLO 5: VERA se quedó sin administrador (%)', fallo_esperado;
    exception when raise_exception then
      get stacked diagnostics err = message_text;
      if err <> 'VERA se quedaría sin ningún administrador. Nombra antes a otra persona.' then raise exception '%', err; end if;
    end;
  end loop;
  raise notice 'OK 5: la marca nunca se queda sin administrador';

  -- 6 · con dos administradores, sin sesión, se puede quitar uno
  update public.empleados set rol = 'admin' where id = b;
  update public.empleados set rol = 'jefe' where id = a;
  if (select rol from public.empleados where id = a) <> 'jefe' then raise exception 'FALLO 6'; end if;
  raise notice 'OK 6: con otro administrador, sí';

  -- 7 · BENSOL sigue con al menos un administrador activo
  if not exists (select 1 from public.empleados where marca = 'BENSOL' and rol = 'admin' and activo is not false and fecha_baja is null and user_id is not null) then
    raise exception 'FALLO 7: BENSOL no tiene administrador activo';
  end if;
  raise exception 'PRUEBA_OK_TODO';
end
$prueba$;

rollback;
