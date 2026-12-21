-- etapa218_presupuesto_mares_revision_prueba
-- Prueba de etapa218 (sobre etapa216 ya aplicada) en una transacción que nunca se confirma: guardar en una transacción
-- con control de versión, total_venta sin IVA, líneas y emitir solo en presupuestos MARES, sin edición directa de
-- presupuestos; aplica la bajada. Datos ficticios. Resultado esperado: ERROR «PRUEBA_OK_TODO».
begin;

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

-- ===== Pruebas =====
do $$
declare v_admin uuid; v_op uuid; v_pre uuid; v_ben uuid; v_ver timestamptz; v_ver2 timestamptz; v_ok boolean; v_n int; t jsonb;
  l1 uuid := gen_random_uuid(); l2 uuid := gen_random_uuid();
begin
  select um.user_id into v_admin from public.usuario_marcas um where um.marca = 'MARES' and um.rol = 'admin' limit 1;
  select id into v_ben from public.presupuestos where marca = 'BENSOL' limit 1;
  if v_admin is null or v_ben is null then raise exception 'FALLO 0'; end if;
  if exists (select 1 from pg_policies where tablename = 'presupuestos' and policyname = 'presupuestos_comercial_mares_edicion') then raise exception 'FALLO 1'; end if;
  insert into public.crm_oportunidades (marca, titulo, direccion, municipio, origen) values ('MARES', 'PRUEBA etapa218', 'C/ Ejemplo 2', 'Palma', 'crm') returning id into v_op;
  perform set_config('request.jwt.claims', json_build_object('sub', v_admin, 'role', 'authenticated')::text, true);
  set local role authenticated;
  v_pre := (public.crm_crear_presupuesto(v_op) ->> 'presupuesto_id')::uuid;
  select updated_at into v_ver from public.presupuestos where id = v_pre;
  v_ver2 := public.presupuesto_fachada_guardar(v_pre, jsonb_build_array(
    jsonb_build_object('id', l1, 'capitulo', '05 Cantos de forjado', 'codigo', 'MF05.02', 'descripcion', 'Canto', 'unidad', 'ml', 'medicion', 80, 'precio', 230, 'coef', 1, 'orden', 10),
    jsonb_build_object('id', l2, 'capitulo', '02 Medios auxiliares', 'codigo', 'MF02.11', 'descripcion', 'Licencia', 'unidad', 'PA', 'medicion', 1, 'precio', null, 'coef', 1, 'orden', 20)), '{}', 21, v_ver);
  select count(*) into v_n from public.presupuesto_lineas_fachada where presupuesto_id = v_pre;
  if v_n <> 2 or (select iva_pct from public.presupuestos where id = v_pre) <> 21 then raise exception 'FALLO 2'; end if;
  v_ok := false; begin perform public.presupuesto_fachada_guardar(v_pre, '[]', '{}', 10, v_ver); exception when serialization_failure then v_ok := true; end;
  if not v_ok then raise exception 'FALLO 3: versión vieja aceptada'; end if;
  perform public.presupuesto_fachada_guardar(v_pre, jsonb_build_array(jsonb_build_object('id', l1, 'capitulo', '05 Cantos de forjado', 'codigo', 'MF05.02', 'descripcion', 'Canto', 'unidad', 'ml', 'medicion', 100, 'precio', 230, 'coef', 1, 'orden', 10)), array[l2], 10, v_ver2);
  select count(*) into v_n from public.presupuesto_lineas_fachada where presupuesto_id = v_pre;
  if v_n <> 1 or (select medicion from public.presupuesto_lineas_fachada where id = l1) <> 100 then raise exception 'FALLO 4'; end if;
  t := public.presupuesto_fachada_emitir(v_pre, false);
  if (select total_venta from public.presupuestos where id = v_pre) <> 23690 or (t ->> 'total')::numeric <> 26059 then raise exception 'FALLO 5: % %', (select total_venta from public.presupuestos where id = v_pre), t; end if;
  raise notice 'OK 1-5 · guardar atómico con versión y total_venta sin IVA';
  v_ok := false; begin insert into public.presupuesto_lineas_fachada (presupuesto_id, capitulo, descripcion) values (v_ben, '99', 'x'); exception when insufficient_privilege then v_ok := true; end;
  if not v_ok then raise exception 'FALLO 6a: línea de fachada en presupuesto BENSOL'; end if;
  v_ok := false; begin perform public.presupuesto_fachada_emitir(v_ben, false); exception when no_data_found then v_ok := true; end;
  if not v_ok then raise exception 'FALLO 6b'; end if;
  v_ok := false; begin perform public.presupuesto_fachada_guardar(v_ben, '[]', '{}', 21, now()); exception when no_data_found then v_ok := true; end;
  if not v_ok then raise exception 'FALLO 6c'; end if;
  reset role;
  raise notice 'OK 6 · motor de fachada solo en presupuestos MARES';
end $$;

-- ===== Bajada =====
-- etapa218_presupuesto_mares_revision_down · vuelve a etapa216 (políticas, emitir con total con IVA) y quita guardar.
drop function if exists public.presupuesto_fachada_guardar(uuid, jsonb, uuid[], numeric, timestamptz);
drop policy if exists lineas_fachada_ver on public.presupuesto_lineas_fachada;
drop policy if exists lineas_fachada_alta on public.presupuesto_lineas_fachada;
drop policy if exists lineas_fachada_edicion on public.presupuesto_lineas_fachada;
drop policy if exists lineas_fachada_baja on public.presupuesto_lineas_fachada;
create policy lineas_fachada_ver on public.presupuesto_lineas_fachada for select to authenticated
  using (private.puede('comercial', 'ver', private.marca_presupuesto(presupuesto_id)));
create policy lineas_fachada_alta on public.presupuesto_lineas_fachada for insert to authenticated
  with check (private.puede('comercial', 'editar', private.marca_presupuesto(presupuesto_id)));
create policy lineas_fachada_edicion on public.presupuesto_lineas_fachada for update to authenticated
  using (private.puede('comercial', 'editar', private.marca_presupuesto(presupuesto_id)))
  with check (private.puede('comercial', 'editar', private.marca_presupuesto(presupuesto_id)));
create policy lineas_fachada_baja on public.presupuesto_lineas_fachada for delete to authenticated
  using (private.puede('comercial', 'editar', private.marca_presupuesto(presupuesto_id)));

create policy presupuestos_comercial_mares_edicion on public.presupuestos for update to authenticated
  using (marca = 'MARES' and private.puede('comercial', 'editar', 'MARES'))
  with check (marca = 'MARES' and private.puede('comercial', 'editar', 'MARES'));

create or replace function public.presupuesto_fachada_emitir(p_presupuesto uuid, p_definitivo boolean default false)
 returns jsonb language plpgsql security definer set search_path to ''
as $$
declare v_marca text; t jsonb;
begin
  select marca into v_marca from public.presupuestos where id = p_presupuesto for update;
  if not found or not (v_marca = any (private.marcas_usuario()::text[])) then raise exception 'El presupuesto no existe.' using errcode = 'P0002'; end if;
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
     set total_venta = (t ->> 'total')::numeric, updated_at = now(),
         ajustes = ajustes || jsonb_build_object('precios_provisionales', not p_definitivo,
           'ultimo_pdf', jsonb_build_object('at', now(), 'por', auth.uid(), 'definitivo', p_definitivo, 'base', t -> 'base', 'total', t -> 'total'))
   where id = p_presupuesto;
  return t;
end $$;
revoke all on function public.presupuesto_fachada_emitir(uuid, boolean) from public, anon;
grant execute on function public.presupuesto_fachada_emitir(uuid, boolean) to authenticated, service_role;


do $$
begin
  if to_regprocedure('public.presupuesto_fachada_guardar(uuid,jsonb,uuid[],numeric,timestamptz)') is not null
     or not exists (select 1 from pg_policies where tablename = 'presupuestos' and policyname = 'presupuestos_comercial_mares_edicion') then
    raise exception 'FALLO bajada';
  end if;
  raise exception 'PRUEBA_OK_TODO';
end $$;
rollback;
