-- etapa206 · Facturar una certificación descontando anticipo y garantía, con IVA y régimen de la obra (S7, MEM-020)
-- Qué hace:
--  1) obra_condiciones_factura (una fila por obra): anticipo a amortizar (base) y % de amortización por
--     certificación, % de retención en garantía (a origen), tipo de IVA y régimen (ordinario | isp).
--     Solo Administración de la marca (RLS como obra_garantias; D11 restrictiva; anon sin acceso).
--  2) facturas_emitidas.amortizacion_anticipo: lo amortizado en cada factura nueva (NULL en las antiguas;
--     no se toca ninguna factura emitida).
--  3) certificacion_factura_calculo(cert): desglose sin escribir (para la pantalla y para facturar):
--       amortización = min(% × actual, anticipo pendiente)
--       retención    = min(% × actual, max(0, % × a origen − retenido antes))   [garantía a origen]
--       base = actual − amortización − retención · IVA según la obra (ISP: 0 % y clave S2)
--     Lo anterior sale de las facturas de las certificaciones previas (las antiguas, deducido:
--     actual − base − retención) y de obra_garantias (retenciones con fecha <= la certificación).
--     Si la obra tiene señales de anticipo/garantía y no tiene condiciones: bloqueo (como etapa205).
--  4) certificacion_facturar: mismos parámetros + p_regimen, p_amortizacion, p_retencion (opcionales,
--     NULL = lo calculado). Guarda base neta, retencion_garantia y amortizacion_anticipo.
--  5) v_obra_garantia: la retención de una certificación facturada con este cálculo es la de su factura.
--  6) Condiciones de la obra que ya tenía anticipo y garantía: cargadas aparte (datos de obra, fuera del repo).
-- Permisos: funciones security invoker (RLS), solo authenticated. Bajada: etapa206_facturar_certificacion_down.sql
-- Prueba: BEGIN … ROLLBACK con datos reales (fuera de este repositorio público).

create table public.obra_condiciones_factura (
  obra_id uuid primary key references public.obras(id),
  marca text not null,
  anticipo_importe numeric(14,2) not null default 0 check (anticipo_importe >= 0),
  anticipo_pct numeric(5,2) not null default 0 check (anticipo_pct between 0 and 100),
  retencion_pct numeric(5,2) not null default 0 check (retencion_pct between 0 and 100),
  tipo_iva numeric(5,2) not null default 21 check (tipo_iva in (0, 4, 10, 21)),
  regimen_iva text not null default 'ordinario' check (regimen_iva in ('ordinario', 'isp')),
  nota text check (length(nota) <= 500),
  actualizado_por uuid default auth.uid(),
  actualizado_en timestamptz not null default now(),
  check (regimen_iva <> 'isp' or tipo_iva = 0),
  check ((anticipo_importe = 0) = (anticipo_pct = 0))
);
alter table public.obra_condiciones_factura enable row level security;
create policy d11_marca on public.obra_condiciones_factura as restrictive for all to authenticated
  using (marca = any ((select private.marcas_usuario())::text[]))
  with check (marca = any ((select private.marcas_usuario())::text[]));
create policy ocf_select on public.obra_condiciones_factura for select to authenticated
  using ((select private.es_admin_marca(marca)));
create policy ocf_insert on public.obra_condiciones_factura for insert to authenticated
  with check ((select private.es_admin_marca(marca)));
create policy ocf_update on public.obra_condiciones_factura for update to authenticated
  using ((select private.es_admin_marca(marca))) with check ((select private.es_admin_marca(marca)));
revoke all on public.obra_condiciones_factura from anon, public;
grant select, insert, update on public.obra_condiciones_factura to authenticated;
create trigger zz_d11_coherencia before insert or update on public.obra_condiciones_factura
  for each row execute function private.d11_coherencia('marca', 'obra_id=marca_obra');
create trigger zz_auditar after insert or delete or update on public.obra_condiciones_factura
  for each row execute function private.auditar('IUD', '', '');

alter table public.facturas_emitidas add column amortizacion_anticipo numeric(14,2);

create or replace function public.certificacion_factura_calculo(p_cert uuid)
 returns jsonb language plpgsql stable set search_path = ''
as $$
declare
  c public.certificaciones; k public.obra_condiciones_factura;
  v_act numeric; v_amort_prev numeric; v_ret_prev numeric; v_pend numeric; v_tope numeric;
  v_amort numeric := 0; v_ret numeric := 0; v_base numeric; v_tipo numeric; v_reg text; v_senal boolean;
begin
  if not public.es_admin() then raise exception 'Solo administración'; end if;
  select * into c from public.certificaciones where id = p_cert;
  if c.id is null then raise exception 'Certificación no encontrada'; end if;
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
      v_amort := round(v_act * k.anticipo_pct / 100, 2);
      v_ret := round(v_act * k.retencion_pct / 100, 2);
    end if;
  end if;
  v_reg := coalesce(k.regimen_iva, 'ordinario');
  v_tipo := case when v_reg = 'isp' then 0 else coalesce(k.tipo_iva, 21) end;
  v_base := v_act - v_amort - v_ret;
  return jsonb_build_object(
    'certificacion', c.numero, 'actual', v_act, 'origen', c.importe_origen,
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

drop function public.certificacion_facturar(uuid, text, text, date, numeric, date, text);
create function public.certificacion_facturar(p_cert uuid, p_serie text, p_numero text, p_fecha date, p_tipo_iva numeric,
  p_vencimiento date default null, p_motivo text default null, p_regimen text default null,
  p_amortizacion numeric default null, p_retencion numeric default null)
 returns uuid language plpgsql set search_path = ''
as $function$
declare c public.certificaciones; v_id uuid; v_ter public.teso_terceros; v_base numeric; v_rect uuid;
  k jsonb; v_act numeric; v_amort numeric; v_ret numeric; v_reg text; v_tipo numeric; v_mano boolean; v_clave text;
begin
  if not public.es_admin() then raise exception 'Solo administración'; end if;
  select * into c from public.certificaciones where id = p_cert;
  if c.id is null or c.estado <> 'emitida' then raise exception 'Solo se factura una certificación emitida'; end if;
  if exists (select 1 from public.facturas_emitidas where certificacion_id = c.id and estado = 'emitida') then
    raise exception 'Esta certificación ya tiene factura';
  end if;
  k := public.certificacion_factura_calculo(c.id);
  if k->>'bloqueo' is not null then raise exception '%', k->>'bloqueo'; end if;
  v_act := coalesce(c.importe_actual, 0);
  if v_act = 0 then raise exception 'Importe actual 0: no hay nada que facturar'; end if;
  v_reg := coalesce(p_regimen, k->>'regimen');
  if v_reg not in ('ordinario', 'isp') then raise exception 'Régimen de IVA no válido'; end if;
  v_tipo := case when v_reg = 'isp' then 0 else coalesce(p_tipo_iva, (k->>'tipo_iva')::numeric) end;
  if v_tipo not in (0, 4, 10, 21) then raise exception 'Tipo de IVA no válido'; end if;
  v_amort := round(coalesce(p_amortizacion, (k->>'amortizacion')::numeric), 2);
  v_ret := round(coalesce(p_retencion, (k->>'retencion')::numeric), 2);
  if v_act > 0 then
    if v_amort < 0 or v_ret < 0 then raise exception 'Amortización y retención no pueden ser negativas'; end if;
    if v_amort > (k->>'anticipo_pendiente')::numeric + 0.005 then
      raise exception 'La amortización (%) supera el anticipo pendiente (%)', v_amort, k->>'anticipo_pendiente';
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

create or replace view public.v_obra_garantia with (security_invoker = true) as
 WITH m AS (
         SELECT c.marca,
            c.obra_id,
            COALESCE(( SELECT f.retencion_garantia
                   FROM facturas_emitidas f
                  WHERE f.certificacion_id = c.id AND f.estado = 'emitida'::text AND f.amortizacion_anticipo IS NOT NULL
                 LIMIT 1), round(((COALESCE(c.importe_actual, (0)::numeric) * c.retencion_pct) / (100)::numeric), 2)) AS ret_cert,
            (0)::numeric AS ret_man,
            (0)::numeric AS dev_fac,
            (0)::numeric AS dev_cob
           FROM certificaciones c
          WHERE ((c.estado <> ALL (ARRAY['borrador'::text, 'anulada'::text])) AND ((COALESCE(c.retencion_pct, (0)::numeric) <> (0)::numeric)
             OR EXISTS ( SELECT 1 FROM facturas_emitidas f
                  WHERE f.certificacion_id = c.id AND f.estado = 'emitida'::text AND f.amortizacion_anticipo IS NOT NULL AND f.retencion_garantia <> 0)))
        UNION ALL
         SELECT g.marca,
            g.obra_id,
            0,
                CASE
                    WHEN (g.tipo = 'retencion'::text) THEN g.importe
                    ELSE (0)::numeric
                END AS "case",
                CASE
                    WHEN (g.tipo = 'devolucion_facturada'::text) THEN g.importe
                    ELSE (0)::numeric
                END AS "case",
                CASE
                    WHEN (g.tipo = 'devolucion_cobrada'::text) THEN g.importe
                    ELSE (0)::numeric
                END AS "case"
           FROM obra_garantias g
        )
 SELECT obra_id,
    marca,
    sum(ret_cert) AS retenido_certificaciones,
    sum(ret_man) AS retenido_manual,
    sum(dev_fac) AS devuelto_facturado,
    sum(dev_cob) AS devuelto_cobrado,
    ((sum(ret_cert) + sum(ret_man)) - sum(dev_fac)) AS pendiente_facturar,
    (sum(dev_fac) - sum(dev_cob)) AS pendiente_cobro
   FROM m
  GROUP BY obra_id, marca;

-- 6) Las condiciones de cada obra se cargan aparte (datos de obra: no se publican en este repositorio).
