-- etapa189_teso_clasificar_tope
-- R5 (BEN-SIS-MEM-015), revisión de dinero. teso_clasificar_movimiento (etapa141):
--  1. Al conciliar el movimiento con el gasto de su factura, inserta least(pendiente del gasto,
--     libre del movimiento), como ya hace teso_conciliar_lote (etapa152), y nada si queda <= 0,01 €.
--     Antes insertaba abs(importe) sin mirar lo ya conciliado: una factura a medio pagar o un
--     movimiento mayor que la factura dejaban el gasto conciliado de más.
--  2. Rechaza un factura_id que ya tenga OTRO movimiento (no descartado): una factura, un movimiento.
--     Consecuencia: una factura pagada en dos transferencias se registra con la factura en una y la
--     otra se concilia desde Tesorería › Conciliación (teso_conciliar_lote), no desde aquí.
-- Misma firma, mismo security invoker y search_path; CREATE OR REPLACE conserva los permisos
-- (authenticated y service_role; anon no). Sin cambios de tablas ni RLS.
-- Vuelta atrás: etapa189_teso_clasificar_tope_down.sql (definición anterior exacta).
-- Prueba: etapa189_teso_clasificar_tope_prueba.sql (en transacción con rollback).
CREATE OR REPLACE FUNCTION public.teso_clasificar_movimiento(p_mov uuid, p_datos jsonb, p_regla jsonb DEFAULT NULL::jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare v_fac uuid := nullif(p_datos->>'factura_id','')::uuid; v_gasto uuid; v_imp numeric;
        v_pend numeric; v_libre numeric; v_conc numeric; v_total numeric;
begin
  if v_fac is not null and exists (select 1 from public.teso_movimientos
       where factura_id = v_fac and id <> p_mov and estado <> 'ignorado') then
    raise exception 'Esa factura ya la paga otro movimiento. Si es un pago en varias veces, concílialo desde Conciliación.';
  end if;
  update public.teso_movimientos set
    estado = coalesce(p_datos->>'estado', estado), tipo = nullif(p_datos->>'tipo',''),
    tercero_id = nullif(p_datos->>'tercero_id','')::uuid, obra_id = nullif(p_datos->>'obra_id','')::uuid,
    factura_id = v_fac, base = nullif(p_datos->>'base','')::numeric, nota = nullif(p_datos->>'nota',''),
    actualizado_en = now()
  where id = p_mov returning importe into v_imp;
  if not found then raise exception 'Movimiento % no existe o sin permiso', p_mov; end if;
  if v_fac is not null and p_datos->>'estado' = 'clasificado' then
    select id, total into v_gasto, v_total from public.teso_gastos where factura_id = v_fac order by creado_en limit 1 for update;
    if v_gasto is not null and not exists (select 1 from public.teso_conciliacion where movimiento_id = p_mov) then
      v_pend := abs(v_total) - coalesce((select sum(abs(c.importe)) from public.teso_conciliacion c where c.gasto_id = v_gasto), 0);
      v_libre := abs(v_imp);   -- el movimiento no tiene conciliación (comprobado arriba)
      v_conc := round(least(v_pend, v_libre), 2);
      if v_conc > 0.01 then
        insert into public.teso_conciliacion (gasto_id, movimiento_id, importe) values (v_gasto, p_mov, v_conc);
      end if;
    end if;
  end if;
  if p_regla is not null and length(trim(p_regla->>'patron')) >= 3 then
    insert into public.teso_reglas (marca, patron, tipo, tercero_id, obra_id)
    values (p_regla->>'marca', trim(p_regla->>'patron'), p_regla->>'tipo',
            nullif(p_regla->>'tercero_id','')::uuid, nullif(p_regla->>'obra_id','')::uuid);
  end if;
end $function$;
