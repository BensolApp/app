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
