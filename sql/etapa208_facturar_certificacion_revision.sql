-- etapa208 · Ajustes de revisión (code-review S7) a certificacion_factura_calculo y certificacion_facturar (MEM-020)
-- 1) Permiso por empresa: private.es_admin_marca(marca de la certificación), no el es_admin() global.
-- 2) No se factura la cert. N si hay una anterior emitida sin factura (el anticipo se descontaría dos veces);
--    candado (advisory lock) por obra mientras se factura (dos facturas a la vez).
-- 3) Regularización negativa: devuelve como mucho lo ya amortizado / retenido; se valida también al facturar.
-- 4) IVA 0 solo con inversión del sujeto pasivo.
-- Bajada: volver a las funciones de etapa206 (copiarlas de etapa206_facturar_certificacion.sql).
create or replace function public.certificacion_factura_calculo(p_cert uuid)
 returns jsonb language plpgsql stable set search_path = ''
as $$
declare
  c public.certificaciones; k public.obra_condiciones_factura;
  v_act numeric; v_amort_prev numeric; v_ret_prev numeric; v_pend numeric; v_tope numeric;
  v_amort numeric := 0; v_ret numeric := 0; v_base numeric; v_tipo numeric; v_reg text; v_senal boolean;
begin
  select * into c from public.certificaciones where id = p_cert;
  if c.id is null then raise exception 'Certificación no encontrada'; end if;
  if not (select private.es_admin_marca(c.marca)) then raise exception 'Solo administración de la empresa de la obra'; end if;
  select * into k from public.obra_condiciones_factura where obra_id = c.obra_id and marca = c.marca;
  v_act := coalesce(c.importe_actual, 0);
  -- certificaciones anteriores de la obra con su factura (si la tienen)
  with prev as (
    select x.importe_actual act, f.base, f.amortizacion_anticipo am, f.retencion_garantia rg,
           round(coalesce(x.importe_actual, 0) * coalesce(x.retencion_pct, 0) / 100, 2) ret_cert
      from public.certificaciones x
      left join public.facturas_emitidas f on f.certificacion_id = x.id and f.estado = 'emitida'
     where x.obra_id = c.obra_id and x.marca = c.marca and x.estado = 'emitida' and x.numero < c.numero)
  select coalesce(sum(case when base is null then 0 when am is not null then am
                          else greatest(0, act - base - ret_cert) end), 0),
         coalesce(sum(case when am is not null then rg else ret_cert end), 0)
    into v_amort_prev, v_ret_prev from prev;
  v_ret_prev := v_ret_prev + coalesce((select sum(g.importe) from public.obra_garantias g
     where g.obra_id = c.obra_id and g.marca = c.marca and g.tipo = 'retencion' and g.fecha <= c.fecha), 0);
  v_senal := exists (select 1 from public.certificaciones x where x.obra_id = c.obra_id and x.marca = c.marca
                       and x.estado <> 'borrador' and coalesce(x.retencion_pct, 0) <> 0)
          or exists (select 1 from public.obra_garantias g where g.obra_id = c.obra_id and g.marca = c.marca)
          or exists (select 1 from public.facturas_emitidas f where f.obra_id = c.obra_id and f.marca = c.marca
                       and f.estado = 'emitida' and f.certificacion_id is null
                       and coalesce(f.clave_operacion, '') ~* '(anticipo|adelanto|a cuenta)');
  v_pend := greatest(0, coalesce(k.anticipo_importe, 0) - v_amort_prev);
  if k.obra_id is not null then
    if v_act >= 0 then
      v_amort := least(round(v_act * k.anticipo_pct / 100, 2), v_pend);
      v_tope := greatest(0, round(c.importe_origen * k.retencion_pct / 100, 2) - v_ret_prev);
      v_ret := least(round(v_act * k.retencion_pct / 100, 2), v_tope);
    else   -- regularización negativa: devuelve en proporción
      v_amort := greatest(round(v_act * k.anticipo_pct / 100, 2), -v_amort_prev);
      v_ret := greatest(round(v_act * k.retencion_pct / 100, 2), -v_ret_prev);
    end if;
  end if;
  v_reg := coalesce(k.regimen_iva, 'ordinario');
  v_tipo := case when v_reg = 'isp' then 0 else coalesce(k.tipo_iva, 21) end;
  v_base := v_act - v_amort - v_ret;
  return jsonb_build_object(
    'certificacion', c.numero,
    'sin_facturar_antes', (select string_agg(x.numero::text, ', ' order by x.numero) from public.certificaciones x
       where x.obra_id = c.obra_id and x.marca = c.marca and x.estado = 'emitida' and x.numero < c.numero and coalesce(x.importe_actual, 0) <> 0
         and not exists (select 1 from public.facturas_emitidas f where f.certificacion_id = x.id and f.estado = 'emitida')), 'actual', v_act, 'origen', c.importe_origen,
    'condiciones', k.obra_id is not null,
    'bloqueo', case when k.obra_id is null and v_senal then
      'Esta obra tiene anticipo/garantía: la factura debe descontarlos. Rellena antes las condiciones de facturación de la obra.' end,
    'anticipo_importe', coalesce(k.anticipo_importe, 0), 'anticipo_pct', coalesce(k.anticipo_pct, 0),
    'anticipo_amortizado', v_amort_prev, 'anticipo_pendiente', v_pend, 'amortizacion', v_amort,
    'retencion_pct', coalesce(k.retencion_pct, 0), 'retenido_antes', v_ret_prev, 'tope_retencion', v_tope,
    'retencion', v_ret, 'base', v_base, 'regimen', v_reg, 'tipo_iva', v_tipo,
    'cuota', round(v_base * v_tipo / 100, 2), 'total', v_base + round(v_base * v_tipo / 100, 2));
end $$;
revoke all on function public.certificacion_factura_calculo(uuid) from public, anon;
grant execute on function public.certificacion_factura_calculo(uuid) to authenticated;

create or replace function public.certificacion_facturar(p_cert uuid, p_serie text, p_numero text, p_fecha date, p_tipo_iva numeric,
  p_vencimiento date default null, p_motivo text default null, p_regimen text default null,
  p_amortizacion numeric default null, p_retencion numeric default null)
 returns uuid language plpgsql set search_path = ''
as $function$
declare c public.certificaciones; v_id uuid; v_ter public.teso_terceros; v_base numeric; v_rect uuid;
  k jsonb; v_act numeric; v_amort numeric; v_ret numeric; v_reg text; v_tipo numeric; v_mano boolean; v_clave text;
begin
  select * into c from public.certificaciones where id = p_cert;
  if c.id is null or c.estado <> 'emitida' then raise exception 'Solo se factura una certificación emitida'; end if;
  if not (select private.es_admin_marca(c.marca)) then raise exception 'Solo administración de la empresa de la obra'; end if;
  perform pg_advisory_xact_lock(hashtext('facturar_obra:' || c.obra_id::text));   -- una factura de la obra a la vez
  if exists (select 1 from public.facturas_emitidas where certificacion_id = c.id and estado = 'emitida') then
    raise exception 'Esta certificación ya tiene factura';
  end if;
  k := public.certificacion_factura_calculo(c.id);
  if k->>'bloqueo' is not null then raise exception '%', k->>'bloqueo'; end if;
  if k->>'sin_facturar_antes' is not null then
    raise exception 'Factura antes las certificaciones anteriores (nº %): el anticipo y la garantía se descuentan en orden', k->>'sin_facturar_antes';
  end if;
  v_act := coalesce(c.importe_actual, 0);
  if v_act = 0 then raise exception 'Importe actual 0: no hay nada que facturar'; end if;
  v_reg := coalesce(p_regimen, k->>'regimen');
  if v_reg not in ('ordinario', 'isp') then raise exception 'Régimen de IVA no válido'; end if;
  v_tipo := case when v_reg = 'isp' then 0 else coalesce(p_tipo_iva, (k->>'tipo_iva')::numeric) end;
  if v_tipo not in (0, 4, 10, 21) or (v_tipo = 0 and v_reg <> 'isp') then raise exception 'Tipo de IVA no válido'; end if;
  v_amort := round(coalesce(p_amortizacion, (k->>'amortizacion')::numeric), 2);
  v_ret := round(coalesce(p_retencion, (k->>'retencion')::numeric), 2);
  if v_act > 0 then
    if v_amort < 0 or v_ret < 0 then raise exception 'Amortización y retención no pueden ser negativas'; end if;
    if v_amort > (k->>'anticipo_pendiente')::numeric + 0.005 then
      raise exception 'La amortización (%) supera el anticipo pendiente (%)', v_amort, k->>'anticipo_pendiente';
    end if;
  else   -- regularización negativa: no se devuelve más de lo amortizado o retenido
    if v_amort > 0 or v_ret > 0 or v_amort < -(k->>'anticipo_amortizado')::numeric - 0.005
       or v_ret < -(k->>'retenido_antes')::numeric - 0.005 then
      raise exception 'En una regularización negativa la amortización y la retención devuelven como mucho lo ya descontado';
    end if;
  end if;
  v_base := v_act - v_amort - v_ret;
  if sign(v_base) <> sign(v_act) then raise exception 'La base de la factura sale con signo distinto a la certificación'; end if;
  v_mano := v_amort <> (k->>'amortizacion')::numeric or v_ret <> (k->>'retencion')::numeric
         or v_reg <> k->>'regimen' or v_tipo <> (k->>'tipo_iva')::numeric;
  select t.* into v_ter from public.facturas_emitidas f join public.teso_terceros t on t.id = f.tercero_id
   where f.obra_id = c.obra_id and f.marca = c.marca and t.marca = c.marca
   order by f.fecha desc, f.creado_en desc limit 1;
  if v_ter.id is null then raise exception 'La obra no tiene cliente en facturas anteriores: indicar el cliente antes de facturar'; end if;
  if v_base < 0 then
    select f.id into v_rect from public.facturas_emitidas f join public.certificaciones c2 on c2.id = f.certificacion_id
     where c2.obra_id = c.obra_id and c2.marca = c.marca and c2.numero < c.numero and f.estado = 'emitida'
     order by c2.numero desc limit 1;
    if v_rect is null then raise exception 'Importe negativo sin factura anterior que rectificar'; end if;
  end if;
  v_clave := case when v_base < 0 then 'R1' when v_reg = 'isp' then 'S2' else '01' end
          || ' · cert. ' || c.numero
          || case when v_reg = 'isp' then ' · inversión del sujeto pasivo (art. 84.Uno.2º f LIVA)' else '' end
          || case when v_mano then ' · desglose ajustado a mano' else '' end;
  insert into public.facturas_emitidas (marca, serie, numero, fecha, tercero_id, cliente_nif, cliente_nombre, obra_id,
         certificacion_id, base, tipo_iva, cuota_iva, retencion, retencion_garantia, amortizacion_anticipo, total,
         clave_operacion, rectifica_id, motivo_rectificacion, estado, origen, vencimiento)
  values (c.marca, p_serie, p_numero, p_fecha, v_ter.id, v_ter.nif, v_ter.nombre, c.obra_id, c.id,
          v_base, v_tipo, round(v_base * v_tipo / 100, 2), 0, v_ret, v_amort,
          v_base + round(v_base * v_tipo / 100, 2),
          v_clave, v_rect,
          case when v_base < 0 then coalesce(nullif(btrim(p_motivo), ''),
               'Regularización a origen: certificación nº ' || c.numero) end,
          'emitida', 'erp', coalesce(p_vencimiento, p_fecha + 30))
  returning id into v_id;
  return v_id;
end $function$;
revoke all on function public.certificacion_facturar(uuid, text, text, date, numeric, date, text, text, numeric, numeric) from public, anon;
grant execute on function public.certificacion_facturar(uuid, text, text, date, numeric, date, text, text, numeric, numeric) to authenticated;

