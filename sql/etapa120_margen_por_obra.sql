-- =============================================================================
-- etapa120_margen_por_obra
--
-- QUÉ HACE: panel «Margen por obra» (Ajustes → Margen por obra). Solo lo leen
-- quienes ven costes (ve_costes(): Administración y presupuestos). Aditiva:
-- no cambia tablas, vistas ni funciones existentes.
--
--   1. Vista v_obra_margen (security_invoker, filtra ve_costes()): una fila por
--      obra. Parte de v_obra_economia (presupuesto aceptado, horas de partes
--      e imputaciones × coste/hora de cada persona y de cada categoría externa,
--      gastos de obra_costes) y le suma las facturas recibidas asignadas a la
--      obra (base imponible, sin IVA; estados «revisada» y «pagada»). Las
--      pendientes de revisión se dan aparte y no cuentan en el gastado.
--      desviacion = gastado − coste previsto (positiva = por encima).
--   2. Función margen_obra_partidas(obra) (security definer, ve_costes()):
--      desglose por capítulo/partida del presupuesto de la obra (etapa111):
--      venta presupuestada (medición × precio) y horas imputadas en los partes
--      (parte_reparto) con su coste: horas × coste medio por hora del parte
--      (personal propio + mano de obra extra). Las facturas no llevan capítulo:
--      no entran en el desglose.
--   anon: sin permisos.
--
-- CÓMO REVERTIR:
--   drop function if exists public.margen_obra_partidas(uuid);
--   drop view if exists public.v_obra_margen;
-- =============================================================================

create or replace view public.v_obra_margen with (security_invoker = true) as
with fac as (
  select f.obra_id,
         sum(f.base) filter (where f.estado in ('revisada', 'pagada'))       as coste_facturas,
         count(*)    filter (where f.estado in ('revisada', 'pagada'))       as facturas_n,
         sum(f.base) filter (where f.estado = 'pendiente_revision')          as facturas_pendientes_base,
         count(*)    filter (where f.estado = 'pendiente_revision')          as facturas_pendientes_n
    from public.facturas_recibidas f
   where f.obra_id is not null
   group by f.obra_id
), base as (
  select e.*, o.nombre, o.cliente,
         round(coalesce(fac.coste_facturas, 0), 2)           as coste_facturas,
         coalesce(fac.facturas_n, 0)                         as facturas_n,
         round(coalesce(fac.facturas_pendientes_base, 0), 2) as facturas_pendientes_base,
         coalesce(fac.facturas_pendientes_n, 0)              as facturas_pendientes_n,
         round(e.coste_real + coalesce(fac.coste_facturas, 0), 2) as gastado
    from public.v_obra_economia e
    join public.obras o on o.id = e.obra_id
    left join fac on fac.obra_id = e.obra_id
)
select obra_id, numero, codigo, nombre, cliente, estado,
       venta_presupuestada, coste_previsto, horas_previstas, horas_reales,
       coste_mano_obra_real, coste_extra, coste_material_real,
       coste_facturas, facturas_n, facturas_pendientes_base, facturas_pendientes_n,
       gastado,
       margen_previsto,
       round(venta_presupuestada - gastado, 2) as margen_real,
       case when coalesce(venta_presupuestada, 0) > 0
            then round(100 * (venta_presupuestada - gastado) / venta_presupuestada, 1) end as margen_real_pct,
       round(gastado - coste_previsto, 2) as desviacion,
       case when coalesce(coste_previsto, 0) > 0
            then round(100 * (gastado - coste_previsto) / coste_previsto, 1) end as desviacion_pct,
       pct_horas, dias_sin_coste
  from base
 where public.ve_costes();

revoke all on public.v_obra_margen from anon, public;
grant select on public.v_obra_margen to authenticated;

-- Desglose por capítulo/partida. Security definer porque obra_partidas.precio
-- no se lee como authenticated (etapa116); la puerta es ve_costes().
create or replace function public.margen_obra_partidas(p_obra uuid)
returns table (
  capitulo_id uuid, capitulo text, capitulo_orden integer,
  partida_id uuid, codigo text, resumen text, partida_orden integer,
  venta_presupuestada numeric, horas_imputadas numeric, coste_mano_obra numeric
)
language sql stable security definer set search_path to 'public' as $$
  with partes_obra as (
    select p.id, p.fecha, p.horas_externas
      from partes p
     where p.obra_id = p_obra and coalesce(p.estado, '') <> 'anulado'
  ), propio as (
    select ph.parte_id, sum(ph.horas) as h,
           sum(ph.horas * coalesce(coste_hora_de(ph.empleado_id, po.fecha), 0)) as c
      from parte_horas ph join partes_obra po on po.id = ph.parte_id
     group by ph.parte_id
  ), extra as (
    select po.id as parte_id, sum(x.h) as h,
           sum(x.h * coalesce(coste_hora_externo(x.rol, po.fecha), coste_hora_externo('oficial', po.fecha), 0)) as c
      from partes_obra po
     cross join lateral (
       select (nullif(e.value, ''))::numeric as h,
              case when lower(e.key) like 'peon%' then 'peon'
                   when lower(e.key) like 'oficial%' then 'oficial'
                   else lower(btrim(split_part(e.key, '|', 1))) end as rol
         from jsonb_each_text(coalesce(po.horas_externas, '{}'::jsonb)) e
     ) x
     where x.h > 0
     group by po.id
  ), medio as (   -- coste medio de una hora de cada parte
    select po.id as parte_id,
           (coalesce(pr.c, 0) + coalesce(ex.c, 0)) / nullif(coalesce(pr.h, 0) + coalesce(ex.h, 0), 0) as eur_h
      from partes_obra po
      left join propio pr on pr.parte_id = po.id
      left join extra ex on ex.parte_id = po.id
  ), rep as (
    select coalesce(r.capitulo_id, op.capitulo_id) as capitulo_id, r.partida_id,
           sum(r.horas) as horas, sum(r.horas * coalesce(m.eur_h, 0)) as coste
      from parte_reparto r
      join partes_obra po on po.id = r.parte_id
      left join medio m on m.parte_id = r.parte_id
      left join obra_partidas op on op.id = r.partida_id
     group by 1, 2
  ), pres as (
    select op.capitulo_id, op.id as partida_id, op.codigo, op.resumen, op.orden,
           round(coalesce(op.medicion, 0) * coalesce(op.precio, 0), 2) as venta
      from obra_partidas op where op.obra_id = p_obra
  )
  select coalesce(pres.capitulo_id, rep.capitulo_id), c.nombre, c.orden,
         coalesce(pres.partida_id, rep.partida_id), pres.codigo, pres.resumen, pres.orden,
         pres.venta, round(coalesce(rep.horas, 0), 2), round(coalesce(rep.coste, 0), 2)
    from pres
    full join rep on rep.partida_id = pres.partida_id
    left join obra_capitulos c on c.id = coalesce(pres.capitulo_id, rep.capitulo_id)
   where public.ve_costes()
   order by c.orden nulls last, pres.orden nulls last
$$;

revoke all on function public.margen_obra_partidas(uuid) from anon, public;
grant execute on function public.margen_obra_partidas(uuid) to authenticated;
