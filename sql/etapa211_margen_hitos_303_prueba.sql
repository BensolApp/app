-- etapa211_margen_hitos_303_prueba · BEGIN … ROLLBACK (nunca se confirma). Lleva pegada la subida (marcador «-- SUBIDA»).
-- Comprueba sin cifras fijas: (1) sin condiciones de anticipo 0, ninguna obra cambia de margen; (2) cada trimestre del 303
-- baja exactamente el IVA de las recibidas cuyos gastos son todos no deducibles (calculado aparte, una vez por factura);
-- (3) vistas security_invoker y anon sin acceso. La prueba con los datos reales de la obra afectada está en el repo privado.
-- Resultado esperado: ERROR «PRUEBA_OK_TODO …».
begin;
create temp table _antes on commit drop as select * from public.v_obra_margen where false;
create temp table _a303 on commit drop as select * from public.v_borrador_303 where false;
grant all on _antes, _a303 to authenticated;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"aec24e15-8bc0-4bce-abd6-9294ed695ea3","role":"authenticated"}', true);
insert into _antes select * from public.v_obra_margen;
insert into _a303 select * from public.v_borrador_303;
reset role;
-- SUBIDA (etapa211)
-- etapa211 · Margen de obras cobradas por hitos y borrador del 303 sin IVA no deducible (S9, MEM-022)
-- Qué hace:
--  1) v_obra_margen: una factura sin certificación solo cuenta como «anticipo» (fuera del ingreso devengado) si su
--     texto lo dice Y NO es una obra por hitos (condiciones de facturación con anticipo 0 y ninguna certificación
--     emitida). En una obra por hitos todo lo facturado es ingreso. Las demás obras: igual que antes.
--  2) v_libro_recibidas: columnas nuevas al final cuota_no_deducible, cuota_deducible, base_deducible
--     (no deducible = private.iva_no_deducible: IVA de sus gastos de tesorería con deducible = false).
--  3) v_borrador_303: soportado base/cuota solo deducible; columna nueva soportado_no_deducible_cuota.
-- No modifica ninguna factura ni certificación. Vistas security_invoker (RLS de las tablas) y permisos sin cambios.

-- IVA no deducible de una factura recibida, desde sus gastos de tesorería (deducible = false). SECURITY DEFINER para que
-- el borrador no dependa de qué gastos ve cada usuario: solo devuelve una cifra de una factura que el usuario ya ve
-- (la vista se filtra por la RLS de facturas_recibidas). Si todos sus gastos son no deducibles: el IVA entero; si hay
-- mezcla: el IVA de los no deducibles (si un gasto no lo trae, su parte de la base), con tope el IVA de la factura
-- (también en abonos, con signo negativo).
create or replace function private.iva_no_deducible(p_factura uuid, p_iva numeric, p_base numeric)
returns numeric language sql stable security definer set search_path = '' as $$
  select case
           when coalesce(p_iva, 0) = 0 or count(*) = 0 then 0::numeric
           when bool_and(not g.deducible) then p_iva
           when p_iva > 0 then least(p_iva, coalesce(sum(coalesce(g.iva, round(p_iva * g.base / nullif(p_base, 0), 2))) filter (where not g.deducible), 0))
           else greatest(p_iva, coalesce(sum(coalesce(g.iva, round(p_iva * g.base / nullif(p_base, 0), 2))) filter (where not g.deducible), 0))
         end
    from public.teso_gastos g
   where g.factura_id = p_factura
$$;
revoke all on function private.iva_no_deducible(uuid, numeric, numeric) from public, anon;
grant execute on function private.iva_no_deducible(uuid, numeric, numeric) to authenticated;

create or replace view public.v_obra_margen with (security_invoker = true) as
 WITH eco AS MATERIALIZED (
         SELECT v_obra_economia.obra_id,
            v_obra_economia.numero,
            v_obra_economia.codigo,
            v_obra_economia.estado,
            v_obra_economia.venta_presupuestada,
            v_obra_economia.coste_previsto,
            v_obra_economia.horas_previstas,
            v_obra_economia.horas_reales,
            v_obra_economia.coste_mano_obra_real,
            v_obra_economia.horas_extra,
            v_obra_economia.coste_extra,
            v_obra_economia.coste_material_real,
            v_obra_economia.coste_real,
            v_obra_economia.margen_previsto,
            v_obra_economia.margen_real,
            v_obra_economia.pct_horas,
            v_obra_economia.dias_sin_coste,
            v_obra_economia.venta_origen,
            v_obra_economia.coste_previsto_origen,
            v_obra_economia.partidas_sin_objetivo,
            v_obra_economia.horas_sin_coste,
            v_obra_economia.mano_obra_completa
           FROM v_obra_economia
        ), fac AS (
         SELECT f.obra_id,
            sum(f.base) FILTER (WHERE (f.estado = ANY (ARRAY['revisada'::text, 'pagada'::text]))) AS coste_facturas,
            count(*) FILTER (WHERE (f.estado = ANY (ARRAY['revisada'::text, 'pagada'::text]))) AS facturas_n,
            sum(f.base) FILTER (WHERE (f.estado = 'pendiente_revision'::text)) AS facturas_pendientes_base,
            count(*) FILTER (WHERE (f.estado = 'pendiente_revision'::text)) AS facturas_pendientes_n
           FROM facturas_recibidas f
          WHERE ((f.obra_id IS NOT NULL) AND (NOT (EXISTS ( SELECT 1
                   FROM teso_gastos g
                  WHERE (g.factura_id = f.id)))))
          GROUP BY f.obra_id
        ), teso AS (
         SELECT t.obra_id,
            t.coste_tesoreria,
            t.movimientos_n
           FROM teso_coste_obras() t(obra_id, coste_tesoreria, movimientos_n)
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
        ), cert AS (
         SELECT DISTINCT ON (c.obra_id, c.marca) c.obra_id,
            c.marca,
            c.importe_origen AS certificado,
            c.numero AS cert_n
           FROM certificaciones c
          WHERE (c.estado = 'emitida'::text)
          ORDER BY c.obra_id, c.marca, c.numero DESC
        ), fe_tipo AS (
         SELECT e.obra_id,
            e.marca,
            e.base,
                CASE
                    WHEN (COALESCE(e.certificacion_id, r.certificacion_id) IS NOT NULL) THEN 'certificacion'::text
                    WHEN (((COALESCE(e.clave_operacion, ''::text) || ' '::text) || COALESCE(r.clave_operacion, ''::text)) ~* '(anticipo|adelanto|a cuenta)'::text) AND ((k.obra_id IS NULL) OR (k.anticipo_importe > (0)::numeric) OR (EXISTS ( SELECT 1
                       FROM certificaciones c
                      WHERE ((c.obra_id = e.obra_id) AND (c.marca = e.marca) AND (c.estado = 'emitida'::text))))) THEN 'anticipo'::text
                    ELSE 'otra'::text
                END AS tipo
           FROM ((facturas_emitidas e
             LEFT JOIN facturas_emitidas r ON ((r.id = e.rectifica_id)))
             LEFT JOIN obra_condiciones_factura k ON (((k.obra_id = e.obra_id) AND (k.marca = e.marca))))
          WHERE ((e.estado = 'emitida'::text) AND (e.obra_id IS NOT NULL))
        ), fe AS (
         SELECT fe_tipo.obra_id,
            fe_tipo.marca,
            sum(fe_tipo.base) AS facturado,
            sum(fe_tipo.base) FILTER (WHERE (fe_tipo.tipo = 'anticipo'::text)) AS anticipos,
            sum(fe_tipo.base) FILTER (WHERE (fe_tipo.tipo = 'otra'::text)) AS facturado_sin_cert
           FROM fe_tipo
          GROUP BY fe_tipo.obra_id, fe_tipo.marca
        ), base AS (
         SELECT e.obra_id,
            e.numero,
            e.codigo,
            e.estado,
            e.venta_presupuestada,
            e.coste_previsto,
            e.horas_previstas,
            e.horas_reales,
            e.coste_mano_obra_real,
            e.horas_extra,
            e.coste_extra,
            e.coste_material_real,
            e.coste_real,
            e.margen_previsto,
            e.margen_real,
            e.pct_horas,
            e.dias_sin_coste,
            o.nombre,
            o.cliente,
            round(COALESCE(fac.coste_facturas, (0)::numeric), 2) AS coste_facturas,
            COALESCE(fac.facturas_n, (0)::bigint) AS facturas_n,
            round(COALESCE(fac.facturas_pendientes_base, (0)::numeric), 2) AS facturas_pendientes_base,
            COALESCE(fac.facturas_pendientes_n, (0)::bigint) AS facturas_pendientes_n,
            round(COALESCE(teso.coste_tesoreria, (0)::numeric), 2) AS coste_tesoreria,
            round(((e.coste_real + COALESCE(fac.coste_facturas, (0)::numeric)) + COALESCE(teso.coste_tesoreria, (0)::numeric)), 2) AS gastado,
            m.marca,
            ov.venta_contrato,
            ov.adicionales,
            ov.contradictorios,
            ov.contradictorios_sustitucion,
            ov.pendiente_aprobar,
            ov.partidas_sin_importe,
            round(COALESCE(cert.certificado, (0)::numeric), 2) AS certificado,
            cert.cert_n,
            round(COALESCE(fe.facturado, (0)::numeric), 2) AS facturado,
            round(COALESCE(fe.anticipos, (0)::numeric), 2) AS anticipos,
            round(COALESCE(fe.facturado_sin_cert, (0)::numeric), 2) AS facturado_sin_cert,
            e.venta_origen,
            e.coste_previsto_origen,
            e.partidas_sin_objetivo,
            e.horas_sin_coste,
            e.mano_obra_completa
           FROM (((((((eco e
             JOIN obras o ON ((o.id = e.obra_id)))
             CROSS JOIN LATERAL ( SELECT COALESCE((to_jsonb(o.*) ->> 'marca'::text), 'BENSOL'::text) AS marca) m)
             LEFT JOIN fac ON ((fac.obra_id = e.obra_id)))
             LEFT JOIN teso ON ((teso.obra_id = e.obra_id)))
             LEFT JOIN ov ON ((ov.obra_id = e.obra_id)))
             LEFT JOIN cert ON (((cert.obra_id = e.obra_id) AND (cert.marca = m.marca))))
             LEFT JOIN fe ON (((fe.obra_id = e.obra_id) AND (fe.marca = m.marca))))
        )
 SELECT obra_id,
    numero,
    codigo,
    nombre,
    cliente,
    estado,
    venta_presupuestada,
    coste_previsto,
    horas_previstas,
    horas_reales,
    coste_mano_obra_real,
    coste_extra,
    coste_material_real,
    coste_facturas,
    facturas_n,
    facturas_pendientes_base,
    facturas_pendientes_n,
    gastado,
    margen_previsto,
    round((venta_presupuestada - gastado), 2) AS margen_real,
        CASE
            WHEN (COALESCE(venta_presupuestada, (0)::numeric) > (0)::numeric) THEN round((((100)::numeric * (venta_presupuestada - gastado)) / venta_presupuestada), 1)
            ELSE NULL::numeric
        END AS margen_real_pct,
    round((gastado - coste_previsto), 2) AS desviacion,
        CASE
            WHEN (COALESCE(coste_previsto, (0)::numeric) > (0)::numeric) THEN round((((100)::numeric * (gastado - coste_previsto)) / coste_previsto), 1)
            ELSE NULL::numeric
        END AS desviacion_pct,
    pct_horas,
    dias_sin_coste,
    coste_tesoreria,
    marca,
    venta_contrato,
    adicionales,
    contradictorios,
    contradictorios_sustitucion,
    pendiente_aprobar,
    partidas_sin_importe,
    certificado,
    cert_n,
    facturado,
    anticipos,
    facturado_sin_cert,
    (certificado + facturado_sin_cert) AS ingreso_devengado,
    round(((certificado + facturado_sin_cert) - gastado), 2) AS margen_devengado,
        CASE
            WHEN ((certificado + facturado_sin_cert) > (0)::numeric) THEN round((((100)::numeric * ((certificado + facturado_sin_cert) - gastado)) / (certificado + facturado_sin_cert)), 1)
            ELSE NULL::numeric
        END AS margen_devengado_pct,
    round((venta_presupuestada - (certificado + facturado_sin_cert)), 2) AS pendiente_certificar,
    venta_origen,
    coste_previsto_origen,
    partidas_sin_objetivo,
    horas_sin_coste,
    mano_obra_completa
   FROM base
  WHERE es_admin();

create or replace view public.v_libro_recibidas with (security_invoker = true) as
 SELECT marca,
    (EXTRACT(year FROM fecha))::integer AS ejercicio,
    ('T'::text || EXTRACT(quarter FROM fecha)) AS periodo,
    fecha,
    numero,
    cif AS nif_emisor,
    proveedor AS nombre_emisor,
    base,
    iva AS cuota_soportada,
    retencion,
    retencion_tipo,
    isp,
    total,
    id AS factura_id,
    nd.cuota_no_deducible,
    (iva - nd.cuota_no_deducible) AS cuota_deducible,
        CASE
            WHEN ((COALESCE(iva, (0)::numeric) = (0)::numeric) OR (nd.cuota_no_deducible = (0)::numeric)) THEN base
            WHEN (abs(nd.cuota_no_deducible) >= abs(iva)) THEN (0)::numeric
            ELSE round(((base * (iva - nd.cuota_no_deducible)) / iva), 2)
        END AS base_deducible
   FROM (facturas_recibidas f
     CROSS JOIN LATERAL ( SELECT private.iva_no_deducible(f.id, f.iva, f.base) AS cuota_no_deducible) nd)

  WHERE (estado = ANY (ARRAY['revisada'::text, 'pagada'::text]));

create or replace view public.v_borrador_303 with (security_invoker = true) as
 WITH dev AS (
         SELECT v_libro_emitidas_aeat.marca,
            v_libro_emitidas_aeat.ejercicio,
            v_libro_emitidas_aeat.periodo,
            v_libro_emitidas_aeat.tipo_iva,
            split_part(v_libro_emitidas_aeat.clave_operacion, ' '::text, 1) AS clave,
            sum(v_libro_emitidas_aeat.base_imponible) AS base,
            sum(v_libro_emitidas_aeat.cuota_repercutida) AS cuota
           FROM v_libro_emitidas_aeat
          GROUP BY v_libro_emitidas_aeat.marca, v_libro_emitidas_aeat.ejercicio, v_libro_emitidas_aeat.periodo, v_libro_emitidas_aeat.tipo_iva, (split_part(v_libro_emitidas_aeat.clave_operacion, ' '::text, 1))
        ), sop AS (
         SELECT v_libro_recibidas.marca,
            v_libro_recibidas.ejercicio,
            v_libro_recibidas.periodo,
            sum(v_libro_recibidas.base_deducible) FILTER (WHERE (NOT v_libro_recibidas.isp)) AS base_interior,
            sum(v_libro_recibidas.cuota_deducible) FILTER (WHERE (NOT v_libro_recibidas.isp)) AS cuota_interior,
            sum(v_libro_recibidas.cuota_no_deducible) FILTER (WHERE (NOT v_libro_recibidas.isp)) AS cuota_no_deducible,
            sum(v_libro_recibidas.base) FILTER (WHERE v_libro_recibidas.isp) AS base_isp
           FROM v_libro_recibidas
          GROUP BY v_libro_recibidas.marca, v_libro_recibidas.ejercicio, v_libro_recibidas.periodo
        ), p AS (
         SELECT dev.marca,
            dev.ejercicio,
            dev.periodo
           FROM dev
        UNION
         SELECT sop.marca,
            sop.ejercicio,
            sop.periodo
           FROM sop
        )
 SELECT p.marca,
    p.ejercicio,
    p.periodo,
    round(COALESCE(( SELECT sum(d.base) AS sum
           FROM dev d
          WHERE ((d.marca = p.marca) AND (d.ejercicio = p.ejercicio) AND (d.periodo = p.periodo) AND (d.tipo_iva = (21)::numeric))), (0)::numeric), 2) AS devengado_21_base,
    round(COALESCE(( SELECT sum(d.cuota) AS sum
           FROM dev d
          WHERE ((d.marca = p.marca) AND (d.ejercicio = p.ejercicio) AND (d.periodo = p.periodo) AND (d.tipo_iva = (21)::numeric))), (0)::numeric), 2) AS devengado_21_cuota,
    round(COALESCE(( SELECT sum(d.base) AS sum
           FROM dev d
          WHERE ((d.marca = p.marca) AND (d.ejercicio = p.ejercicio) AND (d.periodo = p.periodo) AND (d.tipo_iva = (10)::numeric))), (0)::numeric), 2) AS devengado_10_base,
    round(COALESCE(( SELECT sum(d.cuota) AS sum
           FROM dev d
          WHERE ((d.marca = p.marca) AND (d.ejercicio = p.ejercicio) AND (d.periodo = p.periodo) AND (d.tipo_iva = (10)::numeric))), (0)::numeric), 2) AS devengado_10_cuota,
    round(COALESCE(( SELECT sum(d.base) AS sum
           FROM dev d
          WHERE ((d.marca = p.marca) AND (d.ejercicio = p.ejercicio) AND (d.periodo = p.periodo) AND (d.tipo_iva = (0)::numeric))), (0)::numeric), 2) AS no_sujeta_o_isp_base,
    round(COALESCE(s.base_isp, (0)::numeric), 2) AS isp_recibido_base,
    round((COALESCE(s.base_isp, (0)::numeric) * 0.21), 2) AS isp_autorepercutido_cuota,
    round(COALESCE(s.base_interior, (0)::numeric), 2) AS soportado_base,
    round(COALESCE(s.cuota_interior, (0)::numeric), 2) AS soportado_cuota,
    round((COALESCE(( SELECT sum(d.cuota) AS sum
           FROM dev d
          WHERE ((d.marca = p.marca) AND (d.ejercicio = p.ejercicio) AND (d.periodo = p.periodo))), (0)::numeric) - COALESCE(s.cuota_interior, (0)::numeric)), 2) AS resultado_orientativo,
    round(COALESCE(s.cuota_no_deducible, (0)::numeric), 2) AS soportado_no_deducible_cuota
   FROM (p
     LEFT JOIN sop s ON (((s.marca = p.marca) AND (s.ejercicio = p.ejercicio) AND (s.periodo = p.periodo))));
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"aec24e15-8bc0-4bce-abd6-9294ed695ea3","role":"authenticated"}', true);
do $$
declare r record; nd numeric; dif int; n int := 0;
begin
  if (select count(*) from _antes) = 0 then raise exception 'FALLO: sin filas (¿usuario admin?)'; end if;
  select count(*) into dif from _antes a join public.v_obra_margen d using (obra_id)
   where (a.ingreso_devengado, a.margen_devengado, a.anticipos) is distinct from (d.ingreso_devengado, d.margen_devengado, d.anticipos)
     and not exists (select 1 from public.obra_condiciones_factura k where k.obra_id = a.obra_id and k.anticipo_importe = 0);
  if dif > 0 then raise exception 'FALLO: % obras sin condiciones de anticipo 0 cambian de margen', dif; end if;
  for r in select a.marca, a.ejercicio, a.periodo, a.soportado_cuota ca, d.soportado_cuota cd,
                  a.resultado_orientativo ra, d.resultado_orientativo rd, d.soportado_no_deducible_cuota ndv
             from _a303 a join public.v_borrador_303 d using (marca, ejercicio, periodo) loop
    select coalesce(sum(f.iva), 0) into nd from public.facturas_recibidas f
     where f.marca = r.marca and extract(year from f.fecha) = r.ejercicio and 'T' || extract(quarter from f.fecha) = r.periodo
       and f.estado in ('revisada','pagada') and not f.isp
       and exists (select 1 from public.teso_gastos g where g.factura_id = f.id and not g.deducible)
       and not exists (select 1 from public.teso_gastos g where g.factura_id = f.id and g.deducible);
    if round(r.ca - r.cd, 2) <> nd or r.ndv <> nd or round(r.rd - r.ra, 2) <> nd then
      raise exception 'FALLO 303 % % %', r.marca, r.ejercicio, r.periodo; end if;
    n := n + 1;
  end loop;
  if n = 0 or n <> (select count(*) from public.v_borrador_303) then raise exception 'FALLO: filas del 303'; end if;
  perform set_config('s9.n', n::text, true);
end $$;
reset role;
do $$ begin
  if exists (select 1 from pg_class where relname in ('v_obra_margen','v_libro_recibidas','v_borrador_303')
              and not coalesce(reloptions, '{}') @> array['security_invoker=true']) then raise exception 'FALLO security_invoker'; end if;
  if has_table_privilege('anon','public.v_obra_margen','select') or has_table_privilege('anon','public.v_borrador_303','select')
     or has_table_privilege('anon','public.v_libro_recibidas','select') then raise exception 'FALLO anon'; end if;
  raise exception 'PRUEBA_OK_TODO margen sin cambios en obras sin anticipo 0; 303 cuadra en % trimestres', current_setting('s9.n');
end $$;
rollback;
