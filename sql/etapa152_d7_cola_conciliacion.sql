-- etapa152_d7_cola_conciliacion (BEN-SIS-MEM-002 · D7, E4). Requiere etapa141 (v_factura_pago,
-- teso_clasificar_movimiento) y etapa151 (imputación de las líneas). Facturas: solo BENSOL (Marès va aparte).
-- Qué hace (aditiva; solo vistas y funciones):
--   v_conciliacion_propuestas: cada gasto con importe sin conciliar ↔ movimientos de banco de su misma marca
--     con el mismo importe (±0,01) y fecha ±45 días que aún tengan importe libre. Si gasto y movimiento
--     tienen tercero (o NIF) y no coinciden, no se propone. rango 1 = la mejor (mismo tercero y menos días).
--   v_facturas_sin_gasto: facturas recibidas revisadas sin gasto, con el gasto sin factura que mejor
--     encaja (mismo total ±0,01, fecha ±45 días, mismo tercero primero).
--   teso_conciliar_lote(p_pares jsonb): acepta propuestas en bloque [{gasto_id, movimiento_id}] en una
--     transacción; vuelve a comprobar importe, marca y saldo libre en el servidor. Devuelve {hechos, saltados}.
--   teso_factura_a_gasto(...): enlaza la factura a un gasto existente sin factura, o crea su gasto con una
--     línea imputada (obra o «general» con motivo, y categoría). Así «pagada» sale de la conciliación.
-- Permisos: security_invoker en vistas y funciones: RLS de teso_* (solo es_admin()). anon sin acceso.
-- Verificación: en una transacción con ROLLBACK, aceptar 1 propuesta → 1 fila en teso_conciliacion y
--   v_factura_pago de su factura pasa a «pagada»; repetir → saltados = 1 (no duplica).
-- DOWN:
--   drop function if exists public.teso_factura_a_gasto(uuid, uuid, text, uuid, text);
--   drop function if exists public.teso_conciliar_lote(jsonb);
--   drop view if exists public.v_facturas_sin_gasto; drop view if exists public.v_conciliacion_propuestas;

create or replace view public.v_conciliacion_propuestas with (security_invoker = true) as
with g as (
  select g.id, g.marca, g.fecha, g.total, g.tercero_id, g.concepto, g.numero, g.pagador, t.nif,
         round(abs(g.total) - coalesce((select sum(abs(c.importe)) from public.teso_conciliacion c where c.gasto_id = g.id), 0), 2) pendiente
    from public.teso_gastos g left join public.teso_terceros t on t.id = g.tercero_id
), m as (
  select m.id, cu.marca, m.cuenta_id, m.f_operacion, m.importe, m.concepto, m.ordenante, m.tercero_id, t.nif,
         round(abs(m.importe) - coalesce((select sum(abs(c.importe)) from public.teso_conciliacion c where c.movimiento_id = m.id), 0), 2) libre
    from public.teso_movimientos m join public.teso_cuentas cu on cu.id = m.cuenta_id
    left join public.teso_terceros t on t.id = m.tercero_id
   where m.importe < 0 and m.estado <> 'ignorado'
), p as (
  select g.id gasto_id, g.marca, g.fecha gasto_fecha, g.total gasto_total, g.pendiente, g.tercero_id gasto_tercero_id,
         g.concepto gasto_concepto, g.numero gasto_numero, g.pagador,
         m.id movimiento_id, m.cuenta_id, m.f_operacion, m.importe mov_importe, m.concepto mov_concepto, m.ordenante mov_ordenante,
         abs(m.f_operacion - g.fecha) dias,
         (g.tercero_id is not null and g.tercero_id = m.tercero_id) or (g.nif is not null and g.nif = m.nif) mismo_tercero
    from g join m on m.marca = g.marca
   where g.pendiente > 0.01 and m.libre > 0.01
     and abs(abs(m.importe) - abs(g.total)) <= 0.01
     and m.f_operacion between g.fecha - 45 and g.fecha + 45
     and not (g.tercero_id is not null and m.tercero_id is not null and g.tercero_id <> m.tercero_id
              and (g.nif is null or m.nif is null or g.nif <> m.nif))
)
select p.*,
       row_number() over (partition by p.gasto_id order by p.mismo_tercero desc, p.dias, p.movimiento_id) rango,
       count(*) over (partition by p.movimiento_id) gastos_mismo_mov
  from p;

create or replace view public.v_facturas_sin_gasto with (security_invoker = true) as
select f.id factura_id, f.marca, f.proveedor, f.numero, f.fecha, f.base, f.iva, f.total, f.obra_id, f.tercero_id,
       f.categoria, f.imputacion, f.motivo_general, f.drive_url,
       c.gasto_id gasto_propuesto_id, c.fecha gasto_fecha, c.total gasto_total, c.concepto gasto_concepto, c.n candidatos
  from public.facturas_recibidas f
  left join lateral (
    select g.id gasto_id, g.fecha, g.total, g.concepto, count(*) over () n
      from public.teso_gastos g
     where g.factura_id is null and g.marca = f.marca and abs(g.total - f.total) <= 0.01
       and g.fecha between f.fecha - 45 and f.fecha + 45
     order by (g.tercero_id is not null and g.tercero_id = f.tercero_id) desc, abs(g.fecha - f.fecha), g.id
     limit 1) c on true
 where f.marca = 'BENSOL' and f.estado <> 'pendiente_revision' and coalesce(f.total, 0) <> 0
   and not exists (select 1 from public.teso_gastos g where g.factura_id = f.id);

revoke all on public.v_conciliacion_propuestas, public.v_facturas_sin_gasto from anon;
grant select on public.v_conciliacion_propuestas, public.v_facturas_sin_gasto to authenticated;

create or replace function public.teso_conciliar_lote(p_pares jsonb) returns jsonb
language plpgsql security invoker set search_path = '' as $$
declare
  v_par jsonb; v_g public.teso_gastos; v_m public.teso_movimientos; v_marca text;
  v_pend numeric; v_libre numeric; v_imp numeric; v_hechos int := 0; v_saltados int := 0;
begin
  if jsonb_typeof(p_pares) <> 'array' or jsonb_array_length(p_pares) > 500 then
    raise exception 'p_pares tiene que ser una lista de hasta 500 pares.';
  end if;
  for v_par in select * from jsonb_array_elements(p_pares) loop
    select * into v_g from public.teso_gastos where id = (v_par->>'gasto_id')::uuid for update;
    select * into v_m from public.teso_movimientos where id = (v_par->>'movimiento_id')::uuid for update;
    if v_g.id is null or v_m.id is null then raise exception 'Gasto o movimiento no existe o sin permiso.'; end if;
    select marca into v_marca from public.teso_cuentas where id = v_m.cuenta_id;
    if v_marca is distinct from v_g.marca then raise exception 'Gasto y movimiento son de marcas distintas.'; end if;
    if abs(abs(v_m.importe) - abs(v_g.total)) > 0.01 then raise exception 'El importe del movimiento no coincide con el del gasto.'; end if;
    v_pend := abs(v_g.total) - coalesce((select sum(abs(c.importe)) from public.teso_conciliacion c where c.gasto_id = v_g.id), 0);
    v_libre := abs(v_m.importe) - coalesce((select sum(abs(c.importe)) from public.teso_conciliacion c where c.movimiento_id = v_m.id), 0);
    v_imp := round(least(v_pend, v_libre), 2);
    if v_imp <= 0.01 then v_saltados := v_saltados + 1; continue; end if;
    insert into public.teso_conciliacion (gasto_id, movimiento_id, importe) values (v_g.id, v_m.id, v_imp);
    v_hechos := v_hechos + 1;
  end loop;
  return jsonb_build_object('hechos', v_hechos, 'saltados', v_saltados);
end $$;
revoke all on function public.teso_conciliar_lote(jsonb) from public, anon;
grant execute on function public.teso_conciliar_lote(jsonb) to authenticated;

create or replace function public.teso_factura_a_gasto(p_factura uuid, p_gasto uuid default null, p_categoria text default null,
                                                       p_obra uuid default null, p_motivo text default null) returns uuid
language plpgsql security invoker set search_path = '' as $$
declare v_f public.facturas_recibidas; v_g public.teso_gastos; v_id uuid; v_base numeric; v_cat text; v_obra uuid; v_mot text;
begin
  select * into v_f from public.facturas_recibidas where id = p_factura for update;
  if v_f.id is null then raise exception 'Factura no existe o sin permiso.'; end if;
  if v_f.marca <> 'BENSOL' then raise exception 'Solo facturas de BENSOL.'; end if;
  if v_f.estado = 'pendiente_revision' then raise exception 'Revisa la factura antes de pasarla a gasto.'; end if;
  if exists (select 1 from public.teso_gastos where factura_id = p_factura) then raise exception 'Esa factura ya tiene gasto.'; end if;
  if p_gasto is not null then
    select * into v_g from public.teso_gastos where id = p_gasto for update;
    if v_g.id is null then raise exception 'Gasto no existe o sin permiso.'; end if;
    if v_g.factura_id is not null then raise exception 'Ese gasto ya tiene otra factura.'; end if;
    if v_g.marca <> v_f.marca then raise exception 'Gasto y factura son de marcas distintas.'; end if;
    if abs(v_g.total - v_f.total) > 0.01 then raise exception 'El total del gasto no coincide con el de la factura.'; end if;
    update public.teso_gastos set factura_id = v_f.id, tercero_id = coalesce(tercero_id, v_f.tercero_id),
           numero = coalesce(numero, v_f.numero), drive_url = coalesce(drive_url, v_f.drive_url), doc_tipo = 'factura',
           estado = 'completo', actualizado_en = now()
     where id = v_g.id;
    return v_g.id;
  end if;
  v_cat := coalesce(nullif(p_categoria, ''), v_f.categoria);
  if v_cat is null then raise exception 'Elige la categoría del gasto.'; end if;
  v_mot := nullif(btrim(coalesce(p_motivo, '')), '');
  v_obra := case when v_mot is not null then null else coalesce(p_obra, v_f.obra_id) end;
  if v_obra is null and v_mot is null then raise exception 'Elige la obra o «Estructura / general» con el motivo.'; end if;
  v_base := coalesce(v_f.base, v_f.total - coalesce(v_f.iva, 0));
  insert into public.teso_gastos (marca, tercero_id, factura_id, doc_tipo, numero, fecha, concepto, base, iva, total,
                                  deducible, pagador, drive_url, estado, creado_por)
  values (v_f.marca, v_f.tercero_id, v_f.id, 'factura', v_f.numero, coalesce(v_f.fecha, current_date),
          coalesce(v_f.concepto, v_f.proveedor), v_base, coalesce(v_f.iva, v_f.total - v_base), v_f.total,
          true, 'bensol', v_f.drive_url, 'completo', public.empleado_id_actual())
  returning id into v_id;
  insert into public.teso_gasto_lineas (gasto_id, obra_id, imputacion, motivo_general, categoria, importe)
  values (v_id, v_obra, case when v_obra is null then 'general' else 'obra' end, v_mot, v_cat, v_base);
  return v_id;
end $$;
revoke all on function public.teso_factura_a_gasto(uuid, uuid, text, uuid, text) from public, anon;
grant execute on function public.teso_factura_a_gasto(uuid, uuid, text, uuid, text) to authenticated;
