-- etapa204_entrada_transicion_prueba
-- Prueba de etapa204 en una transacción que nunca se confirma: aplica la subida (copia literal) y comprueba:
-- empleado sin huella con la contraseña interna anterior → PIN malo 'mal', bueno 'ok', y en ese paso queda la huella
-- y la contraseña aleatoria; Administración nunca 'ok'; poner PIN quita los fallos de esa persona; sin permisos para
-- anon/authenticated. Después aplica la bajada (copia literal) y comprueba que vuelve 'sin_hash'.
-- Usuarios existentes (elegidos por rol); nada se confirma.
-- Resultado esperado: ERROR «PRUEBA_OK_TODO» (todo deshecho). Cualquier otro error = fallo.
begin;
create temp table _p204 (k text primary key, v text) on commit drop;
insert into _p204 select 'op', id::text from public.empleados where rol = 'operario' and activo and user_id is not null order by nombre limit 1;
insert into _p204 select 'op2', id::text from public.empleados where rol = 'operario' and activo and user_id is not null order by nombre offset 1 limit 1;
insert into _p204 select 'adm', id::text from public.empleados where rol = 'admin' and activo and user_id is not null limit 1;
delete from private.pin_empleado where empleado_id in (select v::uuid from _p204);
update auth.users set encrypted_password = extensions.crypt('4821bensol', extensions.gen_salt('bf'))
 where id = (select user_id from public.empleados where id = (select v::uuid from _p204 where k = 'op'));

-- ======== Subida (copia de etapa204_entrada_transicion.sql) ========
-- =============================================================================
-- etapa204 · Entrada: transición en el servidor
--
-- 1. entrar_pin_comprobar: si el empleado aún no tiene huella, compara con la
--    contraseña interna anterior directamente en la base (sin pasar por Auth,
--    así no gasta el token antirrobots) y, si coincide, guarda la huella y deja
--    la contraseña aleatoria en el mismo paso. Devuelve 'ok' | 'mal'.
-- 2. entrar_pin_guardar: al poner un PIN nuevo se quitan los fallos de entrada
--    de esa persona (Administración puede desbloquearla cambiándole el PIN).
--
-- Vuelta atrás: sql/etapa204_entrada_transicion_down.sql (deja etapa203).
-- =============================================================================

create or replace function public.entrar_pin_comprobar(p_empleado uuid, p_pin text)
returns text
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_hash text;
  v_pw   text;
begin
  if p_pin is null or p_pin !~ '^\d{4}$' then return 'mal'; end if;
  select h.hash into v_hash from private.pin_empleado h where h.empleado_id = p_empleado;
  if v_hash is not null then
    return case when extensions.crypt(p_pin, v_hash) = v_hash then 'ok' else 'mal' end;
  end if;
  -- Sin huella: vía anterior, comprobada aquí (nunca para Administración)
  select u.encrypted_password into v_pw
    from public.empleados e join auth.users u on u.id = e.user_id
   where e.id = p_empleado and e.rol <> 'admin';
  if v_pw is null or v_pw = '' or extensions.crypt(p_pin || 'bensol', v_pw) <> v_pw then return 'mal'; end if;
  perform public.entrar_pin_guardar(p_empleado, p_pin);
  return 'ok';
end $$;

create or replace function public.entrar_pin_guardar(p_empleado uuid, p_pin text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user  uuid;
  v_rol   text;
  v_email text;
  v_hash  text;
begin
  if p_pin is null or p_pin !~ '^\d{4}$' then
    raise exception 'El PIN son 4 números.';
  end if;
  select e.user_id, e.rol into v_user, v_rol from public.empleados e where e.id = p_empleado;
  if not found then raise exception 'Ese empleado no existe.'; end if;
  if v_rol = 'admin' then
    raise exception 'La cuenta de Administración no entra por PIN de servidor.';
  end if;

  v_hash := extensions.crypt(p_pin, extensions.gen_salt('bf', 10));
  if extensions.crypt(p_pin, v_hash) <> v_hash then
    raise exception 'No se pudo cifrar el PIN. No se ha cambiado nada.';
  end if;
  insert into private.pin_empleado (empleado_id, hash, actualizado_en)
  values (p_empleado, v_hash, now())
  on conflict (empleado_id) do update set hash = excluded.hash, actualizado_en = now();
  delete from public.login_intentos where empleado_id = p_empleado and not ok;

  if v_user is not null then
    select lower(u.email) into v_email from auth.users u where u.id = v_user;
    if coalesce(v_email, '') <> 'info@bensolic.es' then
      update auth.users
         set encrypted_password = extensions.crypt(encode(extensions.gen_random_bytes(32), 'base64'), extensions.gen_salt('bf')),
             updated_at = now()
       where id = v_user;
    end if;
  end if;
  return true;
end $$;

revoke all on function public.entrar_pin_comprobar(uuid, text) from public, anon, authenticated;
revoke all on function public.entrar_pin_guardar(uuid, text) from public, anon, authenticated;
grant execute on function public.entrar_pin_comprobar(uuid, text) to service_role;
grant execute on function public.entrar_pin_guardar(uuid, text) to service_role;

do $$ declare v_op uuid := (select v::uuid from _p204 where k = 'op'); v_pw text; begin
  if has_function_privilege('authenticated', 'public.entrar_pin_comprobar(uuid,text)', 'execute') or has_function_privilege('anon', 'public.entrar_pin_comprobar(uuid,text)', 'execute') then raise exception 'FALLO 1: abierta'; end if;
  if public.entrar_pin_comprobar(v_op, '4822') <> 'mal' then raise exception 'FALLO 2: PIN malo'; end if;
  if exists (select 1 from private.pin_empleado where empleado_id = v_op) then raise exception 'FALLO 3: huella con PIN malo'; end if;
  insert into public.login_intentos (empleado_id, ip, ok) values (v_op, 'prueba', false);
  if public.entrar_pin_comprobar(v_op, '4821') <> 'ok' then raise exception 'FALLO 4: PIN bueno (vía anterior)'; end if;
  if not exists (select 1 from private.pin_empleado where empleado_id = v_op) then raise exception 'FALLO 5: sin huella'; end if;
  if exists (select 1 from public.login_intentos where empleado_id = v_op and not ok) then raise exception 'FALLO 6: fallos sin quitar'; end if;
  select u.encrypted_password into v_pw from auth.users u join public.empleados e on e.user_id = u.id where e.id = v_op;
  if extensions.crypt('4821bensol', v_pw) = v_pw then raise exception 'FALLO 7: contraseña sin rotar'; end if;
  if public.entrar_pin_comprobar(v_op, '4821') <> 'ok' or public.entrar_pin_comprobar(v_op, '4822') <> 'mal' then raise exception 'FALLO 8: con huella'; end if;
  if public.entrar_pin_comprobar((select v::uuid from _p204 where k = 'adm'), '0000') <> 'mal' then raise exception 'FALLO 9: Administración'; end if;
end $$;

-- ======== Bajada (copia de etapa204_entrada_transicion_down.sql) ========
-- =============================================================================
-- etapa204 · vuelta atrás: entrar_pin_comprobar y entrar_pin_guardar como en etapa203.
-- (Con etapa203, la Edge `entrar` debe volver a la versión que comprueba la vía
-- anterior por su cuenta.)
-- =============================================================================

create or replace function public.entrar_pin_comprobar(p_empleado uuid, p_pin text)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_hash text;
begin
  if p_pin is null or p_pin !~ '^\d{4}$' then return 'mal'; end if;
  select h.hash into v_hash from private.pin_empleado h where h.empleado_id = p_empleado;
  if v_hash is null then return 'sin_hash'; end if;
  return case when extensions.crypt(p_pin, v_hash) = v_hash then 'ok' else 'mal' end;
end $$;

create or replace function public.entrar_pin_guardar(p_empleado uuid, p_pin text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user  uuid;
  v_rol   text;
  v_email text;
  v_hash  text;
begin
  if p_pin is null or p_pin !~ '^\d{4}$' then
    raise exception 'El PIN son 4 números.';
  end if;
  select e.user_id, e.rol into v_user, v_rol from public.empleados e where e.id = p_empleado;
  if not found then raise exception 'Ese empleado no existe.'; end if;
  if v_rol = 'admin' then
    raise exception 'La cuenta de Administración no entra por PIN de servidor.';
  end if;

  v_hash := extensions.crypt(p_pin, extensions.gen_salt('bf', 10));
  if extensions.crypt(p_pin, v_hash) <> v_hash then
    raise exception 'No se pudo cifrar el PIN. No se ha cambiado nada.';
  end if;
  insert into private.pin_empleado (empleado_id, hash, actualizado_en)
  values (p_empleado, v_hash, now())
  on conflict (empleado_id) do update set hash = excluded.hash, actualizado_en = now();

  if v_user is not null then
    select lower(u.email) into v_email from auth.users u where u.id = v_user;
    if coalesce(v_email, '') <> 'info@bensolic.es' then
      update auth.users
         set encrypted_password = extensions.crypt(encode(extensions.gen_random_bytes(32), 'base64'), extensions.gen_salt('bf')),
             updated_at = now()
       where id = v_user;
    end if;
  end if;
  return true;
end $$;

revoke all on function public.entrar_pin_comprobar(uuid, text) from public, anon, authenticated;
revoke all on function public.entrar_pin_guardar(uuid, text) from public, anon, authenticated;
grant execute on function public.entrar_pin_comprobar(uuid, text) to service_role;
grant execute on function public.entrar_pin_guardar(uuid, text) to service_role;

do $$ begin
  if public.entrar_pin_comprobar((select v::uuid from _p204 where k = 'op2'), '0000') <> 'sin_hash' then raise exception 'FALLO 10: bajada'; end if;
  if public.entrar_pin_comprobar((select v::uuid from _p204 where k = 'op'), '4821') <> 'ok' then raise exception 'FALLO 11: huella tras bajada'; end if;
  raise exception 'PRUEBA_OK_TODO';
end $$;
rollback;
