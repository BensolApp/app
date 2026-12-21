-- etapa203_endurecimiento_entrada_prueba
-- Prueba de etapa203 en una transacción que nunca se confirma: aplica la subida (copia literal) y comprueba:
-- huella del PIN solo por servidor (anon y authenticated sin acceso a tabla ni a las funciones de entrada);
-- admin_cambiar_pin de un operario escribe la huella y deja la contraseña de Auth aleatoria (ni el PIN viejo ni el nuevo);
-- comprobar 'ok' / 'mal' / 'sin_hash'; guardar sobre la cuenta de Administración falla; un no administrador no cambia PIN;
-- interruptor de segundo paso apagado → Administración igual; encendido → sin aal2 no es admin (ni jefe) y con aal2 sí;
-- admin_exigir_mfa(true) exige aal2. Después aplica la bajada (copia literal) y comprueba que todo vuelve.
-- Usuarios existentes (elegidos por rol); nada se confirma.
-- Resultado esperado: ERROR «PRUEBA_OK_TODO» (todo deshecho). Cualquier otro error = fallo.
begin;
create temp table _p203 (k text primary key, v text) on commit drop;
grant all on _p203 to authenticated;
insert into _p203 select 'admin_user', user_id::text from public.empleados where rol = 'admin' and activo and user_id is not null limit 1;
insert into _p203 select 'op_emp', id::text from public.empleados where rol = 'operario' and activo and user_id is not null order by nombre limit 1;
insert into _p203 select 'op_user', user_id::text from public.empleados where id = (select v::uuid from _p203 where k = 'op_emp');
insert into _p203 select 'jefe_user', user_id::text from public.empleados where rol = 'jefe' and activo and user_id is not null order by nombre limit 1;
insert into _p203 select 'pw_antes', encrypted_password from auth.users where id = (select v::uuid from _p203 where k = 'op_user');

-- ======== Subida (copia de etapa203_endurecimiento_entrada.sql) ========
-- =============================================================================
-- etapa203 · Endurecimiento de entrada
--
-- 1. private.pin_empleado: huella (bcrypt) del PIN de cada empleado. Solo la
--    leen y escriben funciones de servidor; nadie con sesión ni sin ella.
-- 2. entrar_pin_comprobar / entrar_pin_guardar: las usa la Edge `entrar`
--    (service_role). Guardar deja la contraseña interna de Auth en un valor
--    aleatorio que no se guarda en ningún sitio (salvo la cuenta de
--    Administración, que no pasa por aquí). Se cambia en la tabla, no con la
--    API de Auth, para no cerrar las sesiones abiertas.
-- 3. admin_cambiar_pin: para empleados escribe la huella (antes, Auth). Para la
--    cuenta de Administración sigue igual mientras no tenga segundo paso.
-- 4. Segundo paso (TOTP) de Administración: interruptor ajustes.admin_exige_mfa
--    ('false'). Encendido, rol_actual() no devuelve 'admin' a una sesión sin
--    aal2, así que ninguna función de rol (es_admin, es_admin_marca, es_jefe,
--    ve_costes…) la reconoce. admin_exigir_mfa(bool) lo cambia (solo
--    Administración y, para encenderlo, con aal2).
--
-- Vuelta atrás: sql/etapa203_endurecimiento_entrada_down.sql
-- =============================================================================

create table if not exists private.pin_empleado (
  empleado_id    uuid primary key references public.empleados(id) on delete cascade,
  hash           text not null,
  actualizado_en timestamptz not null default now()
);
alter table private.pin_empleado enable row level security;
revoke all on private.pin_empleado from public, anon, authenticated;

-- ¿Ese PIN es el del empleado? 'ok' | 'mal' | 'sin_hash' (aún no migrado).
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

-- Guarda la huella del PIN y deja la contraseña de Auth en un valor aleatorio.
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

-- Administración cambia el PIN de otra persona.
create or replace function public.admin_cambiar_pin(p_empleado uuid, p_pin text)
returns text
language plpgsql
security definer
set search_path to 'public', 'auth', 'extensions'
as $function$
declare
  v_user   uuid;
  v_nombre text;
  v_rol    text;
  v_hash   text;
begin
  perform private.exigir_marca(private.marca_empleado(p_empleado));  -- D11
  if not public.es_admin() then
    raise exception 'Solo Administración puede cambiar el PIN de otra persona.';
  end if;

  if p_pin is null or p_pin !~ '^\d{4}$' then
    raise exception 'El PIN son 4 números.';
  end if;

  select e.user_id, e.nombre, e.rol into v_user, v_nombre, v_rol
    from public.empleados e
   where e.id = p_empleado;

  if not found then
    raise exception 'Ese empleado no existe.';
  end if;
  if v_user is null then
    raise exception 'Esa persona todavía no tiene acceso creado. Créaselo primero.';
  end if;

  if v_rol <> 'admin' then
    perform public.entrar_pin_guardar(p_empleado, p_pin);
    return v_nombre;
  end if;

  -- Cuenta de Administración: como hasta ahora, salvo que ya tenga segundo paso.
  if exists (select 1 from auth.mfa_factors f where f.user_id = v_user and f.status = 'verified') then
    raise exception 'Esa cuenta entra con contraseña y código. Se cambia en Ajustes › Seguridad.';
  end if;
  v_hash := crypt(p_pin || 'bensol', gen_salt('bf'));
  if crypt(p_pin || 'bensol', v_hash) <> v_hash then
    raise exception 'No se pudo cifrar el PIN. No se ha cambiado nada.';
  end if;
  update auth.users
     set encrypted_password = v_hash,
         updated_at         = now()
   where id = v_user;

  return v_nombre;
end $function$;

-- Segundo paso de Administración
insert into public.ajustes (clave, valor) values ('admin_exige_mfa', 'false')
on conflict (clave) do nothing;

create or replace function private.admin_mfa_ok()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((select a.valor from public.ajustes a where a.clave = 'admin_exige_mfa'), 'false') <> 'true'
      or coalesce(auth.jwt() ->> 'aal', 'aal1') = 'aal2'
$$;
revoke all on function private.admin_mfa_ok() from public, anon;
grant execute on function private.admin_mfa_ok() to authenticated, service_role;

create or replace function public.rol_actual()
returns text
language sql
stable
security definer
set search_path to 'public'
as $function$
  select case when r.rol = 'admin' and not private.admin_mfa_ok() then null else r.rol end
    from (select e.rol from public.empleados e
           where e.user_id = auth.uid() and e.activo is not false
           limit 1) r
$function$;

create or replace function public.admin_exigir_mfa(p_activar boolean)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.es_admin() then
    raise exception 'Solo Administración.';
  end if;
  if p_activar and coalesce(auth.jwt() ->> 'aal', 'aal1') <> 'aal2' then
    raise exception 'Entra con el código de la app de autenticación antes de activarlo.';
  end if;
  insert into public.ajustes (clave, valor) values ('admin_exige_mfa', case when p_activar then 'true' else 'false' end)
  on conflict (clave) do update set valor = excluded.valor, updated_at = now();
  return p_activar;
end $$;
revoke all on function public.admin_exigir_mfa(boolean) from public, anon;
grant execute on function public.admin_exigir_mfa(boolean) to authenticated;

-- ======== Comprobaciones ========
do $$ begin
  if has_table_privilege('anon', 'private.pin_empleado', 'select') or has_table_privilege('authenticated', 'private.pin_empleado', 'select') then raise exception 'FALLO 1: tabla de huellas visible'; end if;
  if has_function_privilege('anon', 'public.entrar_pin_comprobar(uuid,text)', 'execute') or has_function_privilege('authenticated', 'public.entrar_pin_comprobar(uuid,text)', 'execute')
     or has_function_privilege('anon', 'public.entrar_pin_guardar(uuid,text)', 'execute') or has_function_privilege('authenticated', 'public.entrar_pin_guardar(uuid,text)', 'execute') then raise exception 'FALLO 2: funciones de entrada abiertas'; end if;
  if not has_function_privilege('service_role', 'public.entrar_pin_guardar(uuid,text)', 'execute') then raise exception 'FALLO 3: service_role sin permiso'; end if;
  if public.entrar_pin_comprobar((select v::uuid from _p203 where k = 'op_emp'), '1234') <> 'sin_hash' then raise exception 'FALLO 4: debería estar sin huella'; end if;
end $$;

-- Un jefe no puede cambiar el PIN de otro
set local role authenticated;
select set_config('request.jwt.claims', json_build_object('sub', (select v from _p203 where k = 'jefe_user'), 'role', 'authenticated', 'aal', 'aal1')::text, true);
do $$ begin
  begin
    perform public.admin_cambiar_pin((select v::uuid from _p203 where k = 'op_emp'), '4821');
    raise exception 'FALLO 5: un jefe cambió un PIN';
  exception when others then
    if sqlerrm like 'FALLO%' then raise; end if;
  end;
end $$;

-- Administración (aal1, interruptor apagado) cambia el PIN del operario
select set_config('request.jwt.claims', json_build_object('sub', (select v from _p203 where k = 'admin_user'), 'role', 'authenticated', 'aal', 'aal1')::text, true);
do $$ begin
  if not public.es_admin() then raise exception 'FALLO 6: admin no es admin con el interruptor apagado'; end if;
  perform public.admin_cambiar_pin((select v::uuid from _p203 where k = 'op_emp'), '4821');
  begin
    perform public.admin_exigir_mfa(true);
    raise exception 'FALLO 7: se encendió sin aal2';
  exception when others then
    if sqlerrm like 'FALLO%' then raise; end if;
  end;
end $$;
reset role;

do $$ declare v_pw text; v_emp uuid := (select v::uuid from _p203 where k = 'op_emp'); begin
  if public.entrar_pin_comprobar(v_emp, '4821') <> 'ok' then raise exception 'FALLO 8: PIN bueno no vale'; end if;
  if public.entrar_pin_comprobar(v_emp, '4822') <> 'mal' then raise exception 'FALLO 9: PIN malo vale'; end if;
  if public.entrar_pin_comprobar(v_emp, 'abcd') <> 'mal' then raise exception 'FALLO 10: PIN con letras'; end if;
  select encrypted_password into v_pw from auth.users where id = (select v::uuid from _p203 where k = 'op_user');
  if v_pw = (select v from _p203 where k = 'pw_antes') then raise exception 'FALLO 11: contraseña no rotada'; end if;
  if extensions.crypt('4821bensol', v_pw) = v_pw or extensions.crypt('4821', v_pw) = v_pw then raise exception 'FALLO 12: contraseña derivable del PIN'; end if;
  begin
    perform public.entrar_pin_guardar((select id from public.empleados where rol = 'admin' and activo limit 1), '1111');
    raise exception 'FALLO 13: huella sobre Administración';
  exception when others then
    if sqlerrm like 'FALLO%' then raise; end if;
  end;
  update public.ajustes set valor = 'true' where clave = 'admin_exige_mfa';
end $$;

-- Interruptor encendido: sin aal2 no es Administración; con aal2, sí
set local role authenticated;
select set_config('request.jwt.claims', json_build_object('sub', (select v from _p203 where k = 'admin_user'), 'role', 'authenticated', 'aal', 'aal1')::text, true);
do $$ begin
  if public.es_admin() or public.es_jefe() or public.rol_actual() is not null then raise exception 'FALLO 14: admin aal1 con el interruptor encendido'; end if;
  if private.es_admin_marca('BENSOL') then raise exception 'FALLO 15: es_admin_marca sin aal2'; end if;
end $$;
select set_config('request.jwt.claims', json_build_object('sub', (select v from _p203 where k = 'admin_user'), 'role', 'authenticated', 'aal', 'aal2')::text, true);
do $$ begin
  if not public.es_admin() or not public.es_jefe() then raise exception 'FALLO 16: admin aal2 no es admin'; end if;
  if not private.es_admin_marca('BENSOL') then raise exception 'FALLO 17: es_admin_marca con aal2'; end if;
  perform public.admin_exigir_mfa(false);
end $$;
select set_config('request.jwt.claims', json_build_object('sub', (select v from _p203 where k = 'jefe_user'), 'role', 'authenticated', 'aal', 'aal1')::text, true);
do $$ begin
  if not public.es_jefe() or public.es_admin() then raise exception 'FALLO 18: jefe cambia'; end if;
end $$;
reset role;
do $$ begin
  if (select valor from public.ajustes where clave = 'admin_exige_mfa') <> 'false' then raise exception 'FALLO 19: no se apagó'; end if;
end $$;

-- ======== Bajada (copia de etapa203_endurecimiento_entrada_down.sql) ========
-- =============================================================================
-- etapa203 · vuelta atrás
--
-- Devuelve admin_cambiar_pin y rol_actual a su versión anterior y quita las
-- funciones nuevas y el interruptor. La tabla private.pin_empleado se conserva
-- (sin ella, quien ya entró con la versión nueva no tendría PIN): antes de
-- volver a la Edge `entrar` anterior, Administración debe volver a poner el PIN
-- de esas personas (admin_cambiar_pin anterior), porque su contraseña interna
-- ya es aleatoria. Si se quiere borrar del todo: drop table private.pin_empleado;
-- =============================================================================

create or replace function public.admin_cambiar_pin(p_empleado uuid, p_pin text)
returns text
language plpgsql
security definer
set search_path to 'public', 'auth', 'extensions'
as $function$
declare
  v_user   uuid;
  v_nombre text;
  v_hash   text;
begin
  perform private.exigir_marca(private.marca_empleado(p_empleado));  -- D11
  if not public.es_admin() then
    raise exception 'Solo Administración puede cambiar el PIN de otra persona.';
  end if;

  if p_pin is null or p_pin !~ '^\d{4}$' then
    raise exception 'El PIN son 4 números.';
  end if;

  select e.user_id, e.nombre into v_user, v_nombre
    from public.empleados e
   where e.id = p_empleado;

  if not found then
    raise exception 'Ese empleado no existe.';
  end if;
  if v_user is null then
    raise exception 'Esa persona todavía no tiene acceso creado. Créaselo primero.';
  end if;

  v_hash := crypt(p_pin || 'bensol', gen_salt('bf'));

  if crypt(p_pin || 'bensol', v_hash) <> v_hash then
    raise exception 'No se pudo cifrar el PIN. No se ha cambiado nada.';
  end if;

  update auth.users
     set encrypted_password = v_hash,
         updated_at         = now()
   where id = v_user;

  return v_nombre;
end $function$;

create or replace function public.rol_actual()
returns text
language sql
stable
security definer
set search_path to 'public'
as $function$
  select e.rol from public.empleados e
   where e.user_id = auth.uid() and e.activo is not false
   limit 1
$function$;

drop function if exists public.admin_exigir_mfa(boolean);
drop function if exists private.admin_mfa_ok();
drop function if exists public.entrar_pin_guardar(uuid, text);
drop function if exists public.entrar_pin_comprobar(uuid, text);
delete from public.ajustes where clave = 'admin_exige_mfa';

do $$ begin
  if to_regprocedure('public.entrar_pin_comprobar(uuid,text)') is not null or to_regprocedure('private.admin_mfa_ok()') is not null then raise exception 'FALLO 20: bajada incompleta'; end if;
  if exists (select 1 from public.ajustes where clave = 'admin_exige_mfa') then raise exception 'FALLO 21: interruptor sigue'; end if;
  if pg_get_functiondef('public.rol_actual()'::regprocedure) like '%admin_mfa_ok%' then raise exception 'FALLO 22: rol_actual no vuelve'; end if;
  raise exception 'PRUEBA_OK_TODO';
end $$;
rollback;
