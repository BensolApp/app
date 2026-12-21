-- etapa202_guarda_partes_firmados_down · vuelta atrás de etapa202 (deja la guarda anterior de partes enviados)
drop trigger if exists guarda_parte_firmado on public.partes;
drop trigger if exists guarda_lineas_parte on public.parte_horas;
drop trigger if exists guarda_lineas_parte on public.parte_materiales;
drop trigger if exists zz_auditar on public.partes;
drop trigger if exists zz_auditar on public.parte_horas;
drop trigger if exists zz_auditar on public.parte_materiales;
drop function if exists private.guarda_parte_firmado();
drop function if exists private.guarda_lineas_parte();
drop function if exists private.admin_de_parte(uuid, uuid);
drop function if exists private.proceso_servidor();
drop function if exists private.parte_cerrado(text, text);

create or replace function public.partes_bloqueo_enviado()
 returns trigger
 language plpgsql
 set search_path to 'public', 'pg_temp'
as $function$
begin
  if old.estado = 'enviado' and auth.uid() is not null and not public.es_admin()
     and (new.descripcion, new.horas_externas, new.nivel_incidencia, new.incidencia,
          new.observaciones, new.observaciones_trabajo, new.firma, new.firmante, new.fecha)
         is distinct from
         (old.descripcion, old.horas_externas, old.nivel_incidencia, old.incidencia,
          old.observaciones, old.observaciones_trabajo, old.firma, old.firmante, old.fecha) then
    raise exception 'Parte enviado: solo Administración puede corregirlo' using errcode = '42501';
  end if;
  return new;
end;
$function$;

drop trigger if exists partes_bloqueo_enviado on public.partes;
create trigger partes_bloqueo_enviado before update on public.partes
  for each row execute function public.partes_bloqueo_enviado();
