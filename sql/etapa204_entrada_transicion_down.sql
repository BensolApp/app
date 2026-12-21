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
