-- etapa200_coste_hora_niveles_down: deja todo como en etapa199.
-- Quita las filas de obra y empresa (se pierden los costes de obra/empresa puestos después), las columnas nuevas,
-- las funciones nuevas y vuelve a poner vistas, funciones, RLS y las 4 filas por persona a 20,11 €/h de etapa199.
-- 1) Vistas y margen con coste_hora_de (definiciones de etapa199)
create or replace view public.v_obra_mo_prevista_real with (security_invoker = true) as
WITH j AS (
         SELECT jornada_laboral.horas_dia,
            jornada_laboral.horas_medio_turno
           FROM jornada_laboral
          WHERE jornada_laboral.id
        ), prev AS (
         SELECT p.obra_id,
            date_trunc('month'::text, p.fecha::timestamp with time zone)::date AS mes,
            sum(x.h) AS horas,
            sum(x.h * x.ch) AS coste,
            count(*) FILTER (WHERE x.ch IS NULL) AS sin_coste
           FROM planificacion p
             CROSS JOIN j
             CROSS JOIN LATERAL ( SELECT
                        CASE p.turno
                            WHEN 'dia'::text THEN j.horas_dia
                            ELSE j.horas_medio_turno
                        END AS h,
                    coste_hora_de(p.empleado_id, p.fecha) AS ch
                 OFFSET 0) x
          GROUP BY p.obra_id, (date_trunc('month'::text, p.fecha::timestamp with time zone)::date)
        ), "real" AS (
         SELECT h.obra_id,
            date_trunc('month'::text, h.fecha::timestamp with time zone)::date AS mes,
            sum(h.minutos)::numeric / 60.0 AS horas,
            sum(h.minutos::numeric / 60.0 * x.ch) AS coste,
            count(*) FILTER (WHERE x.ch IS NULL) AS sin_coste
           FROM v_obra_horas_reales h
             CROSS JOIN LATERAL ( SELECT coste_hora_de(h.empleado_id, h.fecha) AS ch
                 OFFSET 0) x
          GROUP BY h.obra_id, (date_trunc('month'::text, h.fecha::timestamp with time zone)::date)
        )
 SELECT COALESCE(prev.obra_id, "real".obra_id) AS obra_id,
    COALESCE(prev.mes, "real".mes) AS mes,
    round(COALESCE(prev.horas, 0::numeric), 1) AS horas_previstas,
    round(COALESCE("real".horas, 0::numeric), 1) AS horas_reales,
    round(prev.coste, 2) AS coste_previsto,
    round("real".coste, 2) AS coste_real,
    COALESCE(prev.sin_coste, 0::bigint) + COALESCE("real".sin_coste, 0::bigint) AS dias_sin_coste
   FROM prev
     FULL JOIN "real" ON "real".obra_id = prev.obra_id AND "real".mes = prev.mes;
create or replace view public.v_obra_economia_categoria with (security_invoker = true) as
WITH pres AS (
         SELECT p.obra_id,
            p.categoria,
            sum(p.total_venta) AS venta_presupuestada,
            sum(p.total_coste) AS coste_previsto,
            sum(l.cantidad) FILTER (WHERE l.origen = 'mano_obra'::text AND (lower(l.unidad) = ANY (ARRAY['h'::text, 'hora'::text, 'horas'::text]))) AS horas_previstas
           FROM presupuestos p
             LEFT JOIN presupuesto_lineas l ON l.presupuesto_id = p.id
          WHERE p.obra_id IS NOT NULL AND p.respuesta_cliente = 'aceptado'::text
          GROUP BY p.obra_id, p.categoria
        ), tot AS (
         SELECT pres_1.obra_id,
            sum(pres_1.horas_previstas) AS horas_tot
           FROM pres pres_1
          GROUP BY pres_1.obra_id
        ), reales AS (
         SELECT v_obra_horas_reales.obra_id,
            sum(v_obra_horas_reales.minutos)::numeric / 60.0 AS horas_reales,
            sum(v_obra_horas_reales.minutos::numeric / 60.0 * COALESCE(coste_hora_de(v_obra_horas_reales.empleado_id, v_obra_horas_reales.fecha), 0::numeric)) AS coste_mo
           FROM v_obra_horas_reales
          GROUP BY v_obra_horas_reales.obra_id
        ), mat AS (
         SELECT obra_costes.obra_id,
            COALESCE(obra_costes.categoria, ''::text) AS categoria,
            sum(obra_costes.coste_total) AS material
           FROM obra_costes
          GROUP BY obra_costes.obra_id, (COALESCE(obra_costes.categoria, ''::text))
        )
 SELECT pres.obra_id,
    pres.categoria,
    pres.venta_presupuestada,
    pres.coste_previsto,
    pres.horas_previstas,
    round(COALESCE(reales.horas_reales, 0::numeric) *
        CASE
            WHEN COALESCE(tot.horas_tot, 0::numeric) > 0::numeric THEN pres.horas_previstas / tot.horas_tot
            ELSE 0::numeric
        END, 2) AS horas_reales,
    round(COALESCE(reales.coste_mo, 0::numeric) *
        CASE
            WHEN COALESCE(tot.horas_tot, 0::numeric) > 0::numeric THEN pres.horas_previstas / tot.horas_tot
            ELSE 0::numeric
        END, 2) AS coste_mano_obra_real,
    round(COALESCE(mat.material, 0::numeric), 2) AS coste_material_real
   FROM pres
     LEFT JOIN tot ON tot.obra_id = pres.obra_id
     LEFT JOIN reales ON reales.obra_id = pres.obra_id
     LEFT JOIN mat ON mat.obra_id = pres.obra_id AND mat.categoria = pres.categoria
  WHERE ve_costes();
create or replace view public.v_obra_economia with (security_invoker = true) as
WITH pa AS (
         SELECT presupuestos.obra_id,
            sum(presupuestos.total_venta) FILTER (WHERE presupuestos.respuesta_cliente = 'aceptado'::text) AS venta,
            sum(presupuestos.total_coste) FILTER (WHERE presupuestos.respuesta_cliente = 'aceptado'::text) AS coste
           FROM presupuestos
          WHERE presupuestos.obra_id IS NOT NULL
          GROUP BY presupuestos.obra_id
        ), ov AS (
         SELECT obra_venta.obra_id,
            obra_venta.marca,
            obra_venta.venta_contrato,
            obra_venta.adicionales,
            obra_venta.contradictorios,
            obra_venta.contradictorios_sustitucion,
            obra_venta.pendiente_aprobar,
            obra_venta.venta_vigente,
            obra_venta.coste_objetivo,
            obra_venta.partidas_vigentes,
            obra_venta.partidas_sin_objetivo,
            obra_venta.partidas_sin_importe
           FROM obra_venta() obra_venta(obra_id, marca, venta_contrato, adicionales, contradictorios, contradictorios_sustitucion, pendiente_aprobar, venta_vigente, coste_objetivo, partidas_vigentes, partidas_sin_objetivo, partidas_sin_importe)
        ), pres AS (
         SELECT o2.id AS obra_id,
                CASE
                    WHEN COALESCE(ov.partidas_vigentes, 0::bigint) > 0 THEN ov.venta_vigente
                    ELSE pa.venta
                END AS venta_presupuestada,
                CASE
                    WHEN COALESCE(ov.partidas_vigentes, 0::bigint) > 0 THEN 'partidas'::text
                    WHEN pa.venta IS NOT NULL THEN 'presupuesto'::text
                    ELSE 'sin_dato'::text
                END AS venta_origen,
                CASE
                    WHEN COALESCE(ov.partidas_vigentes, 0::bigint) > 0 AND ov.partidas_sin_objetivo = 0 THEN ov.coste_objetivo
                    WHEN COALESCE(ov.partidas_vigentes, 0::bigint) = 0 OR ov.partidas_sin_objetivo = ov.partidas_vigentes THEN pa.coste
                    ELSE NULL::numeric
                END AS coste_previsto,
                CASE
                    WHEN COALESCE(ov.partidas_vigentes, 0::bigint) > 0 AND ov.partidas_sin_objetivo = 0 THEN 'objetivo'::text
                    WHEN (COALESCE(ov.partidas_vigentes, 0::bigint) = 0 OR ov.partidas_sin_objetivo = ov.partidas_vigentes) AND pa.coste IS NOT NULL THEN 'presupuesto'::text
                    WHEN COALESCE(ov.partidas_vigentes, 0::bigint) = 0 OR ov.partidas_sin_objetivo = ov.partidas_vigentes THEN 'sin_dato'::text
                    ELSE 'incompleto'::text
                END AS coste_previsto_origen,
            COALESCE(ov.partidas_sin_objetivo, 0::bigint) AS partidas_sin_objetivo
           FROM obras o2
             LEFT JOIN ov ON ov.obra_id = o2.id
             LEFT JOIN pa ON pa.obra_id = o2.id
        ), horas_prev AS (
         SELECT p.obra_id,
            sum(l.cantidad) AS horas_previstas
           FROM presupuesto_lineas l
             JOIN presupuestos p ON p.id = l.presupuesto_id
          WHERE p.obra_id IS NOT NULL AND p.respuesta_cliente = 'aceptado'::text AND l.origen = 'mano_obra'::text AND (lower(l.unidad) = ANY (ARRAY['h'::text, 'hora'::text, 'horas'::text]))
          GROUP BY p.obra_id
        ), reales AS (
         SELECT h.obra_id,
            sum(h.minutos)::numeric / 60.0 AS horas_reales,
            sum(h.minutos::numeric / 60.0 * COALESCE(coste_hora_de(h.empleado_id, h.fecha), 0::numeric)) AS coste_mano_obra_real,
            count(*) FILTER (WHERE coste_hora_de(h.empleado_id, h.fecha) IS NULL) AS dias_sin_coste,
            sum(h.minutos) FILTER (WHERE coste_hora_de(h.empleado_id, h.fecha) IS NULL)::numeric / 60.0 AS horas_sin_coste
           FROM v_obra_horas_reales h
          GROUP BY h.obra_id
        ), extra_filas AS (
         SELECT p.obra_id,
            p.fecha,
            NULLIF(e.value, ''::text)::numeric AS h,
                CASE
                    WHEN lower(e.key) ~~ 'peon%'::text THEN 'peon'::text
                    WHEN lower(e.key) ~~ 'oficial%'::text THEN 'oficial'::text
                    ELSE lower(btrim(split_part(e.key, '|'::text, 1)))
                END AS rol
           FROM partes p
             CROSS JOIN LATERAL jsonb_each_text(COALESCE(p.horas_externas, '{}'::jsonb)) e(key, value)
          WHERE COALESCE(p.estado, ''::text) <> 'anulado'::text
        ), extra AS (
         SELECT x.obra_id,
            sum(x.h) AS horas_extra,
            sum(x.h * COALESCE(t.c, 0::numeric)) AS coste_extra,
            count(*) FILTER (WHERE t.c IS NULL) AS sin_tarifa,
            sum(x.h) FILTER (WHERE t.c IS NULL) AS horas_sin_tarifa
           FROM extra_filas x
             CROSS JOIN LATERAL ( SELECT COALESCE(coste_hora_externo(x.rol, x.fecha), coste_hora_externo('oficial'::text, x.fecha)) AS c) t
          WHERE x.h > 0::numeric
          GROUP BY x.obra_id
        ), mat AS (
         SELECT obra_costes.obra_id,
            sum(obra_costes.coste_total) AS coste_material_real
           FROM obra_costes
          GROUP BY obra_costes.obra_id
        )
 SELECT o.id AS obra_id,
    o.numero,
    codigo_obra(o.numero) AS codigo,
    o.estado,
    pres.venta_presupuestada,
    pres.coste_previsto,
    horas_prev.horas_previstas,
    round(COALESCE(reales.horas_reales, 0::numeric) + COALESCE(extra.horas_extra, 0::numeric), 2) AS horas_reales,
    round(COALESCE(reales.coste_mano_obra_real, 0::numeric) + COALESCE(extra.coste_extra, 0::numeric), 2) AS coste_mano_obra_real,
    round(COALESCE(extra.horas_extra, 0::numeric), 2) AS horas_extra,
    round(COALESCE(extra.coste_extra, 0::numeric), 2) AS coste_extra,
    round(COALESCE(mat.coste_material_real, 0::numeric), 2) AS coste_material_real,
    round(COALESCE(reales.coste_mano_obra_real, 0::numeric) + COALESCE(extra.coste_extra, 0::numeric) + COALESCE(mat.coste_material_real, 0::numeric), 2) AS coste_real,
    round(pres.venta_presupuestada - pres.coste_previsto, 2) AS margen_previsto,
    round(pres.venta_presupuestada - COALESCE(reales.coste_mano_obra_real, 0::numeric) - COALESCE(extra.coste_extra, 0::numeric) - COALESCE(mat.coste_material_real, 0::numeric), 2) AS margen_real,
        CASE
            WHEN COALESCE(horas_prev.horas_previstas, 0::numeric) > 0::numeric THEN round(100::numeric * (COALESCE(reales.horas_reales, 0::numeric) + COALESCE(extra.horas_extra, 0::numeric)) / horas_prev.horas_previstas, 1)
            ELSE NULL::numeric
        END AS pct_horas,
    COALESCE(reales.dias_sin_coste, 0::bigint) + COALESCE(extra.sin_tarifa, 0::bigint) AS dias_sin_coste,
    pres.venta_origen,
    pres.coste_previsto_origen,
    pres.partidas_sin_objetivo,
    round(COALESCE(reales.horas_sin_coste, 0::numeric) + COALESCE(extra.horas_sin_tarifa, 0::numeric), 2) AS horas_sin_coste,
    (COALESCE(reales.dias_sin_coste, 0::bigint) + COALESCE(extra.sin_tarifa, 0::bigint)) = 0 AS mano_obra_completa
   FROM obras o
     LEFT JOIN pres ON pres.obra_id = o.id
     LEFT JOIN horas_prev ON horas_prev.obra_id = o.id
     LEFT JOIN reales ON reales.obra_id = o.id
     LEFT JOIN extra ON extra.obra_id = o.id
     LEFT JOIN mat ON mat.obra_id = o.id
  WHERE es_admin();
CREATE OR REPLACE FUNCTION public.margen_obra_partidas(p_obra uuid)
 RETURNS TABLE(capitulo_id uuid, capitulo text, capitulo_orden integer, partida_id uuid, codigo text, resumen text, partida_orden integer, venta_presupuestada numeric, horas_imputadas numeric, coste_mano_obra numeric)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
  ), medio as (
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
     and private.marca_obra(p_obra) = any(private.marcas_usuario())  -- D11
   order by c.orden nulls last, pres.orden nulls last
$function$;
-- 2) Funciones
drop function if exists public.coste_obra_personas(uuid);
drop function if exists public.coste_hora_aplicable(uuid, uuid, date);
create or replace function public.coste_hora_de(p_empleado uuid, p_fecha date)
 returns numeric language sql stable security definer set search_path to 'public'
as $function$
  select coste_hora from public.empleado_costes
   where public.ve_costes()      -- a quien no ve costes le devuelve null, también por RPC
     and empleado_id = p_empleado and desde <= p_fecha and (hasta is null or hasta >= p_fecha)
   order by desde desc limit 1
$function$;
drop function if exists private.coste_hora_nivel(uuid, uuid, date);
create or replace function public.cerrar_coste_anterior()
 returns trigger language plpgsql set search_path to 'public'
as $function$
begin
  update public.empleado_costes
     set hasta = new.desde - 1
   where id <> new.id and hasta is null and desde < new.desde
     and ((new.empleado_id is not null and empleado_id = new.empleado_id)
       or (new.externo is not null and externo = new.externo));
  return new;
end;
$function$;
drop trigger if exists empleado_costes_completar on public.empleado_costes;
drop function if exists private.empleado_costes_completar();

-- 3) RLS de antes
drop policy if exists empleado_costes_admin on public.empleado_costes;
drop policy if exists empleado_costes_externo on public.empleado_costes;
create policy empleado_costes_costes on public.empleado_costes for all to authenticated
  using (ve_costes()) with check (ve_costes());
drop policy if exists d11_marca on public.empleado_costes;
create policy d11_marca on public.empleado_costes as restrictive for all to authenticated
  using (coalesce(private.marca_empleado(empleado_id), private.marca_empleado(creado_por)) = any ((select private.marcas_usuario())::text[]))
  with check (coalesce(private.marca_empleado(empleado_id), private.marca_empleado(creado_por)) = any ((select private.marcas_usuario())::text[]));
update private.d11_rls_cfg set expr = 'coalesce(private.marca_empleado(empleado_id), private.marca_empleado(creado_por))' where tabla = 'empleado_costes';

-- 4) Datos y columnas
delete from public.empleado_costes where ambito in ('obra', 'empresa');
drop index if exists public.empleado_costes_unico;
drop index if exists public.empleado_costes_obra_idx;
alter table public.empleado_costes
  drop constraint if exists empleado_costes_ambito,
  drop constraint if exists empleado_costes_marca_check,
  drop constraint if exists empleado_costes_fechas,
  drop column ambito, drop column obra_id, drop column marca,
  add constraint empleado_costes_quien check (((empleado_id is not null) and (externo is null)) or ((empleado_id is null) and (externo is not null)));

-- 5) etapa199 otra vez (idempotente)
insert into public.empleado_costes (empleado_id, coste_hora, desde, nota)
select e.id, 20.11, date '2026-12-01', 'estimación de Benjamín; pendiente de nóminas BSA (15 €/h + 900 €/mes cargas / 176 h)'
  from public.empleados e
 where e.marca = 'BENSOL' and e.rol = 'operario' and e.activo is not false and e.fecha_baja is null
   and not exists (select 1 from public.empleado_costes c where c.empleado_id = e.id
                     and c.desde <= date '2026-12-01' and (c.hasta is null or c.hasta >= date '2026-12-01'));
