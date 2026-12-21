-- etapa206 down · vuelve a etapa205 (Facturar bloqueado en obras con anticipo/garantía).
-- OJO: si ya hay facturas emitidas con amortizacion_anticipo, NO borrar la columna (perdería el dato):
-- en ese caso, comentar el «drop column» y dejarla.
drop function public.certificacion_facturar(uuid, text, text, date, numeric, date, text, text, numeric, numeric);
drop function public.certificacion_factura_calculo(uuid);
create or replace view public.v_obra_garantia with (security_invoker = true) as
 WITH m AS (
         SELECT c.marca, c.obra_id,
            round(((COALESCE(c.importe_actual, (0)::numeric) * c.retencion_pct) / (100)::numeric), 2) AS ret_cert,
            (0)::numeric AS ret_man, (0)::numeric AS dev_fac, (0)::numeric AS dev_cob
           FROM certificaciones c
          WHERE ((c.estado <> ALL (ARRAY['borrador'::text, 'anulada'::text])) AND (COALESCE(c.retencion_pct, (0)::numeric) <> (0)::numeric))
        UNION ALL
         SELECT g.marca, g.obra_id, 0,
                CASE WHEN (g.tipo = 'retencion'::text) THEN g.importe ELSE (0)::numeric END AS "case",
                CASE WHEN (g.tipo = 'devolucion_facturada'::text) THEN g.importe ELSE (0)::numeric END AS "case",
                CASE WHEN (g.tipo = 'devolucion_cobrada'::text) THEN g.importe ELSE (0)::numeric END AS "case"
           FROM obra_garantias g
        )
 SELECT obra_id, marca, sum(ret_cert) AS retenido_certificaciones, sum(ret_man) AS retenido_manual,
    sum(dev_fac) AS devuelto_facturado, sum(dev_cob) AS devuelto_cobrado,
    ((sum(ret_cert) + sum(ret_man)) - sum(dev_fac)) AS pendiente_facturar, (sum(dev_fac) - sum(dev_cob)) AS pendiente_cobro
   FROM m GROUP BY obra_id, marca;

CREATE OR REPLACE FUNCTION public.certificacion_facturar(p_cert uuid, p_serie text, p_numero text, p_fecha date, p_tipo_iva numeric, p_vencimiento date DEFAULT NULL::date, p_motivo text DEFAULT NULL::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare c public.certificaciones; v_id uuid; v_ter public.teso_terceros; v_base numeric; v_rect uuid;
begin
  if not public.es_admin() then raise exception 'Solo administración'; end if;
  select * into c from public.certificaciones where id = p_cert;
  if c.id is null or c.estado <> 'emitida' then raise exception 'Solo se factura una certificación emitida'; end if;
  if exists (select 1 from public.facturas_emitidas where certificacion_id = c.id and estado = 'emitida') then
    raise exception 'Esta certificación ya tiene factura';
  end if;
  -- etapa205 (S7): bloqueo temporal hasta que la factura descuente anticipo y garantía
  if exists (select 1 from public.certificaciones x where x.obra_id = c.obra_id and x.marca = c.marca
              and x.estado <> 'borrador' and coalesce(x.retencion_pct, 0) <> 0)
     or exists (select 1 from public.obra_garantias g where g.obra_id = c.obra_id and g.marca = c.marca)
     or exists (select 1 from public.facturas_emitidas f where f.obra_id = c.obra_id and f.marca = c.marca
                 and f.estado = 'emitida' and f.certificacion_id is null
                 and coalesce(f.clave_operacion, '') ~* '(anticipo|adelanto|a cuenta)') then
    raise exception 'Esta obra tiene anticipo/garantía: la factura debe descontarlos. Facturar queda bloqueado hasta la actualización del ERP (S7).';
  end if;
  v_base := c.importe_actual;
  if coalesce(v_base, 0) = 0 then raise exception 'Importe actual 0: no hay nada que facturar'; end if;
  -- cliente: el de la última factura de la obra en la MISMA marca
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
  insert into public.facturas_emitidas (marca, serie, numero, fecha, tercero_id, cliente_nif, cliente_nombre, obra_id,
         certificacion_id, base, tipo_iva, cuota_iva, retencion, retencion_garantia, total, clave_operacion,
         rectifica_id, motivo_rectificacion, estado, origen, vencimiento)
  values (c.marca, p_serie, p_numero, p_fecha, v_ter.id, v_ter.nif, v_ter.nombre, c.obra_id, c.id,
          v_base, p_tipo_iva, round(v_base * p_tipo_iva / 100, 2), 0,
          round(v_base * coalesce(c.retencion_pct, 0) / 100, 2),
          v_base + round(v_base * p_tipo_iva / 100, 2),
          case when v_base < 0 then 'R1' else '01' end,
          v_rect,
          case when v_base < 0 then coalesce(nullif(btrim(p_motivo), ''),
               'Regularización a origen: certificación nº ' || c.numero) end,
          'emitida', 'erp', coalesce(p_vencimiento, p_fecha + 30))
  returning id into v_id;
  return v_id;
end $function$;

revoke all on function public.certificacion_facturar(uuid, text, text, date, numeric, date, text) from public, anon;
grant execute on function public.certificacion_facturar(uuid, text, text, date, numeric, date, text) to authenticated;
drop table public.obra_condiciones_factura;
alter table public.facturas_emitidas drop column amortizacion_anticipo;
