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
