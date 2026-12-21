-- etapa202_guarda_partes_firmados_prueba
-- Prueba de etapa202 en una transacción que nunca se confirma: aplica la subida (copia literal) y comprueba con
-- usuarios existentes (autor jefe, Presupuestos, operario, Administración, service_role, anon) que un parte cerrado solo admite
-- campos técnicos y el envío salvo para Administración; que sus horas/materiales no se tocan; que un parte sin cerrar
-- sigue editable; que crear_parte guarda un parte firmado con sus líneas; y que hay auditoría. Después aplica la
-- bajada (copia literal) y comprueba que vuelve la guarda anterior.
-- Resultado esperado: ERROR «PRUEBA_OK_TODO» (todo deshecho). Cualquier otro error = fallo.
begin;

-- ======== Subida (copia de etapa202_guarda_partes_firmados.sql) ========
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

-- ======== Comprobaciones ========
-- Datos reales (BENSOL, obra 1be2856a): F firmado con firma (autor Mario, jefe) · E enviado (otra obra, solo servidor)
-- · X firmado sin firma (cliente ausente) · G guardado (sin cerrar). Usuarios: M = Mario (autor, jefe) · R = Richard (jefe, no autor) · A = Administración.
create temp table _p202 (k text primary key, n bigint) on commit drop;
insert into _p202 select 'aud_antes', count(*) from public.auditoria where tabla in ('partes', 'parte_horas', 'parte_materiales');
-- Como servidor (sin usuario): un material en F para las pruebas (también comprueba que el servidor no queda bloqueado).
insert into public.parte_materiales (parte_id, nombre) values ('d5a877e4-a2a6-4ab4-8d3c-108c97afc7c9', 'prueba-servidor');

-- ---- Mario (autor, jefe) ----
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"0b9311e2-f589-4374-ae77-28ea21b31b72","role":"authenticated"}', true);
do $t$
declare
  F constant uuid := 'd5a877e4-a2a6-4ab4-8d3c-108c97afc7c9';
  X constant uuid := 'd7356abb-e6e3-404c-be1f-5db7f031b84b';
  G constant uuid := 'e805297d-f0a6-4a91-9c56-676d3eb544e3';
  n int; q text; r jsonb; nid uuid := gen_random_uuid();
begin
  -- cambios y borrado no permitidos en un parte cerrado
  foreach q in array array[
    format('update public.partes set descripcion = descripcion || %L where id = %L', ' x', F),
    format('update public.partes set obra_id = %L where id = %L', 'f1ca481e-fe4a-4332-9d2b-f519f4f19722', F),
    format('update public.partes set autor_id = %L where id = %L', '06ee8239-d278-43ab-8069-a8426931b75d', F),
    format('update public.partes set email_cliente = %L where id = %L', 'otro@example.com', F),
    format('update public.partes set estado = %L where id = %L', 'guardado', F),
    format('update public.partes set firma = null, firmante = null where id = %L', F),
    format('update public.partes set drive_id = %L where id = %L', 'otro', F),
    format('update public.partes set fuera_de_plan = not coalesce(fuera_de_plan, false) where id = %L', F),
    format('update public.partes set fecha = fecha - 1 where id = %L', X),
    format('update public.partes set estado = %L where id = %L', 'guardado', X),
    format('update public.partes set firma = %L where id = %L', 'data:image/png;base64,BBBB', X),
    format('delete from public.parte_horas where parte_id = %L', X),
    format('delete from public.partes where id = %L', F),
    format('insert into public.parte_horas (parte_id, empleado_id, horas) values (%L, %L, 1)', F, '975c5ec2-4d9d-46ee-add5-2be69e6f7ebb'),
    format('update public.parte_horas set horas = horas + 1 where parte_id = %L', F),
    format('delete from public.parte_horas where parte_id = %L', F),
    format('insert into public.parte_materiales (parte_id, nombre) values (%L, %L)', F, 'prueba'),
    format('update public.parte_materiales set nombre = nombre || %L where parte_id = %L', ' x', F),
    format('delete from public.parte_materiales where parte_id = %L', F),
    format('update public.parte_horas set parte_id = %L where parte_id = %L', F, G)]
  loop
    begin
      execute q;
      raise exception 'FALLO (Mario pudo): %', q;
    exception when insufficient_privilege then null;
    end;
  end loop;
  -- campos técnicos y envío sí
  update public.partes set actualizado_en = now(), fuera_de_plan_revisado_at = now() where id = F;
  get diagnostics n = row_count; if n <> 1 then raise exception 'FALLO: técnicos F (%)', n; end if;
  update public.partes set estado = 'enviado', actualizado_en = now() where id = F;
  get diagnostics n = row_count; if n <> 1 then raise exception 'FALLO: enviar F (%)', n; end if;
  begin
    update public.partes set estado = 'guardado' where id = F;
    raise exception 'FALLO: Mario devolvió F de enviado a guardado';
  exception when insufficient_privilege then null;
  end;
  -- parte sin cerrar: editable entero
  update public.partes set descripcion = descripcion || ' x', email_cliente = 'cliente@example.com' where id = G;
  get diagnostics n = row_count; if n <> 1 then raise exception 'FALLO: editar G (%)', n; end if;
  insert into public.parte_materiales (parte_id, nombre) values (G, 'prueba');
  update public.parte_horas set horas = horas + 1 where parte_id = G;
  get diagnostics n = row_count; if n <> 1 then raise exception 'FALLO: horas G (%)', n; end if;
  delete from public.parte_materiales where parte_id = G;
  get diagnostics n = row_count; if n <> 1 then raise exception 'FALLO: borrar material G (%)', n; end if;
  -- crear un parte firmado con sus líneas en una llamada (camino de la app)
  r := public.crear_parte(jsonb_build_object('id', nid, 'obra_id', '1be2856a-ecf4-40f7-aa3d-46ae15f279be',
    'autor_id', '975c5ec2-4d9d-46ee-add5-2be69e6f7ebb', 'descripcion', 'prueba', 'estado', 'firmado',
    'firma', 'data:image/png;base64,AAAA', 'firmante', 'Cliente',
    'horas', jsonb_build_array(jsonb_build_object('empleado_id', '975c5ec2-4d9d-46ee-add5-2be69e6f7ebb', 'horas', 2)),
    'materiales', jsonb_build_array(jsonb_build_object('nombre', 'mortero'))));
  if (r->>'ya_existia')::boolean or (select count(*) from public.parte_horas where parte_id = nid) <> 1
     or (select count(*) from public.parte_materiales where parte_id = nid) <> 1 then
    raise exception 'FALLO: crear_parte firmado %', r;
  end if;
  begin
    update public.partes set descripcion = 'cambio' where id = nid;
    raise exception 'FALLO: Mario cambió el parte recién firmado';
  exception when insufficient_privilege then null;
  end;
  -- corregir con actualizar_parte un parte firmado: sigue sin dejar
  begin
    perform public.actualizar_parte(jsonb_build_object('id', 'd7356abb-e6e3-404c-be1f-5db7f031b84b', 'edicion_id', gen_random_uuid(), 'descripcion', 'x'));
    raise exception 'FALLO: actualizar_parte sobre parte firmado';
  exception when insufficient_privilege then null;
  end;
end $t$;
reset role;

-- Como servidor: un parte firmado pasa a anulado (para probar que no se reactiva).
select set_config('request.jwt.claims', '', true);
update public.partes set estado = 'anulado' where id = '3413cbee-22e8-4247-8231-8cb09a862702';

-- ---- Presupuestos (ve la obra, no es autor) ----
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"a1a89f66-d76c-4200-8897-b605586b2ccb","role":"authenticated"}', true);
do $t$
declare n int;
begin
  begin
    update public.partes set observaciones = 'x' where id = '1439dfcb-588b-4285-8182-1153ae17d394';
    raise exception 'FALLO: Presupuestos cambió un parte firmado';
  exception when insufficient_privilege then null;
  end;
  begin
    delete from public.partes where id = '1439dfcb-588b-4285-8182-1153ae17d394';
    raise exception 'FALLO: Presupuestos borró un parte firmado';
  exception when insufficient_privilege then null;
  end;
  begin
    update public.partes set estado = 'enviado' where id = '3413cbee-22e8-4247-8231-8cb09a862702';
    raise exception 'FALLO: Presupuestos sacó de anulado un parte firmado';
  exception when insufficient_privilege then null;
  end;
  update public.partes set fuera_de_plan_revisado_at = now() where id = '1439dfcb-588b-4285-8182-1153ae17d394';
  get diagnostics n = row_count; if n <> 1 then raise exception 'FALLO: Presupuestos revisado (%)', n; end if;
end $t$;
reset role;

-- ---- Operario: crea su parte firmado (obra f1ca481e) y ya no puede cambiarlo ----
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"bb0a0c39-ab2e-4a48-9601-c2fda3b17ec9","role":"authenticated"}', true);
do $t$
declare r jsonb; nid uuid := gen_random_uuid(); n int;
begin
  r := public.crear_parte(jsonb_build_object('id', nid, 'obra_id', 'f1ca481e-fe4a-4332-9d2b-f519f4f19722',
    'autor_id', '45233f28-5149-4538-9e74-c7b98719e0d5', 'descripcion', 'prueba operario', 'estado', 'firmado',
    'firma', 'data:image/png;base64,CCCC', 'firmante', 'Cliente',
    'horas', jsonb_build_array(jsonb_build_object('empleado_id', '45233f28-5149-4538-9e74-c7b98719e0d5', 'horas', 8))));
  if (select count(*) from public.parte_horas where parte_id = nid) <> 1 then raise exception 'FALLO: crear_parte operario %', r; end if;
  begin
    update public.partes set descripcion = 'cambio', obra_id = obra_id where id = nid;
    raise exception 'FALLO: operario cambió su parte firmado';
  exception when insufficient_privilege then null;
  end;
  update public.partes set estado = 'enviado', actualizado_en = now() where id = nid;
  get diagnostics n = row_count; if n <> 1 then raise exception 'FALLO: operario envía (%)', n; end if;
end $t$;
reset role;

-- ---- Administración ----
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"aec24e15-8bc0-4bce-abd6-9294ed695ea3","role":"authenticated"}', true);
do $t$
declare n int;
begin
  update public.partes set descripcion = descripcion || ' (corregido)', email_cliente = 'nuevo@example.com', estado = 'firmado'
   where id = 'd5a877e4-a2a6-4ab4-8d3c-108c97afc7c9';
  get diagnostics n = row_count; if n <> 1 then raise exception 'FALLO: admin corrige F (%)', n; end if;
  insert into public.parte_horas (parte_id, empleado_id, horas) values ('d5a877e4-a2a6-4ab4-8d3c-108c97afc7c9', '06ee8239-d278-43ab-8069-a8426931b75d', 1);
  delete from public.parte_materiales where parte_id = 'd5a877e4-a2a6-4ab4-8d3c-108c97afc7c9';
  get diagnostics n = row_count; if n <> 1 then raise exception 'FALLO: admin borra material F (%)', n; end if;
  delete from public.partes where id = '1439dfcb-588b-4285-8182-1153ae17d394';
  get diagnostics n = row_count; if n <> 1 then raise exception 'FALLO: admin borra parte firmado (%)', n; end if;
end $t$;
reset role;

-- ---- Servidor (Edge con service_role): campos de Drive ----
set local role service_role;
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
do $t$
declare n int;
begin
  update public.partes set drive_id = 'drive-prueba', drive_at = now() where id = 'bb3639be-074a-4c30-bd9f-1af4f573692b';
  get diagnostics n = row_count; if n <> 1 then raise exception 'FALLO: service_role Drive (%)', n; end if;
end $t$;
reset role;
select set_config('request.jwt.claims', '', true);

-- ---- anon: nada ----
set local role anon;
select set_config('request.jwt.claims', '{"role":"anon"}', true);
do $t$
declare n int;
begin
  update public.partes set drive_id = 'x' where id = 'bb3639be-074a-4c30-bd9f-1af4f573692b';
  get diagnostics n = row_count; if n <> 0 then raise exception 'FALLO: anon (%)', n; end if;
exception when insufficient_privilege then null;
end $t$;
reset role;
select set_config('request.jwt.claims', '', true);

-- ---- Auditoría: hay filas nuevas de las tres tablas y la firma no se guarda en claro ----
do $t$
begin
  if (select count(*) from public.auditoria where tabla in ('partes', 'parte_horas', 'parte_materiales'))
     <= (select n from _p202 where k = 'aud_antes') + 5 then
    raise exception 'FALLO: auditoría sin filas nuevas';
  end if;
  if exists (select 1 from public.auditoria where tabla = 'partes' and cambios::text like '%base64,AAAA%') then
    raise exception 'FALLO: la firma quedó en la auditoría';
  end if;
  if (select count(distinct tabla) from public.auditoria where tabla in ('partes', 'parte_horas', 'parte_materiales')) < 3 then
    raise exception 'FALLO: falta auditoría en alguna tabla';
  end if;
end $t$;


-- ======== Bajada (copia de etapa202_guarda_partes_firmados_down.sql) ========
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

-- ---- Tras la vuelta atrás: guarda anterior y parte sin cerrar editable ----
do $t$
begin
  if exists (select 1 from pg_trigger where tgname in ('guarda_parte_firmado', 'guarda_lineas_parte')
             or (tgname = 'zz_auditar' and tgrelid in ('public.partes'::regclass, 'public.parte_horas'::regclass, 'public.parte_materiales'::regclass))) then
    raise exception 'FALLO: quedan disparadores de etapa202';
  end if;
  if not exists (select 1 from pg_trigger where tgname = 'partes_bloqueo_enviado' and tgrelid = 'public.partes'::regclass) then
    raise exception 'FALLO: no vuelve partes_bloqueo_enviado';
  end if;
end $t$;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"0b9311e2-f589-4374-ae77-28ea21b31b72","role":"authenticated"}', true);
do $t$
declare n int;
begin
  update public.partes set descripcion = descripcion || ' y' where id = 'e805297d-f0a6-4a91-9c56-676d3eb544e3';
  get diagnostics n = row_count; if n <> 1 then raise exception 'FALLO: G tras bajada (%)', n; end if;
end $t$;
reset role;

do $t$ begin raise exception 'PRUEBA_OK_TODO'; end $t$;
rollback;
