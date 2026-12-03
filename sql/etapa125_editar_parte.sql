-- etapa125_editar_parte (antes etapa121_editar_parte: renumerada porque la 121 ya se usó)
-- APLICADA el 03-12-2026 (la 127 corrige actualizar_parte: sin importe). Aplicar con apply_migration tras revisar. Publicar antes la web
-- (la web solo enseña «Editar» si esta función existe; si no, avisa).
--
-- Qué hace:
--   1. `partes.editado_en` / `partes.editado_por`: última corrección del parte.
--   2. Tabla `parte_ediciones`: registro de cada corrección (quién, cuándo, en
--      qué estado estaba el parte y copia de lo que había antes y lo que se
--      mandó). No se puede cambiar ni borrar desde la app.
--   3. `actualizar_parte(p jsonb)`: corrige descripción, incidencias,
--      observaciones, horas (cuadrilla y mano extra) y materiales en UNA
--      transacción.
--      - Idempotente: `p->>'edicion_id'` (uuid) lo genera el móvil. Si esa
--        edición ya está registrada, devuelve el parte sin tocar nada.
--      - Conflicto: si `p->>'version'` (el actualizado_en que vio el móvil) no
--        coincide con el del servidor, no guarda («ha cambiado mientras…»).
--      - Parte no enviado: lo corrige su autor, el encargado o Administración.
--        Parte enviado: solo Administración. Anulado: nadie.
--      - SECURITY INVOKER: además, valen las políticas RLS de siempre.
--      - Materiales: los que traen `id` del servidor se actualizan (se conserva
--        su importe y su coste en la obra); los que faltan se borran (y su coste
--        con ellos, en cascada); los nuevos se insertan.
--      - Las fotos (Storage) las sube y borra la web después, como al crear.
--   4. Disparador `partes_bloqueo_enviado`: en un parte ya enviado, solo
--      Administración puede cambiar descripción, horas externas, incidencias,
--      observaciones, firma o fecha (mover de obra, marcar revisado, etc. sigue
--      igual). Las Edge Functions (service role, sin usuario) no se ven afectadas.
--   5. RLS: horas, materiales y fotos de un parte ENVIADO solo los cambia
--      Administración (antes también el encargado). El autor podrá borrar del
--      almacén las fotos de su parte no enviado (antes quedaban huérfanas).
--
-- Revertir:
--   drop trigger if exists partes_bloqueo_enviado on public.partes;
--   drop function if exists public.partes_bloqueo_enviado();
--   drop function if exists public.actualizar_parte(jsonb);
--   drop table if exists public.parte_ediciones;
--   alter table public.partes drop column if exists editado_en, drop column if exists editado_por;
--   -- y volver a crear las políticas de la sección 5 con su texto anterior
--   -- (están copiadas al final de este archivo).

alter table public.partes
  add column if not exists editado_en timestamptz,
  add column if not exists editado_por uuid references public.empleados(id) on delete set null;

comment on column public.partes.editado_en is 'Última corrección del parte tras guardarlo (actualizar_parte).';
comment on column public.partes.editado_por is 'Empleado que hizo la última corrección.';

create table if not exists public.parte_ediciones (
  id          uuid primary key,                 -- lo genera el móvil (idempotencia)
  parte_id    uuid not null references public.partes(id) on delete cascade,
  editado_por uuid references public.empleados(id) on delete set null,
  editado_en  timestamptz not null default now(),
  estado      text,                             -- estado del parte al corregirlo
  antes       jsonb not null,
  despues     jsonb not null
);
create index if not exists parte_ediciones_parte_idx on public.parte_ediciones (parte_id, editado_en desc);
comment on table public.parte_ediciones is 'Registro de correcciones de partes ya guardados (etapa121).';

alter table public.parte_ediciones enable row level security;
drop policy if exists parte_ediciones_select on public.parte_ediciones;
create policy parte_ediciones_select on public.parte_ediciones for select to authenticated
  using ((public.es_comercial() and public.ve_parte(parte_id)) or editado_por = public.empleado_id_actual());
drop policy if exists parte_ediciones_insert on public.parte_ediciones;
create policy parte_ediciones_insert on public.parte_ediciones for insert to authenticated
  with check (editado_por = public.empleado_id_actual() and public.ve_parte(parte_id));
-- Sin políticas de update ni delete: el registro no se toca.
revoke all on public.parte_ediciones from anon, public;
grant select, insert on public.parte_ediciones to authenticated;

-- ¿Puede el usuario actual cambiar el contenido de este parte?
create or replace function public.parte_editable(p_parte uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.partes p
     where p.id = p_parte and public.ve_obra(p.obra_id)
       and ((coalesce(p.estado, '') not in ('enviado', 'anulado')
             and (public.es_comercial() or p.autor_id = public.empleado_id_actual()))
         or (p.estado = 'enviado' and public.es_admin())))
$$;
revoke all on function public.parte_editable(uuid) from public, anon;
grant execute on function public.parte_editable(uuid) to authenticated;

create or replace function public.actualizar_parte(p jsonb)
returns jsonb
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v_id     uuid := nullif(p->>'id', '')::uuid;
  v_ed     uuid := nullif(p->>'edicion_id', '')::uuid;
  v_yo     uuid := public.empleado_id_actual();
  v_row    public.partes;
  v_estado text;
  v_antes  jsonb;
  v_uuid   constant text := '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$';
begin
  if v_id is null or v_ed is null then
    raise exception 'actualizar_parte: falta el id del parte o de la edición' using errcode = '22023';
  end if;

  -- Reintento: esta edición ya se guardó.
  if exists (select 1 from public.parte_ediciones where id = v_ed) then
    select * into v_row from public.partes where id = v_id;
    return jsonb_build_object('parte', to_jsonb(v_row), 'ya_existia', true);
  end if;

  select * into v_row from public.partes where id = v_id;
  if not found then
    raise exception 'actualizar_parte: el parte no existe o no lo puedes ver' using errcode = 'P0002';
  end if;
  if v_row.estado = 'enviado' and not public.es_admin() then
    raise exception 'actualizar_parte: parte enviado; solo Administración puede corregirlo' using errcode = '42501';
  end if;
  if not public.parte_editable(v_id) then
    raise exception 'actualizar_parte: no puedes corregir este parte' using errcode = '42501';
  end if;
  -- Bloqueo: dos correcciones a la vez no se pisan (la segunda ve la versión nueva).
  select * into v_row from public.partes where id = v_id for update;
  if not found then
    raise exception 'actualizar_parte: no puedes corregir este parte' using errcode = '42501';
  end if;
  v_estado := v_row.estado;
  if nullif(p->>'version', '') is not null
     and v_row.actualizado_en is distinct from (p->>'version')::timestamptz then
    raise exception 'actualizar_parte: el parte ha cambiado mientras lo editabas' using errcode = 'P0001';
  end if;

  v_antes := jsonb_build_object(
    'descripcion', v_row.descripcion,
    'nivel_incidencia', v_row.nivel_incidencia,
    'incidencia', v_row.incidencia,
    'observaciones_trabajo', v_row.observaciones_trabajo,
    'horas_externas', v_row.horas_externas,
    'horas', (select coalesce(jsonb_agg(jsonb_build_object('empleado_id', h.empleado_id, 'horas', h.horas) order by h.empleado_id), '[]'::jsonb)
                from public.parte_horas h where h.parte_id = v_id),
    'materiales', (select coalesce(jsonb_agg(jsonb_build_object('id', m.id, 'nombre', m.nombre, 'cantidad', m.cantidad, 'compra', m.compra, 'importe', m.importe) order by m.creado_en), '[]'::jsonb)
                     from public.parte_materiales m where m.parte_id = v_id),
    'adjuntos', (select coalesce(jsonb_agg(a.nombre order by a.creado_en), '[]'::jsonb)
                   from public.parte_adjuntos a where a.parte_id = v_id));

  update public.partes set
    descripcion           = case when p ? 'descripcion' then p->>'descripcion' else descripcion end,
    nivel_incidencia      = case when p ? 'nivel_incidencia' then coalesce(nullif(p->>'nivel_incidencia', ''), 'Sin incidencias') else nivel_incidencia end,
    incidencia            = case when p ? 'incidencia' then nullif(p->>'incidencia', '') else incidencia end,
    observaciones_trabajo = case when p ? 'observaciones_trabajo' then nullif(btrim(coalesce(p->>'observaciones_trabajo', '')), '') else observaciones_trabajo end,
    horas_externas        = case when jsonb_typeof(p->'horas_externas') = 'object' then p->'horas_externas' else horas_externas end,
    actualizado_en = now(), editado_en = now(), editado_por = v_yo
  where id = v_id
  returning * into v_row;
  if not found then
    raise exception 'actualizar_parte: no puedes corregir este parte' using errcode = '42501';
  end if;

  if jsonb_typeof(p->'horas') = 'array' then
    delete from public.parte_horas where parte_id = v_id;
    insert into public.parte_horas (parte_id, empleado_id, horas)
    select v_id, (x->>'empleado_id')::uuid, (x->>'horas')::numeric
    from jsonb_array_elements(p->'horas') x
    where nullif(x->>'empleado_id', '') is not null and coalesce((x->>'horas')::numeric, 0) > 0;
  end if;

  if jsonb_typeof(p->'materiales') = 'array' then
    -- Los que ya no vienen se borran (su coste en la obra cae en cascada).
    delete from public.parte_materiales m
     where m.parte_id = v_id
       and m.id not in (select (x->>'id')::uuid from jsonb_array_elements(p->'materiales') x
                         where coalesce(x->>'id', '') ~ v_uuid);
    update public.parte_materiales m set
      nombre = btrim(x->>'nombre'),
      cantidad = nullif(x->>'cantidad', ''),
      compra = coalesce((x->>'compra')::boolean, true)
    from jsonb_array_elements(p->'materiales') x
    where coalesce(x->>'id', '') ~ v_uuid and m.id = (x->>'id')::uuid and m.parte_id = v_id
      and btrim(coalesce(x->>'nombre', '')) <> ''
      and (m.nombre, m.cantidad, m.compra) is distinct from (btrim(x->>'nombre'), nullif(x->>'cantidad', ''), coalesce((x->>'compra')::boolean, true));
    insert into public.parte_materiales (parte_id, nombre, cantidad, compra)
    select v_id, btrim(x->>'nombre'), nullif(x->>'cantidad', ''), coalesce((x->>'compra')::boolean, true)
    from jsonb_array_elements(p->'materiales') x
    where btrim(coalesce(x->>'nombre', '')) <> ''
      and not (coalesce(x->>'id', '') ~ v_uuid
               and exists (select 1 from public.parte_materiales m where m.id = (x->>'id')::uuid and m.parte_id = v_id));
  end if;

  insert into public.parte_ediciones (id, parte_id, editado_por, estado, antes, despues)
  values (v_ed, v_id, v_yo, v_estado, v_antes, p - 'id' - 'edicion_id' - 'version');

  return jsonb_build_object('parte', to_jsonb(v_row), 'ya_existia', false);
end;
$$;

comment on function public.actualizar_parte(jsonb) is
  'Corrige un parte guardado (texto, horas, materiales) en una transacción y lo registra en parte_ediciones. Idempotente por edicion_id. SECURITY INVOKER.';
revoke all on function public.actualizar_parte(jsonb) from public, anon;
grant execute on function public.actualizar_parte(jsonb) to authenticated;

-- 4. Parte enviado: el contenido solo lo cambia Administración.
create or replace function public.partes_bloqueo_enviado()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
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
$$;
drop trigger if exists partes_bloqueo_enviado on public.partes;
create trigger partes_bloqueo_enviado before update on public.partes
  for each row execute function public.partes_bloqueo_enviado();

-- 5. Horas, materiales y fotos: en un parte enviado, solo Administración.
alter policy parte_horas_insert on public.parte_horas with check (public.parte_editable(parte_id));
alter policy parte_horas_update on public.parte_horas using (public.parte_editable(parte_id)) with check (public.parte_editable(parte_id));
alter policy parte_horas_delete on public.parte_horas using (public.parte_editable(parte_id));
alter policy parte_materiales_insert on public.parte_materiales with check (public.parte_editable(parte_id));
alter policy parte_materiales_update on public.parte_materiales using (public.parte_editable(parte_id)) with check (public.parte_editable(parte_id));
alter policy parte_materiales_delete on public.parte_materiales using (public.parte_editable(parte_id));
alter policy parte_adjuntos_insert on public.parte_adjuntos with check (public.parte_editable(parte_id));
alter policy parte_adjuntos_delete on public.parte_adjuntos using (public.parte_editable(parte_id));
-- El autor también puede quitar del almacén las fotos de su parte no enviado.
alter policy partes_archivos_delete on storage.objects using (
  bucket_id = 'partes'
  and exists (select 1 from public.partes p
               where p.id::text = (storage.foldername(objects.name))[1]
                 and (public.es_jefe() or public.parte_editable(p.id))));

-- Texto anterior de las políticas de la sección 5 (para revertir):
--   parte_horas_insert / parte_materiales_insert (with check), *_update (using y with check), *_delete (using):
--     ((es_comercial() AND ve_parte(parte_id)) OR parte_es_mio(parte_id))
--   parte_adjuntos_insert with check:
--     (EXISTS (SELECT 1 FROM partes p WHERE p.id = parte_adjuntos.parte_id AND (es_comercial() OR p.autor_id = empleado_id_actual())))
--   parte_adjuntos_delete using:
--     ((es_comercial() AND ve_parte(parte_id)) OR parte_es_mio(parte_id))
--   partes_archivos_delete using:
--     ((bucket_id = 'partes') AND es_jefe() AND (EXISTS (SELECT 1 FROM partes p WHERE (p.id)::text = (storage.foldername(objects.name))[1])))
