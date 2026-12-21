-- etapa218 · Revisión de etapa216 (presupuesto Marès, MAR-SIS-MEM-002) tras code-review:
--  1) total_venta guarda el total SIN IVA (como en el resto del ERP: venta frente a coste); el total con IVA va en
--     ajustes.ultimo_pdf.total_con_iva.
--  2) Se quita la política de edición directa de presupuestos MARES (dejaba cambiar cualquier columna). IVA y líneas se
--     guardan con presupuesto_fachada_guardar (definer): una transacción, solo presupuestos MARES, y control de
--     versión (updated_at): si otra persona guardó antes, se rechaza.
--  3) Líneas de fachada y emitir solo sobre presupuestos de marca MARES (motor de cada marca por separado).
-- Down: etapa218_presupuesto_mares_revision_down.sql · Prueba: etapa218_presupuesto_mares_revision_prueba.sql

drop policy if exists presupuestos_comercial_mares_edicion on public.presupuestos;

drop policy if exists lineas_fachada_ver on public.presupuesto_lineas_fachada;
drop policy if exists lineas_fachada_alta on public.presupuesto_lineas_fachada;
drop policy if exists lineas_fachada_edicion on public.presupuesto_lineas_fachada;
drop policy if exists lineas_fachada_baja on public.presupuesto_lineas_fachada;
create policy lineas_fachada_ver on public.presupuesto_lineas_fachada for select to authenticated
  using (private.marca_presupuesto(presupuesto_id) = 'MARES' and private.puede('comercial', 'ver', 'MARES'));
create policy lineas_fachada_alta on public.presupuesto_lineas_fachada for insert to authenticated
  with check (private.marca_presupuesto(presupuesto_id) = 'MARES' and private.puede('comercial', 'editar', 'MARES'));
create policy lineas_fachada_edicion on public.presupuesto_lineas_fachada for update to authenticated
  using (private.marca_presupuesto(presupuesto_id) = 'MARES' and private.puede('comercial', 'editar', 'MARES'))
  with check (private.marca_presupuesto(presupuesto_id) = 'MARES' and private.puede('comercial', 'editar', 'MARES'));
create policy lineas_fachada_baja on public.presupuesto_lineas_fachada for delete to authenticated
  using (private.marca_presupuesto(presupuesto_id) = 'MARES' and private.puede('comercial', 'editar', 'MARES'));

create or replace function public.presupuesto_fachada_emitir(p_presupuesto uuid, p_definitivo boolean default false)
 returns jsonb language plpgsql security definer set search_path to ''
as $$
declare v_marca text; t jsonb;
begin
  select marca into v_marca from public.presupuestos where id = p_presupuesto for update;
  if not found or v_marca <> 'MARES' or not (v_marca = any (private.marcas_usuario()::text[])) then
    raise exception 'El presupuesto no existe.' using errcode = 'P0002';
  end if;
  if not private.puede('comercial', 'editar', v_marca) then
    raise exception 'Sin permiso para emitir presupuestos de esta marca.' using errcode = '42501';
  end if;
  t := public.presupuesto_fachada_totales(p_presupuesto);
  if (t ->> 'lineas')::int = 0 then raise exception 'El presupuesto no tiene líneas.' using errcode = '22023'; end if;
  if p_definitivo and (t ->> 'precios_provisionales')::boolean then
    raise exception 'PDF definitivo bloqueado: los precios de % siguen marcados como provisionales.', v_marca using errcode = '22023';
  end if;
  if p_definitivo and (t ->> 'sin_precio')::int > 0 then
    raise exception 'PDF definitivo bloqueado: % partida(s) sin precio.', t ->> 'sin_precio' using errcode = '22023';
  end if;
  update public.presupuestos
     set total_venta = (t ->> 'base')::numeric, updated_at = clock_timestamp(),
         ajustes = ajustes || jsonb_build_object('precios_provisionales', not p_definitivo,
           'ultimo_pdf', jsonb_build_object('at', now(), 'por', auth.uid(), 'definitivo', p_definitivo, 'base', t -> 'base', 'total_con_iva', t -> 'total'))
   where id = p_presupuesto;
  return t;
end $$;
revoke all on function public.presupuesto_fachada_emitir(uuid, boolean) from public, anon;
grant execute on function public.presupuesto_fachada_emitir(uuid, boolean) to authenticated, service_role;

-- Guardar el editor en una transacción. p_lineas: [{id, capitulo, codigo, descripcion, unidad, medicion, precio, coef,
-- tipo_precio, precio_catalogo, notas, orden}] (altas y cambios); p_borrar: ids a quitar; p_version: updated_at leído.
create or replace function public.presupuesto_fachada_guardar(p_presupuesto uuid, p_lineas jsonb, p_borrar uuid[], p_iva numeric, p_version timestamptz)
 returns timestamptz language plpgsql security definer set search_path to ''
as $$
declare v record; v_n int;
begin
  select marca, updated_at into v from public.presupuestos where id = p_presupuesto for update;
  if not found or v.marca <> 'MARES' or not (v.marca = any (private.marcas_usuario()::text[])) then
    raise exception 'El presupuesto no existe.' using errcode = 'P0002';
  end if;
  if not private.puede('comercial', 'editar', 'MARES') then raise exception 'Sin permiso para editar presupuestos de Marès.' using errcode = '42501'; end if;
  if p_version is null or date_trunc('milliseconds', v.updated_at) <> date_trunc('milliseconds', p_version) then
    raise exception 'Otra persona ha guardado este presupuesto mientras lo editabas: recarga la página y repite los cambios.' using errcode = '40001';
  end if;
  if p_iva is not null and p_iva not in (10, 21) then raise exception 'IVA no válido.' using errcode = '22023'; end if;
  delete from public.presupuesto_lineas_fachada where presupuesto_id = p_presupuesto and id = any (coalesce(p_borrar, '{}'));
  if exists (select 1 from jsonb_to_recordset(coalesce(p_lineas, '[]')) x(id uuid)
              join public.presupuesto_lineas_fachada l on l.id = x.id where l.presupuesto_id <> p_presupuesto) then
    raise exception 'Línea de otro presupuesto.' using errcode = '22023';
  end if;
  insert into public.presupuesto_lineas_fachada (id, presupuesto_id, capitulo, codigo, descripcion, unidad, medicion, precio, coef, tipo_precio, precio_catalogo, notas, orden)
  select x.id, p_presupuesto, coalesce(nullif(btrim(x.capitulo), ''), '19 Otros trabajos'), x.codigo, x.descripcion, coalesce(nullif(btrim(x.unidad), ''), 'ud'),
         coalesce(x.medicion, 0), x.precio, coalesce(x.coef, 1), x.tipo_precio, x.precio_catalogo, x.notas, coalesce(x.orden, 0)
    from jsonb_to_recordset(coalesce(p_lineas, '[]')) x(id uuid, capitulo text, codigo text, descripcion text, unidad text, medicion numeric, precio numeric,
         coef numeric, tipo_precio text, precio_catalogo numeric, notas text, orden int)
  on conflict (id) do update set capitulo = excluded.capitulo, codigo = excluded.codigo, descripcion = excluded.descripcion, unidad = excluded.unidad,
    medicion = excluded.medicion, precio = excluded.precio, coef = excluded.coef, tipo_precio = excluded.tipo_precio,
    precio_catalogo = excluded.precio_catalogo, notas = excluded.notas, orden = excluded.orden;
  update public.presupuestos set iva_pct = coalesce(p_iva, iva_pct), updated_at = clock_timestamp() where id = p_presupuesto
  returning updated_at into v.updated_at;
  return v.updated_at;
end $$;
revoke all on function public.presupuesto_fachada_guardar(uuid, jsonb, uuid[], numeric, timestamptz) from public, anon;
grant execute on function public.presupuesto_fachada_guardar(uuid, jsonb, uuid[], numeric, timestamptz) to authenticated, service_role;
