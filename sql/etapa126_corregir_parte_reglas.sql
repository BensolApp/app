-- etapa126_corregir_parte_reglas
-- APLICADA el 03-12-2026 (la 127 corrige actualizar_parte: sin importe). Requiere la etapa125_editar_parte aplicada antes.
--
-- Qué hace (respuestas de Benjamín a las preguntas del PR #18):
--   1. Parte FIRMADO por el cliente (firma guardada) y aún no enviado: solo
--      Administración puede corregirlo (el cliente firmó ese contenido).
--   2. El rol presupuestos NO puede corregir partes.
--   3. `actualizar_parte` acepta `reparto` (array de {capitulo_id, partida_id,
--      texto_mano, horas}): si viene, sustituye el reparto por partidas del
--      parte en la misma transacción (y queda en el registro antes/después).
--   Las reglas 1 y 2 se comprueban en `parte_corregible()`, que SOLO usa
--   `actualizar_parte`. No se tocan `parte_editable()` ni las políticas de
--   horas/materiales/fotos: `crear_parte` inserta las horas después de guardar
--   la firma y esas políticas tienen que seguir dejándole.
--   4. RLS de `parte_reparto`: borrar e insertar también cuando el parte es
--      editable (`parte_editable`), para poder sustituir el reparto al corregir.
--      Antes borrar era solo de Administración. Actualizar sigue siendo solo de
--      Administración (reclasificar). `anon` sin acceso nuevo.
--
-- Revertir:
--   volver a crear actualizar_parte con el texto de sql/etapa125_editar_parte.sql;
--   drop function if exists public.parte_corregible(uuid);
--   alter policy parte_reparto_delete on public.parte_reparto using (public.es_admin());
--   alter policy parte_reparto_insert on public.parte_reparto with check
--     ((public.es_comercial() and public.ve_parte(parte_id)) or public.parte_es_mio(parte_id));

-- ¿Puede el usuario actual CORREGIR este parte con actualizar_parte?
create or replace function public.parte_corregible(p_parte uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.partes p
     where p.id = p_parte and public.ve_obra(p.obra_id)
       and coalesce(p.estado, '') <> 'anulado'
       and (public.es_admin()
         or (coalesce(p.estado, '') <> 'enviado'
             and nullif(btrim(coalesce(p.firma, '')), '') is null
             and coalesce(public.rol_actual(), '') <> 'presupuestos'
             and (public.es_jefe() or p.autor_id = public.empleado_id_actual()))))
$$;
revoke all on function public.parte_corregible(uuid) from public, anon;
grant execute on function public.parte_corregible(uuid) to authenticated;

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
  if nullif(btrim(coalesce(v_row.firma, '')), '') is not null and not public.es_admin() then
    raise exception 'actualizar_parte: parte firmado por el cliente; solo Administración puede corregirlo' using errcode = '42501';
  end if;
  if not public.parte_corregible(v_id) or not public.parte_editable(v_id) then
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
    'reparto', (select coalesce(jsonb_agg(jsonb_build_object('capitulo_id', r.capitulo_id, 'partida_id', r.partida_id, 'texto_mano', r.texto_mano, 'horas', r.horas) order by r.created_at), '[]'::jsonb)
                  from public.parte_reparto r where r.parte_id = v_id),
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

  -- Reparto por partidas: si viene, se sustituye entero.
  if jsonb_typeof(p->'reparto') = 'array' then
    delete from public.parte_reparto where parte_id = v_id;
    insert into public.parte_reparto (parte_id, capitulo_id, partida_id, texto_mano, horas)
    select v_id, nullif(x->>'capitulo_id', '')::uuid, nullif(x->>'partida_id', '')::uuid,
           nullif(left(btrim(coalesce(x->>'texto_mano', '')), 120), ''), (x->>'horas')::numeric
    from jsonb_array_elements(p->'reparto') x
    where coalesce((x->>'horas')::numeric, 0) > 0;
  end if;

  insert into public.parte_ediciones (id, parte_id, editado_por, estado, antes, despues)
  values (v_ed, v_id, v_yo, v_estado, v_antes, p - 'id' - 'edicion_id' - 'version');

  return jsonb_build_object('parte', to_jsonb(v_row), 'ya_existia', false);
end;
$$;

comment on function public.actualizar_parte(jsonb) is
  'Corrige un parte guardado (texto, horas, materiales, reparto) en una transacción y lo registra en parte_ediciones. Idempotente por edicion_id. SECURITY INVOKER. Firmado o enviado: solo Administración; presupuestos no (etapa126).';
revoke all on function public.actualizar_parte(jsonb) from public, anon;
grant execute on function public.actualizar_parte(jsonb) to authenticated;

-- 4. Reparto: sustituible mientras el parte sea editable.
alter policy parte_reparto_delete on public.parte_reparto using (public.es_admin() or public.parte_editable(parte_id));
alter policy parte_reparto_insert on public.parte_reparto with check (public.parte_editable(parte_id));
