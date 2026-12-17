-- etapa187_lista_login_sin_email
-- INF-006: lista_login (ejecutable por anon para «¿Quién eres?») deja de devolver el email.
-- Se aplica DESPUÉS de publicar la app que entra por la Edge `entrar` (ver etapa186).
-- Cambia el tipo devuelto → drop + create; mismos grants que antes.
drop function if exists public.lista_login(text);
create function public.lista_login(p_marca text default 'BENSOL')
 returns table(id uuid, nombre text, rol text, avatar_emoji text)
 language sql stable security definer
 set search_path to 'public'
as $function$
  select e.id, e.nombre, e.rol, e.avatar_emoji from public.empleados e
  where e.activo is not false and e.rol <> 'admin' and e.marca = p_marca order by e.nombre
$function$;
revoke all on function public.lista_login(text) from public;
grant execute on function public.lista_login(text) to anon, authenticated, service_role;
