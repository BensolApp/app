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
