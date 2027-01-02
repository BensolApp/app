-- etapa237 · Obra por medición: espacio aislado TUCUMAN, rol jefe_obra y parte diario por partidas.
-- Qué hace:
--  1) Marca TUCUMAN en el dominio marca_t: solo es un espacio de permisos, no una empresa. No entra en obras,
--     facturas, tesorería, CRM ni informes: la obra vive en tablas propias (med_*).
--  2) Rol jefe_obra («Jefe de obra»), distinto de jefe («Encargado»). Solo existe dentro de TUCUMAN, y en TUCUMAN
--     no hay otro rol de empleado. Administración de BENSOL recibe acceso al espacio.
--  3) med_obras, med_obra_jefes (quién lleva cada obra), med_partidas, med_partida_precios, med_partes,
--     med_parte_lineas, med_parte_fotos, med_parte_ediciones y med_importaciones (rastro). Los partes solo se escriben
--     con med_guardar_parte y el presupuesto con med_importar.
--     El jefe de obra ve TODO lo de las obras que tiene asignadas (precios incluidos) y carga su presupuesto; de otras
--     obras, nada. Asignar, dar accesos y cambiar el calendario de la obra, solo Administración.
--  4) Cierra a jefe_obra lo que hoy está abierto a cualquier usuario con sesión: ajustes, calendario laboral,
--     archivos de los demás buckets y el alta propia de fichajes, partes, documentos, pedidos y notas. Nadie más cambia.
-- Reglas del parte: uno por día y autor; el día es el de la obra (su zona horaria); el jefe de obra lo edita solo ese
-- día; después, solo Administración y con motivo. Pasarse de la medición avisa y deja guardar.
-- Down: etapa237_obra_medicion_down.sql · Prueba: etapa237_obra_medicion_prueba.sql

set local lock_timeout = '5s';

-- 1) Espacio y rol ------------------------------------------------------------
alter domain public.marca_t drop constraint marca_t_check;
alter domain public.marca_t add constraint marca_t_check
  check (value = any (array['BENSOL', 'MARES', 'PIONEROS', 'VERA', 'TUCUMAN']));

alter table public.empleados drop constraint empleados_rol_check;
alter table public.empleados add constraint empleados_rol_check
  check (rol = any (array['operario', 'jefe', 'admin', 'presupuestos', 'colaborador', 'jefe_obra']));
alter table public.empleados add constraint empleados_jefe_obra_espacio
  check ((rol = 'jefe_obra') = (marca::text = 'TUCUMAN'));
alter table public.usuario_marcas add constraint usuario_marcas_espacio
  check (case when marca::text = 'TUCUMAN' then rol in ('admin', 'jefe_obra') else rol <> 'jefe_obra' end);

insert into public.usuario_marcas (user_id, marca, rol)
select user_id, 'TUCUMAN', 'admin' from public.usuario_marcas where marca::text = 'BENSOL' and rol = 'admin'
on conflict (user_id, marca) do nothing;

-- 2) Tablas -------------------------------------------------------------------
create table public.med_obras (
  id uuid primary key default gen_random_uuid(),
  marca public.marca_t not null default 'TUCUMAN' check (marca::text = 'TUCUMAN'),
  nombre text not null check (btrim(nombre) <> ''),
  ubicacion text,
  moneda text not null default 'USD' check (moneda in ('USD', 'EUR', 'ARS')),
  zona text not null default 'America/Argentina/Tucuman',
  inicio date not null,
  dias_laborables smallint[] not null default '{1,2,3,4,5}' check (dias_laborables <@ '{1,2,3,4,5,6,7}'::smallint[]),  -- 1 = lunes
  dias_libres date[] not null default '{}',                                       -- festivos y días sin trabajo
  activa boolean not null default true,
  creado_en timestamptz not null default now()
);
create table public.med_obra_jefes (
  obra_id uuid not null references public.med_obras (id) on delete cascade,
  empleado_id uuid not null references public.empleados (id) on delete cascade,
  creado_en timestamptz not null default now(),
  primary key (obra_id, empleado_id)
);
create table public.med_partidas (
  id uuid primary key default gen_random_uuid(),
  obra_id uuid not null references public.med_obras (id),
  capitulo_codigo text not null default '',
  capitulo text not null default '',
  codigo text not null check (btrim(codigo) <> ''),
  resumen text not null,
  unidad text not null default '',
  medicion numeric not null check (medicion >= 0 and medicion < 1e9),
  orden integer not null default 0,
  activa boolean not null default true,
  unique (obra_id, capitulo_codigo, codigo)
);
create table public.med_partida_precios (
  partida_id uuid primary key references public.med_partidas (id) on delete cascade,
  precio numeric not null check (precio > -1e9 and precio < 1e9)
);
create table public.med_partes (
  id uuid primary key,
  obra_id uuid not null references public.med_obras (id),
  fecha date not null,
  autor_id uuid not null references public.empleados (id),
  personal integer not null check (personal between 0 and 999),
  incidencias text not null default '' check (length(incidencias) <= 4000),
  creado_en timestamptz not null default now(),
  actualizado_en timestamptz not null default clock_timestamp(),
  unique (obra_id, fecha, autor_id)
);
create table public.med_parte_lineas (
  parte_id uuid not null references public.med_partes (id) on delete cascade,
  partida_id uuid not null references public.med_partidas (id),
  cantidad numeric not null check (cantidad > 0 and cantidad < 1e9),
  primary key (parte_id, partida_id)
);
create index med_parte_lineas_partida on public.med_parte_lineas (partida_id);
create table public.med_parte_fotos (
  id uuid primary key default gen_random_uuid(),
  parte_id uuid not null references public.med_partes (id) on delete cascade,
  ruta text not null unique,
  creado_en timestamptz not null default now()
);
create index med_parte_fotos_parte on public.med_parte_fotos (parte_id);
create table public.med_parte_ediciones (
  id bigint generated always as identity primary key,
  parte_id uuid not null references public.med_partes (id) on delete cascade,
  en timestamptz not null default clock_timestamp(),
  por uuid,
  motivo text not null default '',
  antes jsonb,
  despues jsonb
);
create index med_parte_ediciones_parte on public.med_parte_ediciones (parte_id);

create table public.med_importaciones (
  id bigint generated always as identity primary key,
  obra_id uuid not null references public.med_obras (id),
  en timestamptz not null default now(),
  por uuid,
  autor text not null default '',
  moneda text not null,
  resumen jsonb not null,
  filas jsonb not null                                     -- el presupuesto tal como se cargó: se puede volver a él
);
create index med_importaciones_obra on public.med_importaciones (obra_id);

-- Obras del espacio que ve esta sesión: Administración, todas; el jefe de obra, las que tiene asignadas.
create function private.med_mis_obras() returns uuid[]
 language sql stable security definer set search_path to ''
as $$
  select coalesce(array_agg(o.id), '{}') from public.med_obras o
   where private.es_admin_marca('TUCUMAN')
      or (public.rol_actual() = 'jefe_obra' and 'TUCUMAN' = any (private.marcas_usuario())
          and exists (select 1 from public.med_obra_jefes j where j.obra_id = o.id and j.empleado_id = public.empleado_id_actual()))
$$;

-- Quién lleva las mismas obras (definer: una política de empleados no puede leer med_obra_jefes, que lee empleados).
create function private.med_companeros() returns uuid[]
 language sql stable security definer set search_path to ''
as $$
  select coalesce(array_agg(j.empleado_id), '{}') from public.med_obra_jefes j where j.obra_id = any (private.med_mis_obras())
$$;

-- ¿Puede esta sesión cambiar el parte ahora?
create function private.med_parte_editable(p_parte uuid) returns boolean
 language sql stable security definer set search_path to ''
as $$
  select exists (
    select 1 from public.med_partes p join public.med_obras o on o.id = p.obra_id
     where p.id = p_parte and o.id = any (private.med_mis_obras())
       and (private.es_admin_marca('TUCUMAN')
            or (p.autor_id = public.empleado_id_actual() and p.fecha = (now() at time zone o.zona)::date)))
$$;
-- Lo mismo desde la ruta del archivo: <obra>/<parte>/<foto>
create function private.med_foto_editable(p_ruta text) returns boolean
 language sql stable security definer set search_path to ''
as $$
  select exists (select 1 from public.med_partes p
                  where p_ruta ~ ('^' || p.obra_id || '/' || p.id || '/[A-Za-z0-9_-]+\.(jpg|png|webp)$')
                    and private.med_parte_editable(p.id))
$$;

-- 3) Permisos -----------------------------------------------------------------
alter table public.med_obras enable row level security;
alter table public.med_obra_jefes enable row level security;
alter table public.med_importaciones enable row level security;
alter table public.med_partidas enable row level security;
alter table public.med_partida_precios enable row level security;
alter table public.med_partes enable row level security;
alter table public.med_parte_lineas enable row level security;
alter table public.med_parte_fotos enable row level security;
alter table public.med_parte_ediciones enable row level security;
revoke all on public.med_obras, public.med_obra_jefes, public.med_importaciones, public.med_partidas, public.med_partida_precios, public.med_partes,
  public.med_parte_lineas, public.med_parte_fotos, public.med_parte_ediciones from public, anon, authenticated;
grant select on public.med_obras, public.med_obra_jefes, public.med_importaciones, public.med_partidas, public.med_partida_precios, public.med_partes,
  public.med_parte_lineas, public.med_parte_fotos, public.med_parte_ediciones to authenticated;
grant insert (nombre, ubicacion, moneda, zona, inicio, dias_laborables) on public.med_obras to authenticated;
grant update (nombre, ubicacion, inicio, dias_laborables, dias_libres, activa) on public.med_obras to authenticated;
grant insert (obra_id, empleado_id), delete on public.med_obra_jefes to authenticated;
grant insert (parte_id, ruta), delete on public.med_parte_fotos to authenticated;

create policy med_ver on public.med_obras for select to authenticated using (id = any ((select private.med_mis_obras())::uuid[]) or (select private.es_admin_marca('TUCUMAN')));
create policy med_alta on public.med_obras for insert to authenticated with check ((select private.es_admin_marca('TUCUMAN')));
create policy med_edicion on public.med_obras for update to authenticated
  using ((select private.es_admin_marca('TUCUMAN'))) with check ((select private.es_admin_marca('TUCUMAN')));
create policy med_ver on public.med_obra_jefes for select to authenticated using (obra_id = any ((select private.med_mis_obras())::uuid[]));
create policy med_alta on public.med_obra_jefes for insert to authenticated with check ((select private.es_admin_marca('TUCUMAN'))
  and exists (select 1 from public.empleados e where e.id = empleado_id and e.rol = 'jefe_obra'));
create policy med_baja on public.med_obra_jefes for delete to authenticated using ((select private.es_admin_marca('TUCUMAN')));
create policy med_ver on public.med_importaciones for select to authenticated using (obra_id = any ((select private.med_mis_obras())::uuid[]));
create policy med_ver on public.med_partidas for select to authenticated using (obra_id = any ((select private.med_mis_obras())::uuid[]));
create policy med_ver on public.med_partes for select to authenticated using (obra_id = any ((select private.med_mis_obras())::uuid[]));
-- Las hijas se ven si se ve su partida o su parte (con su propia política).
create policy med_ver on public.med_partida_precios for select to authenticated using (exists (select 1 from public.med_partidas p where p.id = partida_id));
create policy med_ver on public.med_parte_lineas for select to authenticated using (exists (select 1 from public.med_partes p where p.id = parte_id));
create policy med_ver on public.med_parte_fotos for select to authenticated using (exists (select 1 from public.med_partes p where p.id = parte_id));
create policy med_alta on public.med_parte_fotos for insert to authenticated
  with check (private.med_parte_editable(parte_id) and split_part(ruta, '/', 2) = parte_id::text and private.med_foto_editable(ruta));
create policy med_baja on public.med_parte_fotos for delete to authenticated using (private.med_parte_editable(parte_id));
create policy med_ver on public.med_parte_ediciones for select to authenticated using (exists (select 1 from public.med_partes p where p.id = parte_id));

-- Fotos: bucket propio y privado
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('medicion', 'medicion', false, 10485760, array['image/jpeg', 'image/png', 'image/webp']);
create policy medicion_ver on storage.objects for select to authenticated
  using (bucket_id = 'medicion' and (storage.foldername(name))[1] = any ((select private.med_mis_obras())::text[]));
create policy medicion_alta on storage.objects for insert to authenticated
  with check (bucket_id = 'medicion' and private.med_foto_editable(name));
create policy medicion_baja on storage.objects for delete to authenticated
  using (bucket_id = 'medicion' and private.med_foto_editable(name));

-- El jefe de obra no lee nada más: lo que hoy ve cualquier usuario con sesión se le cierra solo a él.
create policy med_jefe_obra_solo on storage.objects as restrictive for all to authenticated
  using (bucket_id = 'medicion' or (select public.rol_actual()) is distinct from 'jefe_obra')
  with check (bucket_id = 'medicion' or (select public.rol_actual()) is distinct from 'jefe_obra');
-- (y las tablas donde cualquier empleado puede apuntar lo suyo: fichajes, partes, documentos, pedidos y notas)
do $$
declare t text;
begin
  foreach t in array array['ajustes', 'festivos', 'jornada_laboral', 'documentos', 'fichajes', 'partes', 'material_pedidos', 'notas_equipo'] loop
    execute format('create policy med_jefe_obra_no on public.%I as restrictive for all to authenticated using ((select public.rol_actual()) is distinct from ''jefe_obra'')', t);
  end loop;
end $$;

-- De personas, solo su ficha y la de quien lleva las mismas obras.
create policy med_jefe_obra_solo on public.empleados as restrictive for select to authenticated
  using ((select public.rol_actual()) is distinct from 'jefe_obra' or user_id = (select auth.uid())
         or id = any ((select private.med_companeros())::uuid[]));

-- La pantalla de entrada se pide sin sesión. El jefe de obra no sale en la lista «¿Quién eres?» (la ven todos los de
-- BENSOL): escribe su nombre una vez, entrada_por_nombre lo localiza si es exacto, y ese móvil ya lo recuerda.
create function public.entrada_por_nombre(p_nombre text) returns table(id uuid, nombre text, marca text)
 language sql stable security definer set search_path to ''
as $$
  select e.id, e.nombre, e.marca::text from public.empleados e
   where e.rol = 'jefe_obra' and e.activo is not false and e.user_id is not null and length(btrim(p_nombre)) >= 5
     and lower(btrim(p_nombre)) in (lower(btrim(e.nombre)), lower(btrim(e.nombre_completo)))
   limit 1
$$;
revoke all on function public.entrada_por_nombre(text) from public;
grant execute on function public.entrada_por_nombre(text) to anon, authenticated;
create or replace function public.lista_login(p_marca text default 'BENSOL'::text)
 returns table(id uuid, nombre text, rol text, avatar_emoji text)
 language sql stable security definer set search_path to 'public'
as $function$
  select e.id, e.nombre, e.rol, e.avatar_emoji from public.empleados e
  where e.activo is not false and e.rol not in ('admin', 'jefe_obra') and e.marca = p_marca order by e.nombre
$function$;

-- 4) Lecturas -----------------------------------------------------------------
-- Avance por partida, sin precios.
create view public.v_med_avance with (security_invoker = true) as
select p.id, p.obra_id, p.capitulo_codigo, p.capitulo, p.codigo, p.resumen, p.unidad, p.medicion, p.orden, p.activa,
       coalesce(e.ejecutado, 0) as ejecutado, e.ultimo
  from public.med_partidas p
  left join (select l.partida_id, sum(l.cantidad) as ejecutado, max(a.fecha) as ultimo
               from public.med_parte_lineas l join public.med_partes a on a.id = l.parte_id group by 1) e on e.partida_id = p.id
 where p.activa or e.ejecutado > 0;
-- Días laborables ya pasados (hora de la obra) sin ningún parte.
create view public.v_med_dias_sin_parte with (security_invoker = true) as
select o.id as obra_id, d::date as fecha
  from public.med_obras o
 cross join lateral generate_series(o.inicio::timestamp, ((now() at time zone o.zona)::date - 1)::timestamp, interval '1 day') d
 where o.activa
   and extract(isodow from d)::smallint = any (o.dias_laborables)
   and not (d::date = any (o.dias_libres))
   and not exists (select 1 from public.med_partes p where p.obra_id = o.id and p.fecha = d::date);
-- Hoy en la obra: el móvil puede ir en otra hora.
create view public.v_med_hoy with (security_invoker = true) as
select o.id as obra_id, (now() at time zone o.zona)::date as hoy from public.med_obras o;
revoke all on public.v_med_avance, public.v_med_dias_sin_parte, public.v_med_hoy from public, anon, authenticated;
grant select on public.v_med_avance, public.v_med_dias_sin_parte, public.v_med_hoy to authenticated;

-- 5) Escrituras ---------------------------------------------------------------
create function private.med_parte_json(p_parte uuid) returns jsonb
 language sql stable security definer set search_path to ''
as $$
  select jsonb_build_object('personal', p.personal, 'incidencias', p.incidencias, 'lineas',
           coalesce((select jsonb_object_agg(l.partida_id, l.cantidad) from public.med_parte_lineas l where l.parte_id = p.id), '{}'))
    from public.med_partes p where p.id = p_parte
$$;

-- p: { id, obra_id, fecha, personal, incidencias, lineas: [{ partida_id, cantidad }], version, motivo, autor_id }
-- version = actualizado_en leído (vacío si es nuevo). motivo y autor_id, solo Administración.
create function public.med_guardar_parte(p jsonb) returns jsonb
 language plpgsql security definer set search_path to ''
as $$
declare
  v_admin boolean := private.es_admin_marca('TUCUMAN');
  v_yo uuid := public.empleado_id_actual();
  v_id uuid := (p ->> 'id')::uuid;
  v_fecha date := (p ->> 'fecha')::date;
  v_motivo text := btrim(coalesce(p ->> 'motivo', ''));
  v_incid text := btrim(coalesce(p ->> 'incidencias', ''));
  v_lineas jsonb := coalesce(p -> 'lineas', '[]');
  v_autor uuid; v_hoy date; v_obra public.med_obras; v_parte public.med_partes; v_antes jsonb; v_exceso jsonb;
begin
  if not coalesce((p ->> 'obra_id')::uuid = any (private.med_mis_obras()), false) then raise exception 'Sin permiso para esta obra.' using errcode = '42501'; end if;
  select * into v_obra from public.med_obras where id = (p ->> 'obra_id')::uuid and activa;
  if not found then raise exception 'La obra no existe o está cerrada.' using errcode = 'P0002'; end if;
  if v_id is null or v_fecha is null then raise exception 'Faltan datos del parte.' using errcode = '22023'; end if;
  v_hoy := (now() at time zone v_obra.zona)::date;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('med_parte:' || v_obra.id || v_fecha, 237));

  select * into v_parte from public.med_partes where id = v_id for update;
  if found then
    if v_parte.obra_id <> v_obra.id or v_parte.fecha <> v_fecha then
      raise exception 'El parte es de otra obra o de otro día.' using errcode = '22023';
    end if;
    if not v_admin and v_parte.autor_id <> v_yo then raise exception 'El parte es de otra persona.' using errcode = '42501'; end if;
  end if;
  if not v_admin and v_fecha <> v_hoy then
    raise exception 'El parte solo se hace y se cambia el mismo día. Para otro día, pídelo a Administración.' using errcode = '42501';
  end if;
  if v_fecha > v_hoy then raise exception 'Ese día todavía no ha llegado en la obra.' using errcode = '22023'; end if;
  if v_admin and v_motivo = '' then raise exception 'Escribe el motivo del cambio.' using errcode = '22023'; end if;
  if jsonb_typeof(v_lineas) <> 'array' then raise exception 'Las mediciones no son válidas.' using errcode = '22023'; end if;
  if jsonb_array_length(v_lineas) = 0 and v_incid = '' then
    raise exception 'Pon al menos una medición o explica en incidencias por qué no hay.' using errcode = '22023';
  end if;
  if exists (select 1 from jsonb_array_elements(v_lineas) l
              where not exists (select 1 from public.med_partidas m
                                 where m.id = (l ->> 'partida_id')::uuid and m.obra_id = v_obra.id
                                   and (m.activa or exists (select 1 from public.med_parte_lineas x where x.parte_id = v_id and x.partida_id = m.id)))) then
    raise exception 'Hay una partida que no es de esta obra.' using errcode = '22023';
  end if;

  if v_parte.id is not null then
    if v_parte.actualizado_en is distinct from (p ->> 'version')::timestamptz then
      raise exception 'El parte ha cambiado mientras lo editabas. Vuelve a abrirlo.' using errcode = '40001';
    end if;
    v_antes := private.med_parte_json(v_id);
    update public.med_partes set personal = (p ->> 'personal')::int, incidencias = v_incid, actualizado_en = clock_timestamp() where id = v_id;
    delete from public.med_parte_lineas where parte_id = v_id;
  else
    v_autor := case when v_admin then coalesce((p ->> 'autor_id')::uuid, v_yo) else v_yo end;
    if v_autor <> v_yo and not exists (select 1 from public.med_obra_jefes x where x.obra_id = v_obra.id and x.empleado_id = v_autor) then
      raise exception 'El autor no es jefe de obra de esta obra.' using errcode = '22023';
    end if;
    if exists (select 1 from public.med_partes x where x.obra_id = v_obra.id and x.fecha = v_fecha and x.autor_id = v_autor) then
      raise exception 'Ya hay un parte de ese día. Ábrelo para cambiarlo.' using errcode = '23505';
    end if;
    insert into public.med_partes (id, obra_id, fecha, autor_id, personal, incidencias)
    values (v_id, v_obra.id, v_fecha, v_autor, (p ->> 'personal')::int, v_incid);
  end if;
  insert into public.med_parte_lineas (parte_id, partida_id, cantidad)
  select v_id, (l ->> 'partida_id')::uuid, (l ->> 'cantidad')::numeric from jsonb_array_elements(v_lineas) l;
  insert into public.med_parte_ediciones (parte_id, por, motivo, antes, despues)
  values (v_id, auth.uid(), v_motivo, v_antes, private.med_parte_json(v_id));

  select coalesce(jsonb_agg(jsonb_build_object('partida_id', m.id, 'codigo', m.codigo, 'unidad', m.unidad,
           'medicion', m.medicion, 'ejecutado', s.t)), '[]') into v_exceso
    from public.med_partidas m
    join (select partida_id, sum(cantidad) t from public.med_parte_lineas group by 1) s on s.partida_id = m.id
   where s.t > m.medicion and m.id in (select partida_id from public.med_parte_lineas where parte_id = v_id);
  return jsonb_build_object('id', v_id, 'version', (select actualizado_en from public.med_partes where id = v_id), 'exceso', v_exceso);
end $$;

-- Rastro de las fotos que se añaden o se quitan.
create function private.med_foto_rastro() returns trigger
 language plpgsql security definer set search_path to ''
as $$
begin
  if tg_op = 'INSERT' then
    insert into public.med_parte_ediciones (parte_id, por, motivo, despues) values (new.parte_id, auth.uid(), 'Foto añadida', to_jsonb(new.ruta));
  elsif exists (select 1 from public.med_partes where id = old.parte_id) then
    insert into public.med_parte_ediciones (parte_id, por, motivo, antes) values (old.parte_id, auth.uid(), 'Foto quitada', to_jsonb(old.ruta));
  end if;
  return null;
end $$;
create trigger med_foto_rastro after insert or delete on public.med_parte_fotos for each row execute function private.med_foto_rastro();

-- Presupuesto: p_filas = [{ capitulo_codigo, capitulo, codigo, resumen, unidad, medicion, precio }].
-- Con p_aplicar = false solo cuenta lo que cambiaría. Lo que ya no viene se desactiva: nunca se borra.
create function public.med_importar(p_obra uuid, p_filas jsonb, p_moneda text, p_aplicar boolean default false) returns jsonb
 language plpgsql security definer set search_path to ''
as $$
declare r jsonb; v_mal text;
begin
  if not coalesce(p_obra = any (private.med_mis_obras()), false) then raise exception 'Sin permiso para el presupuesto de esta obra.' using errcode = '42501'; end if;
  perform 1 from public.med_obras where id = p_obra for update;
  if not found then raise exception 'La obra no existe.' using errcode = 'P0002'; end if;
  if jsonb_typeof(p_filas) is distinct from 'array' or jsonb_array_length(p_filas) = 0 then
    raise exception 'El archivo no tiene partidas.' using errcode = '22023';
  end if;
  create temp table med_imp on commit drop as
  select btrim(coalesce(f ->> 'capitulo_codigo', '')) cc, btrim(coalesce(f ->> 'capitulo', '')) cap, btrim(f ->> 'codigo') cod,
         btrim(f ->> 'resumen') res, btrim(coalesce(f ->> 'unidad', '')) ud, (f ->> 'medicion')::numeric med, (f ->> 'precio')::numeric pre, n::int n
    from jsonb_array_elements(p_filas) with ordinality t(f, n);
  select string_agg(x.cod, ', ') into v_mal from (select cod from pg_temp.med_imp group by cc, cod having count(*) > 1 limit 5) x;
  if v_mal is not null then raise exception 'Códigos repetidos en el mismo capítulo: %', v_mal using errcode = '22023'; end if;
  if exists (select 1 from pg_temp.med_imp where coalesce(cod, '') = '' or coalesce(res, '') = '' or med is null or pre is null) then
    raise exception 'Hay partidas sin código, resumen, medición o precio.' using errcode = '22023';
  end if;
  select string_agg(m.codigo, ', ') into v_mal
    from public.med_partidas m join pg_temp.med_imp i on i.cc = m.capitulo_codigo and i.cod = m.codigo
   where m.obra_id = p_obra and m.unidad <> i.ud and exists (select 1 from public.med_parte_lineas l where l.partida_id = m.id);
  if v_mal is not null then raise exception 'Cambia la unidad de partidas que ya tienen avance: %', v_mal using errcode = '22023'; end if;

  select jsonb_build_object(
    'partidas', count(*), 'total', round(sum(i.med * i.pre), 2),
    'nuevas', count(*) filter (where m.id is null),
    'cambian', count(*) filter (where m.id is not null and (m.medicion, m.resumen, m.unidad, pr.precio, m.activa) is distinct from (i.med, i.res, i.ud, i.pre, true)),
    'se_quitan', (select count(*) from public.med_partidas q where q.obra_id = p_obra and q.activa
                   and not exists (select 1 from pg_temp.med_imp j where j.cc = q.capitulo_codigo and j.cod = q.codigo)),
    'se_quitan_con_avance', (select count(*) from public.med_partidas q where q.obra_id = p_obra and q.activa
                   and exists (select 1 from public.med_parte_lineas l where l.partida_id = q.id)
                   and not exists (select 1 from pg_temp.med_imp j where j.cc = q.capitulo_codigo and j.cod = q.codigo)))
    into r
    from pg_temp.med_imp i
    left join public.med_partidas m on m.obra_id = p_obra and m.capitulo_codigo = i.cc and m.codigo = i.cod
    left join public.med_partida_precios pr on pr.partida_id = m.id;

  if p_aplicar then
    update public.med_obras set moneda = p_moneda where id = p_obra;
    update public.med_partidas q set activa = false where q.obra_id = p_obra and q.activa
       and not exists (select 1 from pg_temp.med_imp j where j.cc = q.capitulo_codigo and j.cod = q.codigo);
    insert into public.med_partidas (obra_id, capitulo_codigo, capitulo, codigo, resumen, unidad, medicion, orden)
    select p_obra, cc, cap, cod, res, ud, med, n from pg_temp.med_imp
    on conflict (obra_id, capitulo_codigo, codigo) do update
      set capitulo = excluded.capitulo, resumen = excluded.resumen, unidad = excluded.unidad, medicion = excluded.medicion,
          orden = excluded.orden, activa = true;
    insert into public.med_partida_precios (partida_id, precio)
    select m.id, i.pre from pg_temp.med_imp i
      join public.med_partidas m on m.obra_id = p_obra and m.capitulo_codigo = i.cc and m.codigo = i.cod
    on conflict (partida_id) do update set precio = excluded.precio;
    insert into public.med_importaciones (obra_id, por, autor, moneda, resumen, filas)
    values (p_obra, auth.uid(), coalesce((select nombre from public.empleados where user_id = auth.uid() limit 1), ''), p_moneda, r, p_filas);
  end if;
  drop table pg_temp.med_imp;
  return r || jsonb_build_object('aplicado', p_aplicar);
end $$;

revoke all on function public.med_guardar_parte(jsonb), public.med_importar(uuid, jsonb, text, boolean) from public, anon;
grant execute on function public.med_guardar_parte(jsonb), public.med_importar(uuid, jsonb, text, boolean) to authenticated;
revoke all on function private.med_mis_obras(), private.med_companeros(), private.med_parte_editable(uuid), private.med_foto_editable(text),
  private.med_parte_json(uuid), private.med_foto_rastro() from public, anon, authenticated;
grant execute on function private.med_mis_obras(), private.med_companeros(), private.med_parte_editable(uuid), private.med_foto_editable(text) to authenticated;
