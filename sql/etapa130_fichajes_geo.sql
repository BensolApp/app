-- etapa130_fichajes_geo
-- SIN APLICAR (rama claude/fichaje-geo-firmas). Requiere la etapa129.
--
-- Qué hace: fichaje con posición GPS tomada SOLO al fichar (sin seguimiento).
--   1. Reutiliza las columnas de posición de la etapa50 (lat, lng, precision_m,
--      distancia_m, salida_lat, salida_lng, salida_distancia_m) y añade las que
--      faltan: precisión de la salida, obra con la que se comparó, motivo,
--      diferido (fichaje hecho sin conexión), estado de validación y auditoría.
--   2. La DISTANCIA LA CALCULA EL SERVIDOR (Haversine) contra la obra en la que
--      esa persona está planificada ese día (si hay varias, la más cercana); si
--      no está planificada, contra sus obras asignadas abiertas. Lo que mande el
--      móvil en distancia_m se ignora.
--   3. Fuera de radio, sin GPS (apagado, denegado o sin respuesta) o sin obra
--      con ubicación con la que comparar: SE FICHA IGUAL, en estado
--      'pendiente_validar'. Tolerancia: radio + la precisión del GPS (como
--      mucho otro radio), para no marcar a quien está dentro con mala señal.
--   4. Fichaje sin conexión (diferido): se acepta la hora del móvil si está en
--      las últimas 72 h (si no, la del servidor). SIEMPRE queda pendiente de
--      validar (motivo 'sin_conexion' si estaba dentro del radio).
--   5. Administración valida o rechaza con validar_fichaje() (con comentario
--      obligatorio al rechazar). Queda en fichaje_validaciones (quién, cuándo,
--      estado anterior). El fichaje NUNCA se borra ni se reescribe: un fichaje
--      que no está en 'ok' ya no se puede borrar.
--   6. Al quedar pendiente, aviso por correo con la función fichaje-alerta
--      (pg_net + clave del cron en Vault), salvo encargados con motivo
--      'sin_obra' (sin planificar o la obra sin punto): pendiente sin correo.
--      Si falla el aviso, el fichaje se guarda igual.
--   6b. Rechazado: sigue contando horas. Administración puede «Confirmar
--      horas» o fijar horas computables (0 = quitar) con revisar_horas_fichaje();
--      quién, cuándo, minutos y motivo quedan en fichaje_validaciones.
--   7. Interruptor ajustes.fichaje_geo ('off' al aplicar). Con 'off' todo sigue
--      como hoy. Pasarlo a 'on' SOLO cuando la web nueva esté publicada:
--        update public.ajustes set valor = 'on' where clave = 'fichaje_geo';
--      Destinatario de las alertas: ajustes.fichajes_alerta_correo (vacío = el
--      de correo_oficina).
--
-- RLS: fichajes_* igual salvo fichajes_delete (además estado = 'ok').
-- Tabla nueva fichaje_validaciones: solo lectura para Administración; se
-- escribe solo desde validar_fichaje (security definer). anon: nada nuevo.
--
-- Revertir (los datos de posición se conservan):
--   update public.ajustes set valor = 'off' where clave = 'fichaje_geo';   -- basta para desactivar
--   drop trigger if exists trg_fichajes_z_geo on public.fichajes;
--   drop trigger if exists trg_fichajes_z_alerta on public.fichajes;
--   drop function if exists public.revisar_horas_fichaje(uuid, int, text);
--   y volver a crear fichajes_hora_servidor y la política fichajes_delete
--   como estaban (texto al final de este archivo).

begin;

-- 1 · ajustes -------------------------------------------------------------------
insert into public.ajustes (clave, valor) values ('fichaje_geo', 'off') on conflict (clave) do nothing;
insert into public.ajustes (clave, valor) values ('fichajes_alerta_correo', '') on conflict (clave) do nothing;

-- 2 · columnas ------------------------------------------------------------------
alter table public.fichajes add column if not exists salida_precision_m int;
alter table public.fichajes add column if not exists geo_obra_id uuid references public.obras(id) on delete set null;
alter table public.fichajes add column if not exists salida_geo_obra_id uuid references public.obras(id) on delete set null;
alter table public.fichajes add column if not exists geo_motivo text;
alter table public.fichajes add column if not exists salida_geo_motivo text;
alter table public.fichajes add column if not exists diferido boolean not null default false;
alter table public.fichajes add column if not exists salida_diferida boolean not null default false;
alter table public.fichajes add column if not exists estado text not null default 'ok';
alter table public.fichajes add column if not exists validado_por uuid references public.empleados(id) on delete set null;
alter table public.fichajes add column if not exists validado_en timestamptz;
alter table public.fichajes add column if not exists validacion_comentario text;
alter table public.fichajes add column if not exists alerta_entrada_en timestamptz;
alter table public.fichajes add column if not exists alerta_salida_en timestamptz;
-- Fichaje rechazado: sigue contando sus horas reales (v_presencia_diaria no
-- cambia). Administración puede confirmarlas o fijar las horas computables
-- (0 = quitar). Lo real (entrada/salida) no se toca nunca.
alter table public.fichajes add column if not exists horas_computables_min int;
alter table public.fichajes add column if not exists horas_revisadas_en timestamptz;
alter table public.fichajes add column if not exists horas_revisadas_por uuid references public.empleados(id) on delete set null;

do $$ begin
  alter table public.fichajes add constraint fichajes_estado_ok
    check (estado in ('ok', 'pendiente_validar', 'validado', 'rechazado'));
  alter table public.fichajes add constraint fichajes_geo_motivo_ok
    check (geo_motivo is null or geo_motivo in ('fuera_radio', 'sin_gps', 'sin_obra', 'sin_conexion'));
  alter table public.fichajes add constraint fichajes_salida_geo_motivo_ok
    check (salida_geo_motivo is null or salida_geo_motivo in ('fuera_radio', 'sin_gps', 'sin_obra', 'sin_conexion'));
  alter table public.fichajes add constraint fichajes_horas_computables_ok
    check (horas_computables_min is null or horas_computables_min >= 0);
exception when duplicate_object then null; end $$;

create index if not exists fichajes_pendientes_idx on public.fichajes (entrada) where estado = 'pendiente_validar';

comment on column public.fichajes.estado is 'ok | pendiente_validar (fuera de radio, sin GPS o sin obra ubicada) | validado | rechazado (etapa130). Nunca se borra el fichaje.';
comment on column public.fichajes.horas_computables_min is 'Solo en rechazados: minutos que computan según Administración (null = los reales). Auditado en fichaje_validaciones (etapa130).';
comment on column public.fichajes.diferido is 'Fichado sin conexión y subido después (hora del móvil, etapa130).';

-- 3 · distancia (Haversine, metros) --------------------------------------------
create or replace function public.distancia_m(lat1 double precision, lng1 double precision,
                                              lat2 double precision, lng2 double precision)
returns int
language sql
immutable
set search_path = public, pg_temp
as $$
  select round(2 * 6371000 * asin(sqrt(
           power(sin(radians(lat2 - lat1) / 2), 2)
         + cos(radians(lat1)) * cos(radians(lat2)) * power(sin(radians(lng2 - lng1) / 2), 2))))::int
$$;

-- 4 · con qué obra se compara y a cuánto está -----------------------------------
create or replace function public.fichaje_geo_evaluar(p_emp uuid, p_dia date,
                                                      p_lat double precision, p_lng double precision, p_prec int)
returns table (obra_id uuid, distancia int, motivo text)
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_candidatas uuid[];
begin
  -- Obras planificadas ese día; si no hay, las asignadas que siguen abiertas.
  select array_agg(distinct p.obra_id) into v_candidatas
    from public.planificacion p where p.empleado_id = p_emp and p.fecha = p_dia;
  if v_candidatas is null then
    select array_agg(oe.obra_id) into v_candidatas
      from public.obra_empleados oe join public.obras o on o.id = oe.obra_id
     where oe.empleado_id = p_emp and coalesce(o.estado, '') not in ('cerrada', 'finalizada');
  end if;

  if p_lat is null or p_lng is null then
    return query select (select o.id from public.obras o where o.id = any (coalesce(v_candidatas, '{}'))
                          order by o.lat is null limit 1), null::int, 'sin_gps'::text;
    return;
  end if;

  return query
    select o.id, d.m,
           case when d.m > o.radio_m + least(coalesce(p_prec, 0), o.radio_m) then 'fuera_radio' end
      from public.obras o
      cross join lateral (select public.distancia_m(p_lat, p_lng, o.lat, o.lng) as m) d
     where o.id = any (coalesce(v_candidatas, '{}')) and o.lat is not null
     order by d.m
     limit 1;
  if not found then
    return query select null::uuid, null::int, 'sin_obra'::text;
  end if;
end $$;

revoke all on function public.fichaje_geo_evaluar(uuid, date, double precision, double precision, int) from public, anon, authenticated;

-- 5 · hora del servidor, aceptando la del móvil en fichajes diferidos ------------
-- Igual que la versión anterior salvo los dos bloques marcados «diferido».
create or replace function public.fichajes_hora_servidor()
returns trigger
language plpgsql
as $function$
begin
  if (tg_op = 'INSERT') then
    if public.es_jefe() and new.entrada is not null and not coalesce(new.diferido, false) then
      -- Alta administrativa: importación del histórico o fichaje olvidado.
      if new.salida is not null and new.salida <= new.entrada then
        raise exception 'La salida tiene que ser posterior a la entrada.';
      end if;
    elsif coalesce(new.diferido, false) and new.entrada between now() - interval '72 hours' and now() + interval '2 minutes' then
      -- diferido: fichado sin conexión; vale la hora del móvil (últimas 72 h).
      new.salida := null;
    else
      -- Fichaje normal: lo marca el reloj del servidor y nace abierto.
      new.entrada := now();
      new.salida  := null;
    end if;

  elsif (tg_op = 'UPDATE') then
    if public.es_jefe() and not (old.salida is null and new.salida is not null and coalesce(new.salida_diferida, false)) then
      if new.entrada is null then
        new.entrada := old.entrada;
      end if;
      if new.salida is not null and new.salida <= new.entrada then
        raise exception 'La salida tiene que ser posterior a la entrada.';
      end if;
    else
      if not public.es_jefe() then
        new.entrada     := old.entrada;
        new.empleado_id := old.empleado_id;
        new.obra_id     := old.obra_id;
      end if;
      if (old.salida is null and new.salida is not null) then
        -- diferido: hora del móvil si es posterior a la entrada y de las últimas 72 h.
        if not (coalesce(new.salida_diferida, false)
                and new.salida > old.entrada
                and new.salida between now() - interval '72 hours' and now() + interval '2 minutes') then
          new.salida := now();          -- cierre normal: hora del servidor
        end if;
      else
        new.salida := old.salida;     -- no puede reabrir ni reescribir
      end if;
    end if;
  end if;

  return new;
end $function$;

-- 6 · evaluación de la posición y guardia de las columnas de validación ----------
-- Se llama trg_fichajes_z_geo para dispararse DESPUÉS de trg_fichajes_hora_servidor
-- (los triggers BEFORE van por orden alfabético) y usar ya la hora definitiva.
create or replace function public.fichajes_geo()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_on    boolean := coalesce((select a.valor from public.ajustes a where a.clave = 'fichaje_geo'), 'off') = 'on';
  v_valida boolean := coalesce(current_setting('bensol.validando', true), '') = '1';
  v_r     record;
begin
  -- Guardia: estado, validación y resultados de la evaluación solo los pone el servidor.
  if tg_op = 'INSERT' then
    new.estado := 'ok'; new.validado_por := null; new.validado_en := null; new.validacion_comentario := null;
    new.distancia_m := null; new.geo_obra_id := null; new.alerta_entrada_en := null; new.alerta_salida_en := null;
    new.salida_distancia_m := null; new.salida_geo_obra_id := null; new.salida_geo_motivo := null;
    new.horas_computables_min := null; new.horas_revisadas_en := null; new.horas_revisadas_por := null;
  else
    if not v_valida then
      new.estado := old.estado; new.validado_por := old.validado_por;
      new.validado_en := old.validado_en; new.validacion_comentario := old.validacion_comentario;
      new.horas_computables_min := old.horas_computables_min; new.horas_revisadas_en := old.horas_revisadas_en;
      new.horas_revisadas_por := old.horas_revisadas_por;
    end if;
    if auth.uid() is not null then   -- service_role (fichaje-alerta) sí marca las alertas
      new.alerta_entrada_en := old.alerta_entrada_en; new.alerta_salida_en := old.alerta_salida_en;
    end if;
    -- La posición de entrada no se reescribe nunca.
    new.lat := old.lat; new.lng := old.lng; new.precision_m := old.precision_m; new.distancia_m := old.distancia_m;
    new.geo_obra_id := old.geo_obra_id; new.geo_motivo := old.geo_motivo; new.diferido := old.diferido;
    -- La de salida solo en el momento de cerrar.
    if not (old.salida is null and new.salida is not null) then
      new.salida_lat := old.salida_lat; new.salida_lng := old.salida_lng; new.salida_precision_m := old.salida_precision_m;
      new.salida_distancia_m := old.salida_distancia_m; new.salida_geo_obra_id := old.salida_geo_obra_id;
      new.salida_geo_motivo := old.salida_geo_motivo; new.salida_diferida := old.salida_diferida;
    end if;
  end if;

  if not v_on or public.es_admin() or new.lugar = 'administracion' then
    return new;
  end if;

  if tg_op = 'INSERT' then
    -- Un jefe que da de alta un fichaje a mano (sin posición ni motivo) es una
    -- corrección administrativa: no se evalúa. El fichaje normal de la app
    -- siempre manda la posición o geo_motivo = 'sin_gps'.
    if public.es_jefe() and new.lat is null and new.geo_motivo is null then
      return new;
    end if;
    select * into v_r from public.fichaje_geo_evaluar(new.empleado_id, (new.entrada at time zone 'Europe/Madrid')::date,
                                                     new.lat, new.lng, new.precision_m);
    new.geo_obra_id := v_r.obra_id; new.distancia_m := v_r.distancia;
    new.geo_motivo := coalesce(v_r.motivo, case when new.diferido then 'sin_conexion' end);   -- sin conexión: siempre se revisa
    if new.geo_motivo is not null then new.estado := 'pendiente_validar'; end if;

  elsif old.salida is null and new.salida is not null then
    if public.es_jefe() and new.salida_lat is null and new.salida_geo_motivo is null then
      return new;
    end if;
    select * into v_r from public.fichaje_geo_evaluar(new.empleado_id, (new.salida at time zone 'Europe/Madrid')::date,
                                                     new.salida_lat, new.salida_lng, new.salida_precision_m);
    new.salida_geo_obra_id := v_r.obra_id; new.salida_distancia_m := v_r.distancia;
    new.salida_geo_motivo := coalesce(v_r.motivo, case when new.salida_diferida then 'sin_conexion' end);
    if new.salida_geo_motivo is not null and new.estado in ('ok', 'validado') then new.estado := 'pendiente_validar'; end if;
  end if;
  return new;
end $$;

drop trigger if exists trg_fichajes_z_geo on public.fichajes;
create trigger trg_fichajes_z_geo before insert or update on public.fichajes
  for each row execute function public.fichajes_geo();

-- 7 · auditoría de validaciones ---------------------------------------------------
create table if not exists public.fichaje_validaciones (
  id            bigint generated always as identity primary key,
  fichaje_id    uuid not null references public.fichajes(id) on delete restrict,
  accion        text not null check (accion in ('validar', 'rechazar', 'confirmar_horas', 'ajustar_horas')),
  comentario    text,
  minutos       int,                           -- ajustar_horas: horas computables fijadas
  estado_antes  text not null,
  por           uuid references public.empleados(id) on delete set null,
  por_user_id   uuid,
  en            timestamptz not null default now()
);
alter table public.fichaje_validaciones enable row level security;
drop policy if exists fichaje_validaciones_select on public.fichaje_validaciones;
create policy fichaje_validaciones_select on public.fichaje_validaciones for select to authenticated
  using (public.es_admin());
revoke all on public.fichaje_validaciones from anon;
revoke insert, update, delete, truncate on public.fichaje_validaciones from authenticated;

create or replace function public.validar_fichaje(p_id uuid, p_validar boolean, p_comentario text default null)
returns public.fichajes
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_f public.fichajes;
  v_c text := nullif(btrim(coalesce(p_comentario, '')), '');
begin
  if not public.es_admin() then
    raise exception 'Solo Administración valida fichajes.' using errcode = '42501';
  end if;
  select * into v_f from public.fichajes where id = p_id for update;
  if not found then raise exception 'Fichaje no encontrado.'; end if;
  if v_f.estado <> 'pendiente_validar' then
    raise exception 'Ese fichaje no está pendiente de validar.';
  end if;
  if not p_validar and v_c is null then
    raise exception 'Para rechazar hay que escribir el motivo.';
  end if;

  perform set_config('bensol.validando', '1', true);
  update public.fichajes
     set estado = case when p_validar then 'validado' else 'rechazado' end,
         validado_por = public.empleado_id_actual(), validado_en = now(), validacion_comentario = v_c
   where id = p_id
  returning * into v_f;
  perform set_config('bensol.validando', '', true);

  insert into public.fichaje_validaciones (fichaje_id, accion, comentario, estado_antes, por, por_user_id)
  values (p_id, case when p_validar then 'validar' else 'rechazar' end, v_c, 'pendiente_validar',
          public.empleado_id_actual(), auth.uid());
  return v_f;
end $$;
revoke all on function public.validar_fichaje(uuid, boolean, text) from public, anon;
grant execute on function public.validar_fichaje(uuid, boolean, text) to authenticated;

-- 7b · horas de un fichaje rechazado: confirmar (p_minutos null) o fijar las computables
create or replace function public.revisar_horas_fichaje(p_id uuid, p_minutos int, p_motivo text default null)
returns public.fichajes
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_f public.fichajes;
  v_c text := nullif(btrim(coalesce(p_motivo, '')), '');
  v_max int;
begin
  if not public.es_admin() then
    raise exception 'Solo Administración revisa horas.' using errcode = '42501';
  end if;
  select * into v_f from public.fichajes where id = p_id for update;
  if not found then raise exception 'Fichaje no encontrado.'; end if;
  if v_f.estado <> 'rechazado' then raise exception 'Solo se revisan las horas de un fichaje rechazado.'; end if;
  if v_f.salida is null then raise exception 'El fichaje sigue abierto.'; end if;
  v_max := round(extract(epoch from (v_f.salida - v_f.entrada)) / 60.0)::int;
  if p_minutos is not null then
    if p_minutos < 0 or p_minutos > v_max then
      raise exception 'Las horas computables van de 0 a la duración real (% min).', v_max;
    end if;
    if v_c is null then raise exception 'Para quitar o ajustar horas hay que escribir el motivo.'; end if;
  end if;

  perform set_config('bensol.validando', '1', true);
  update public.fichajes
     set horas_computables_min = p_minutos, horas_revisadas_en = now(), horas_revisadas_por = public.empleado_id_actual()
   where id = p_id
  returning * into v_f;
  perform set_config('bensol.validando', '', true);

  insert into public.fichaje_validaciones (fichaje_id, accion, comentario, minutos, estado_antes, por, por_user_id)
  values (p_id, case when p_minutos is null then 'confirmar_horas' else 'ajustar_horas' end, v_c, p_minutos,
          v_f.estado, public.empleado_id_actual(), auth.uid());
  return v_f;
end $$;
revoke all on function public.revisar_horas_fichaje(uuid, int, text) from public, anon;
grant execute on function public.revisar_horas_fichaje(uuid, int, text) to authenticated;

-- 8 · aviso por correo (fichaje-alerta) --------------------------------------------
create or replace function public.fichajes_alerta()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_momento text;
  v_motivo  text;
begin
  if new.estado <> 'pendiente_validar' then return new; end if;
  if tg_op = 'INSERT' then
    v_momento := 'entrada'; v_motivo := new.geo_motivo;
  elsif old.salida is null and new.salida is not null and new.salida_geo_motivo is not null then
    v_momento := 'salida'; v_motivo := new.salida_geo_motivo;
  else
    return new;
  end if;
  -- Encargado sin obra planificada o con la obra sin punto: pendiente, sin correo.
  if v_motivo = 'sin_obra' and exists (select 1 from public.empleados e where e.id = new.empleado_id and e.rol = 'jefe') then
    return new;
  end if;
  begin
    perform net.http_post(
      url     := 'https://qmlweijcckzdtnebhbdj.supabase.co/functions/v1/fichaje-alerta',
      headers := jsonb_build_object('Content-Type', 'application/json',
                   'x-clave', (select decrypted_secret from vault.decrypted_secrets where name = 'avisos_clave')),
      body    := jsonb_build_object('fichaje_id', new.id, 'momento', v_momento)
    );
  exception when others then
    raise notice 'fichaje-alerta: no se pudo avisar: %', sqlerrm;   -- nunca impide fichar
  end;
  return new;
end $$;
revoke all on function public.fichajes_alerta() from public, anon, authenticated;

drop trigger if exists trg_fichajes_z_alerta on public.fichajes;
create trigger trg_fichajes_z_alerta after insert or update on public.fichajes
  for each row execute function public.fichajes_alerta();

-- 9 · un fichaje con validación no se borra ----------------------------------------
drop policy if exists fichajes_delete on public.fichajes;
create policy fichajes_delete on public.fichajes for delete to authenticated
  using (public.es_jefe() and estado = 'ok');

commit;

-- Comprobación (en transacción, con ROLLBACK), como el operario X planificado hoy:
--   begin; update ajustes set valor='on' where clave='fichaje_geo';
--   set local role authenticated; set local request.jwt.claims = '{"sub":"<user_id de X>"}';
--   insert into fichajes (empleado_id, lat, lng, precision_m) values ('<emp X>', 39.57, 2.65, 20) returning estado, distancia_m, geo_motivo;
--   rollback;
--
-- Texto anterior para revertir la política:
--   create policy fichajes_delete on public.fichajes for delete to authenticated using (es_jefe());
