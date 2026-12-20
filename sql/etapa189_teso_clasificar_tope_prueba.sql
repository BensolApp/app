-- etapa189_teso_clasificar_tope_prueba: prueba de etapa189 SIN dejar rastro. Todo va dentro de una
-- transacción que acaba en ROLLBACK: aplica la función nueva, crea datos ficticios (cuenta, facturas,
-- gastos y movimientos «PRUEBA etapa189», todos BENSOL), comprueba y lo deshace todo.
-- Ejecutar entero (SQL editor o execute_sql). Si algo falla, sale un error «FALLO …»; si no, avisos «OK …».
begin;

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

do $prueba$
declare c uuid; f1 uuid; f2 uuid; g1 uuid; g2 uuid; m1 uuid; m2 uuid; m3 uuid; m4 uuid; m5 uuid; n numeric; k int; err text;
  d jsonb := '{"estado":"clasificado","tipo":"material","tercero_id":"","obra_id":"","base":"","nota":"PRUEBA etapa189"}';
begin
  insert into public.teso_cuentas (marca, nombre, tipo) values ('BENSOL', 'PRUEBA etapa189', 'empresa') returning id into c;
  insert into public.facturas_recibidas (marca, proveedor, numero, total, base, iva) values ('BENSOL', 'PRUEBA etapa189', 'P189-1', 100, 82.64, 17.36) returning id into f1;
  insert into public.facturas_recibidas (marca, proveedor, numero, total, base, iva) values ('BENSOL', 'PRUEBA etapa189', 'P189-2', 100, 82.64, 17.36) returning id into f2;
  insert into public.teso_gastos (marca, factura_id, fecha, base, iva, total) values ('BENSOL', f1, current_date, 82.64, 17.36, 100) returning id into g1;
  insert into public.teso_gastos (marca, factura_id, fecha, base, iva, total) values ('BENSOL', f2, current_date, 82.64, 17.36, 100) returning id into g2;
  insert into public.teso_movimientos (cuenta_id, f_operacion, importe, huella, concepto) values
    (c, current_date, -60, 'p189-m1', 'PRUEBA etapa189') returning id into m1;
  insert into public.teso_movimientos (cuenta_id, f_operacion, importe, huella, concepto) values
    (c, current_date, -100, 'p189-m2', 'PRUEBA etapa189') returning id into m2;
  insert into public.teso_movimientos (cuenta_id, f_operacion, importe, huella, concepto) values
    (c, current_date, -100, 'p189-m3', 'PRUEBA etapa189') returning id into m3;
  insert into public.teso_movimientos (cuenta_id, f_operacion, importe, huella, concepto) values
    (c, current_date, -30, 'p189-m4', 'PRUEBA etapa189') returning id into m4;
  insert into public.teso_movimientos (cuenta_id, f_operacion, importe, huella, concepto) values
    (c, current_date, -100, 'p189-m5', 'PRUEBA etapa189') returning id into m5;

  -- 1 · movimiento menor que la factura: concilia lo del movimiento (60), no más
  perform public.teso_clasificar_movimiento(m1, d || jsonb_build_object('factura_id', f1));
  select sum(importe) into n from public.teso_conciliacion where movimiento_id = m1;
  if n is distinct from 60 then raise exception 'FALLO 1: conciliado % (esperado 60)', n; end if;
  raise notice 'OK 1: movimiento de 60 sobre factura de 100 concilia 60';

  -- 2 · otra vez el mismo movimiento con su factura: se puede, y no duplica la conciliación
  perform public.teso_clasificar_movimiento(m1, d || jsonb_build_object('factura_id', f1));
  select count(*) into k from public.teso_conciliacion where movimiento_id = m1;
  if k <> 1 then raise exception 'FALLO 2: % conciliaciones del mismo movimiento', k; end if;
  raise notice 'OK 2: volver a guardar el mismo movimiento no duplica';

  -- 3 · otro movimiento con la misma factura: rechazado (clasificado y provisional)
  begin
    perform public.teso_clasificar_movimiento(m2, d || jsonb_build_object('factura_id', f1));
    raise exception 'FALLO 3: se aceptó una factura que ya paga otro movimiento';
  exception when others then
    get stacked diagnostics err = message_text;
    if err like 'FALLO%' then raise exception '%', err; end if;
  end;
  begin
    perform public.teso_clasificar_movimiento(m2, d || jsonb_build_object('factura_id', f1, 'estado', 'provisional'));
    raise exception 'FALLO 3b: se aceptó (provisional) una factura que ya paga otro movimiento';
  exception when others then
    get stacked diagnostics err = message_text;
    if err like 'FALLO%' then raise exception '%', err; end if;
  end;
  select count(*) into k from public.teso_conciliacion where movimiento_id = m2;
  if k <> 0 or (select factura_id from public.teso_movimientos where id = m2) is not null then raise exception 'FALLO 3c: el rechazo dejó cambios'; end if;
  raise notice 'OK 3: factura ya usada por otro movimiento, rechazada sin cambios';

  -- 4 · gasto ya conciliado en parte (30 por otro lado): movimiento de 100 concilia solo los 70 que faltan
  insert into public.teso_conciliacion (gasto_id, movimiento_id, importe) values (g2, m4, 30);
  perform public.teso_clasificar_movimiento(m3, d || jsonb_build_object('factura_id', f2));
  select sum(importe) into n from public.teso_conciliacion where movimiento_id = m3;
  if n is distinct from 70 then raise exception 'FALLO 4: conciliado % (esperado 70)', n; end if;
  select sum(importe) into n from public.teso_conciliacion where gasto_id = g2;
  if n > 100 then raise exception 'FALLO 4b: gasto conciliado de más (%)', n; end if;
  raise notice 'OK 4: tope al pendiente del gasto (70), gasto nunca por encima de su total';

  -- 5 · un movimiento descartado con la factura no bloquea; y con el gasto ya cuadrado no se concilia nada
  update public.teso_movimientos set factura_id = null where id = m3;   -- libera f2 (su conciliación de 70 sigue)
  update public.teso_movimientos set estado = 'ignorado', factura_id = f2 where id = m5;
  perform public.teso_clasificar_movimiento(m2, d || jsonb_build_object('factura_id', f2));
  select count(*) into k from public.teso_conciliacion where movimiento_id = m2;
  if k <> 0 then raise exception 'FALLO 5: concilió un gasto ya cuadrado'; end if;
  select sum(importe) into n from public.teso_conciliacion where gasto_id = g2;
  if n <> 100 then raise exception 'FALLO 5b: gasto conciliado %', n; end if;
  raise notice 'OK 5: descartado no bloquea; gasto ya cuadrado no se concilia de más';

  -- 6 · sin factura clasifica como antes
  perform public.teso_clasificar_movimiento(m4, d || jsonb_build_object('factura_id', ''));
  if (select estado from public.teso_movimientos where id = m4) <> 'clasificado' then raise exception 'FALLO 6: sin factura no clasifica'; end if;
  raise notice 'OK 6: sin factura clasifica como antes';
  raise notice 'TODO OK (se deshace con el rollback)';
end
$prueba$;

rollback;
