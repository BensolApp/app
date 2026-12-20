-- etapa189_teso_clasificar_tope_down: vuelta atrás de etapa189. Restaura EXACTAMENTE la definición
-- anterior de teso_clasificar_movimiento (pg_get_functiondef en producción, 20-12-2026; etapa141).
-- Los permisos no cambian (CREATE OR REPLACE los conserva).
CREATE OR REPLACE FUNCTION public.teso_clasificar_movimiento(p_mov uuid, p_datos jsonb, p_regla jsonb DEFAULT NULL::jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare v_fac uuid := nullif(p_datos->>'factura_id','')::uuid; v_gasto uuid; v_imp numeric;
begin
  update public.teso_movimientos set
    estado = coalesce(p_datos->>'estado', estado), tipo = nullif(p_datos->>'tipo',''),
    tercero_id = nullif(p_datos->>'tercero_id','')::uuid, obra_id = nullif(p_datos->>'obra_id','')::uuid,
    factura_id = v_fac, base = nullif(p_datos->>'base','')::numeric, nota = nullif(p_datos->>'nota',''),
    actualizado_en = now()
  where id = p_mov returning importe into v_imp;
  if not found then raise exception 'Movimiento % no existe o sin permiso', p_mov; end if;
  if v_fac is not null and p_datos->>'estado' = 'clasificado' then
    select id into v_gasto from public.teso_gastos where factura_id = v_fac order by creado_en limit 1;
    if v_gasto is not null and not exists (select 1 from public.teso_conciliacion where movimiento_id = p_mov) then
      insert into public.teso_conciliacion (gasto_id, movimiento_id, importe) values (v_gasto, p_mov, abs(v_imp));
    end if;
  end if;
  if p_regla is not null and length(trim(p_regla->>'patron')) >= 3 then
    insert into public.teso_reglas (marca, patron, tipo, tercero_id, obra_id)
    values (p_regla->>'marca', trim(p_regla->>'patron'), p_regla->>'tipo',
            nullif(p_regla->>'tercero_id','')::uuid, nullif(p_regla->>'obra_id','')::uuid);
  end if;
end $function$;
