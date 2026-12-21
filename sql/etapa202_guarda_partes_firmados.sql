-- etapa202_guarda_partes_firmados · guarda de partes firmados y auditoría de partes
-- Un parte está cerrado si tiene firma o su estado es 'firmado' o 'enviado'.
--  1) partes: disparador BEFORE UPDATE OR DELETE (private.guarda_parte_firmado). Parte cerrado:
--     - Administración de la marca del parte (private.es_admin_marca), antes y después del cambio:
--       puede cambiarlo y borrarlo.
--     - Resto: solo campos técnicos (actualizado_en, fuera_de_plan_revisado_at) y el paso de estado
--       de 'guardado'/'firmado' a 'enviado' (envío del parte por correo).
--       Drive (drive_id, drive_at) lo escribe solo el servidor (parte-drive con service_role).
--       Cualquier otro campo (también estado, obra_id, autor_id, email_cliente) o el borrado: error 42501.
--     - Procesos del servidor (service_role o conexión directa, sin usuario): sin cambios de comportamiento.
--     Sustituye a partes_bloqueo_enviado (que cubría solo 'enviado' y algunos campos).
--  2) parte_horas y parte_materiales: disparador BEFORE INSERT OR UPDATE OR DELETE
--     (private.guarda_lineas_parte): con el parte padre cerrado, solo Administración de la marca.
--     Excepción: el parte se creó en la misma transacción (crear_parte guarda parte y líneas juntos).
--     Si el padre ya no existe (borrado en cascada por Administración), no hay nada que guardar.
--  3) zz_auditar (private.auditar) en las tres tablas; en partes la firma y el correo del cliente se
--     anotan como «(cambiado)», sin el valor.
-- Vuelta atrás: etapa202_guarda_partes_firmados_down.sql. Prueba: etapa202_guarda_partes_firmados_prueba.sql.

create or replace function private.parte_cerrado(p_firma text, p_estado text)
returns boolean
language sql
immutable
set search_path to ''
as $$
  select nullif(btrim(coalesce(p_firma, '')), '') is not null
      or coalesce(p_estado, '') in ('firmado', 'enviado')
$$;

-- Administración de la marca del parte (o, sin marca resoluble, Administración a secas).
create or replace function private.admin_de_parte(p_obra uuid, p_autor uuid)
returns boolean
language sql
stable
security definer
set search_path to ''
as $$
  select case
    when coalesce(private.marca_obra(p_obra), private.marca_empleado(p_autor)) is null then coalesce(public.es_admin(), false)
    else coalesce(private.es_admin_marca(coalesce(private.marca_obra(p_obra), private.marca_empleado(p_autor))), false)
  end
$$;

-- Sin usuario (service_role o conexión directa del servidor): procesos internos.
create or replace function private.proceso_servidor()
returns boolean
language sql
stable
set search_path to ''
as $$
  select auth.uid() is null and coalesce(auth.role(), 'service_role') = 'service_role'
$$;

create or replace function private.guarda_parte_firmado()
returns trigger
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_tecnicos constant text[] := array['actualizado_en', 'fuera_de_plan_revisado_at', 'estado'];
begin
  if not private.parte_cerrado(old.firma, old.estado)
     or private.proceso_servidor()
     or (private.admin_de_parte(old.obra_id, old.autor_id)
         and (tg_op = 'DELETE' or private.admin_de_parte(new.obra_id, new.autor_id))) then
    return case when tg_op = 'DELETE' then old else new end;
  end if;
  if tg_op = 'DELETE' then
    raise exception 'Parte cerrado: solo Administración puede borrarlo' using errcode = '42501';
  end if;
  if new.estado is distinct from old.estado
     and not (new.estado = 'enviado' and coalesce(old.estado, 'guardado') in ('guardado', 'firmado')) then
    raise exception 'Parte cerrado: solo Administración puede cambiar su estado' using errcode = '42501';
  end if;
  if (to_jsonb(new) - v_tecnicos) is distinct from (to_jsonb(old) - v_tecnicos) then
    raise exception 'Parte cerrado: solo Administración puede corregirlo' using errcode = '42501';
  end if;
  return new;
end
$$;

create or replace function private.guarda_lineas_parte()
returns trigger
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_ids uuid[];
  p record;
begin
  if private.proceso_servidor() then
    return case when tg_op = 'DELETE' then old else new end;
  end if;
  v_ids := case tg_op when 'INSERT' then array[new.parte_id]
                      when 'DELETE' then array[old.parte_id]
                      else array[old.parte_id, new.parte_id] end;
  for p in select x.firma, x.estado, x.obra_id, x.autor_id, x.creado_en
             from public.partes x where x.id = any(v_ids) loop
    if private.parte_cerrado(p.firma, p.estado)
       and p.creado_en is distinct from now()
       and not private.admin_de_parte(p.obra_id, p.autor_id) then
      raise exception 'Parte cerrado: solo Administración puede cambiar sus horas o materiales' using errcode = '42501';
    end if;
  end loop;
  return case when tg_op = 'DELETE' then old else new end;
end
$$;

revoke all on function private.parte_cerrado(text, text), private.admin_de_parte(uuid, uuid),
  private.proceso_servidor(), private.guarda_parte_firmado(), private.guarda_lineas_parte() from public, anon, authenticated;

drop trigger if exists partes_bloqueo_enviado on public.partes;
drop function if exists public.partes_bloqueo_enviado();

drop trigger if exists guarda_parte_firmado on public.partes;
create trigger guarda_parte_firmado before update or delete on public.partes
  for each row execute function private.guarda_parte_firmado();

drop trigger if exists guarda_lineas_parte on public.parte_horas;
create trigger guarda_lineas_parte before insert or update or delete on public.parte_horas
  for each row execute function private.guarda_lineas_parte();

drop trigger if exists guarda_lineas_parte on public.parte_materiales;
create trigger guarda_lineas_parte before insert or update or delete on public.parte_materiales
  for each row execute function private.guarda_lineas_parte();

drop trigger if exists zz_auditar on public.partes;
create trigger zz_auditar after insert or update or delete on public.partes
  for each row execute function private.auditar('IUD', 'firma,email_cliente', '');

drop trigger if exists zz_auditar on public.parte_horas;
create trigger zz_auditar after insert or update or delete on public.parte_horas
  for each row execute function private.auditar('IUD', '', '');

drop trigger if exists zz_auditar on public.parte_materiales;
create trigger zz_auditar after insert or update or delete on public.parte_materiales
  for each row execute function private.auditar('IUD', '', '');
