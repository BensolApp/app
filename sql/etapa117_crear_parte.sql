-- etapa117_crear_parte
-- SIN APLICAR. Aplicar con apply_migration tras revisar.
--
-- Qué hace:
--   1. Añade a `partes` la columna `cliente_ausente` (boolean, por defecto false):
--      distingue «cliente no presente» de «no se pidió firma» también después de
--      enviar el parte (el estado pasa a 'enviado' y se perdía la diferencia).
--   2. Crea `crear_parte(p jsonb)`: guarda el parte con sus horas, materiales,
--      avance de fases y reparto por partidas en UNA sola llamada y en una sola
--      transacción (o todo o nada).
--      - Idempotente: el id del parte (uuid) lo genera el móvil y viaja en
--        p->>'id'. Si ese parte ya existe, se devuelve tal cual sin insertar nada;
--        así reintentar tras un corte de red no duplica.
--      - SECURITY INVOKER: corre con los permisos de quien llama, así que se
--        aplican las mismas políticas RLS que hoy en partes, parte_horas,
--        parte_materiales, parte_fases y parte_reparto. Los disparadores
--        existentes (parte_desde_plan, obra_arranca_con_parte, aplicar_avance_parte,
--        coste_desde_parte_material) se ejecutan igual que antes.
--      - Las fotos (Storage) quedan fuera: la web las sube después, con el id ya
--        guardado.
--      Devuelve {"parte": <fila de partes>, "ya_existia": true|false}.
--   La web usa esta función si existe y, si no, sigue con el guardado en varias
--   llamadas de siempre: se puede aplicar antes o después de publicar la web.
-- Permisos: execute solo para authenticated; se retira a public y anon.
--
-- Revertir:
--   drop function if exists public.crear_parte(jsonb);
--   alter table public.partes drop column if exists cliente_ausente;

alter table public.partes
  add column if not exists cliente_ausente boolean not null default false;

comment on column public.partes.cliente_ausente is
  'true si se pidió la firma y el cliente no estaba presente (parte emitido sin su firma).';

create or replace function public.crear_parte(p jsonb)
returns jsonb
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v_id  uuid := nullif(p->>'id', '')::uuid;
  v_row public.partes;
begin
  if v_id is null then
    raise exception 'crear_parte: falta el id del parte' using errcode = '22023';
  end if;

  -- Reintento: el parte ya se guardó entero en una llamada anterior.
  select * into v_row from public.partes where id = v_id;
  if found then
    return jsonb_build_object('parte', to_jsonb(v_row), 'ya_existia', true);
  end if;

  begin
    insert into public.partes (
      id, obra_id, fecha, autor_id, descripcion, nivel_incidencia, incidencia,
      observaciones, firmante, firma, email_cliente, estado, actualizado_en,
      horas_externas, planificacion_id, zona_ejecucion, observaciones_trabajo,
      cliente_ausente)
    values (
      v_id,
      nullif(p->>'obra_id', '')::uuid,
      coalesce(nullif(p->>'fecha', '')::date, current_date),
      nullif(p->>'autor_id', '')::uuid,
      p->>'descripcion',
      coalesce(nullif(p->>'nivel_incidencia', ''), 'Sin incidencias'),
      nullif(p->>'incidencia', ''),
      nullif(p->>'observaciones', ''),
      nullif(p->>'firmante', ''),
      nullif(p->>'firma', ''),
      nullif(p->>'email_cliente', ''),
      coalesce(nullif(p->>'estado', ''), 'guardado'),
      now(),
      coalesce(case when jsonb_typeof(p->'horas_externas') = 'object' then p->'horas_externas' end, '{}'::jsonb),
      nullif(p->>'planificacion_id', '')::uuid,
      nullif(left(btrim(coalesce(p->>'zona_ejecucion', '')), 80), ''),
      nullif(btrim(coalesce(p->>'observaciones_trabajo', '')), ''),
      coalesce((p->>'cliente_ausente')::boolean, false))
    returning * into v_row;
  exception when unique_violation then
    -- Dos envíos a la vez con el mismo id: gana el primero.
    select * into v_row from public.partes where id = v_id;
    if found then
      return jsonb_build_object('parte', to_jsonb(v_row), 'ya_existia', true);
    end if;
    raise;
  end;

  insert into public.parte_horas (parte_id, empleado_id, horas)
  select v_id, nullif(x->>'empleado_id', '')::uuid, (x->>'horas')::numeric
  from jsonb_array_elements(coalesce(p->'horas', '[]'::jsonb)) x;

  insert into public.parte_materiales (parte_id, nombre, cantidad, compra)
  select v_id, btrim(x->>'nombre'), nullif(x->>'cantidad', ''), coalesce((x->>'compra')::boolean, true)
  from jsonb_array_elements(coalesce(p->'materiales', '[]'::jsonb)) x
  where btrim(coalesce(x->>'nombre', '')) <> '';

  insert into public.parte_fases (parte_id, fase_id, pct_antes, pct_despues)
  select v_id, (x->>'fase_id')::uuid, coalesce((x->>'pct_antes')::int, 0), (x->>'pct_despues')::int
  from jsonb_array_elements(coalesce(p->'fases', '[]'::jsonb)) x;

  insert into public.parte_reparto (parte_id, capitulo_id, partida_id, texto_mano, horas)
  select v_id, nullif(x->>'capitulo_id', '')::uuid, nullif(x->>'partida_id', '')::uuid,
         nullif(x->>'texto_mano', ''), (x->>'horas')::numeric
  from jsonb_array_elements(coalesce(p->'reparto', '[]'::jsonb)) x;

  return jsonb_build_object('parte', to_jsonb(v_row), 'ya_existia', false);
end;
$$;

comment on function public.crear_parte(jsonb) is
  'Guarda un parte con sus filas hijas en una transacción. Idempotente por id. SECURITY INVOKER (respeta RLS).';

revoke all on function public.crear_parte(jsonb) from public;
revoke all on function public.crear_parte(jsonb) from anon;
grant execute on function public.crear_parte(jsonb) to authenticated;
