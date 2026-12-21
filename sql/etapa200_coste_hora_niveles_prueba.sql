-- etapa200_coste_hora_niveles_prueba
-- Prueba de etapa200 en una transacción que nunca se confirma: guarda el margen de OB-008/OB-009 (etapa199), aplica la
-- subida (copia literal) y comprueba: etapa199 → empresa 20,10; margen recalculado = horas reales × 20,10 (a mano);
-- prioridad persona > obra > empresa con vigencias; cierre del anterior por nivel (y alta con fecha pasada); empresa
-- por marca de la obra (una fila de MARES no entra en BENSOL); solo Administración ve/edita; Presupuestos (ve_costes)
-- y un jefe con ver_costes no leen filas ni sueldos pero sí el margen agregado; después aplica la bajada (copia
-- literal) y comprueba que todo queda como en etapa199 (mismo margen). Usuarios existentes; nada en auth.users.
-- Resultado esperado: ERROR «PRUEBA_OK_TODO» (todo deshecho). Cualquier otro error = fallo.
begin;
create temp table _p200 (k text primary key, n numeric) on commit drop;
grant all on _p200 to authenticated;

-- Margen antes (etapa199), como Administración
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"aec24e15-8bc0-4bce-abd6-9294ed695ea3","role":"authenticated"}', true);
insert into _p200 select 'antes_' || numero, coste_mano_obra_real from public.v_obra_economia
 where obra_id in ('f1ca481e-fe4a-4332-9d2b-f519f4f19722', '1be2856a-ecf4-40f7-aa3d-46ae15f279be');
reset role;

-- ======== Subida (copia de etapa200_coste_hora_niveles.sql) ========
-- etapa200_coste_hora_niveles · BEN-SIS-MEM-016 (coste por hora de la mano de obra en 3 niveles)
-- Para cada hora (persona P, obra O, fecha F) se usa el PRIMER coste vigente en F: 1) persona · 2) obra · 3) empresa
-- (marca de la obra). No se combinan. Sin ninguno: la hora se señala sin coste (no se inventa).
--  1) empleado_costes: + ambito ('persona'|'obra'|'empresa'|'externo'), obra_id, marca. Checks por ámbito.
--     Disparador BEFORE que rellena ámbito y marca (persona → marca del empleado; obra → de la obra; externo → de quien
--     lo crea; empresa → obligatoria) y, si se mete un coste con fecha pasada antes de otro ya existente, le pone
--     «hasta» = día anterior al siguiente. Un solo coste por (ámbito, clave, desde).
--  2) cerrar_coste_anterior: cierra el anterior del MISMO nivel y clave (persona, obra, empresa+marca, externo como antes),
--     también si se solapa con uno ya cerrado.
--  3) Datos: las 4 filas por persona de etapa199 (20,11 €/h) → 1 fila de empresa BENSOL 20,10 €/h desde 01/12/2026.
--  4) RLS: persona/obra/empresa solo Administración de la marca (private.es_admin_marca(marca)), sin ver_costes
--     (son sueldos). Externo (mano extra) como antes: ve_costes(). d11_marca restrictiva pasa a la columna marca.
--  5) private.coste_hora_nivel (interna, para vistas invoker y RPC definer; gate ve_costes() como coste_hora_de) y
--     public.coste_hora_aplicable(empleado, obra, fecha) → {coste, nivel} (solo admin de la marca).
--     public.coste_hora_de pasa a solo admin (antes la llamaba presupuestos y ahora devolvería sueldos).
--     public.coste_obra_personas(obra): horas y € por persona y nivel aplicado (Ficha de obra · Mano de obra).
--     Las dos públicas son invoker (filtran con es_admin_marca; la interna definer es la única que salta RLS).
--  6) Margen: v_obra_economia, v_obra_economia_categoria, v_obra_mo_prevista_real y margen_obra_partidas pasan a
--     coste_hora_nivel hora a hora (persona > obra > empresa). Mismas columnas (v_obra_margen no cambia).
-- Vuelta atrás: etapa200_coste_hora_niveles_down.sql (deja etapa199). Prueba: etapa200_coste_hora_niveles_prueba.sql.

-- 1) Columnas, checks y relleno
alter table public.empleado_costes
  add column ambito text,
  add column obra_id uuid references public.obras(id) on delete cascade,
  add column marca text;

update public.empleado_costes
   set ambito = case when empleado_id is not null then 'persona' else 'externo' end,
       marca = coalesce(private.marca_empleado(empleado_id), private.marca_empleado(creado_por), 'BENSOL');

alter table public.empleado_costes
  alter column ambito set not null,
  alter column marca set not null,
  drop constraint empleado_costes_quien,
  add constraint empleado_costes_marca_check check (marca = any (array['BENSOL','MARES','PIONEROS','VERA'])),
  add constraint empleado_costes_ambito check (
       (ambito = 'persona' and empleado_id is not null and obra_id is null and externo is null)
    or (ambito = 'obra'    and obra_id is not null and empleado_id is null and externo is null)
    or (ambito = 'empresa' and empleado_id is null and obra_id is null and externo is null)
    or (ambito = 'externo' and externo is not null and empleado_id is null and obra_id is null)),
  add constraint empleado_costes_fechas check (hasta is null or hasta >= desde);

create unique index empleado_costes_unico on public.empleado_costes
  (ambito, marca, coalesce(empleado_id::text, obra_id::text, externo, ''), desde);
create index empleado_costes_obra_idx on public.empleado_costes (obra_id) where obra_id is not null;

comment on column public.empleado_costes.ambito is 'Nivel del coste/hora (etapa200): persona > obra > empresa; externo = mano extra sin ficha.';
comment on column public.empleado_costes.marca is 'Empresa (D11). persona: la del empleado; obra: la de la obra; externo: la de quien lo crea.';

-- 2) Relleno y coherencia (BEFORE) + cierre del anterior por nivel (AFTER)
create or replace function private.empleado_costes_completar()
 returns trigger language plpgsql security definer set search_path to ''
as $$
declare v_sig date;
begin
  new.ambito := coalesce(new.ambito, case when new.empleado_id is not null then 'persona'
                                          when new.obra_id is not null then 'obra'
                                          when new.externo is not null then 'externo' else 'empresa' end);
  new.marca := case new.ambito
    when 'persona' then private.marca_empleado(new.empleado_id)
    when 'obra' then private.marca_obra(new.obra_id)
    when 'externo' then coalesce(new.marca, private.marca_empleado(new.creado_por), private.marca_empleado(public.empleado_id_actual()))
    else new.marca end;
  if new.marca is null then raise exception 'Falta la empresa del coste por hora' using errcode = '23502'; end if;
  -- Alta con fecha pasada delante de otro ya puesto: termina el día antes del siguiente del mismo nivel
  if tg_op = 'INSERT' and new.hasta is null then
    select min(c.desde) into v_sig from public.empleado_costes c
     where c.ambito = new.ambito and (new.ambito = 'externo' or c.marca = new.marca) and c.desde > new.desde
       and c.empleado_id is not distinct from new.empleado_id and c.obra_id is not distinct from new.obra_id
       and c.externo is not distinct from new.externo;
    if v_sig is not null then new.hasta := v_sig - 1; end if;
  end if;
  return new;
end $$;
revoke all on function private.empleado_costes_completar() from public, anon, authenticated;

create trigger empleado_costes_completar before insert or update on public.empleado_costes
  for each row execute function private.empleado_costes_completar();

create or replace function public.cerrar_coste_anterior()
 returns trigger language plpgsql set search_path to 'public'
as $$
begin
  -- etapa200: cierra el anterior del mismo nivel y clave (también si ya estaba cerrado pero se solapa)
  update public.empleado_costes
     set hasta = new.desde - 1
   where id <> new.id and desde < new.desde and (hasta is null or hasta >= new.desde)
     and ambito = new.ambito and (new.ambito = 'externo' or marca = new.marca)   -- externo: sin marca, como antes
     and empleado_id is not distinct from new.empleado_id
     and obra_id is not distinct from new.obra_id
     and externo is not distinct from new.externo;
  return new;
end;
$$;

-- 3) Datos: etapa199 (4 personas a 20,11) → empresa BENSOL 20,10 desde 01/12/2026
delete from public.empleado_costes
 where ambito = 'persona' and desde = date '2026-12-01' and coste_hora = 20.11
   and nota = 'estimación de Benjamín; pendiente de nóminas BSA (15 €/h + 900 €/mes cargas / 176 h)';
insert into public.empleado_costes (ambito, marca, coste_hora, desde, nota, creado_por)
select 'empresa', 'BENSOL', 20.10, date '2026-12-01', 'estimación de Benjamín; pendiente de nóminas BSA (etapa200)', null
 where not exists (select 1 from public.empleado_costes where ambito = 'empresa' and marca = 'BENSOL' and desde = date '2026-12-01');

-- 4) RLS
drop policy if exists empleado_costes_costes on public.empleado_costes;
create policy empleado_costes_admin on public.empleado_costes for all to authenticated
  using (ambito <> 'externo' and (select private.es_admin_marca(marca)))
  with check (ambito <> 'externo' and (select private.es_admin_marca(marca)));
create policy empleado_costes_externo on public.empleado_costes for all to authenticated
  using (ambito = 'externo' and (select public.ve_costes()))
  with check (ambito = 'externo' and (select public.ve_costes()));
drop policy if exists d11_marca on public.empleado_costes;
create policy d11_marca on public.empleado_costes as restrictive for all to authenticated
  using (marca = any ((select private.marcas_usuario())::text[]))
  with check (marca = any ((select private.marcas_usuario())::text[]));
update private.d11_rls_cfg set expr = 'marca::text' where tabla = 'empleado_costes';
revoke all on public.empleado_costes from anon;

-- 5) Funciones
create or replace function private.coste_hora_nivel(p_empleado uuid, p_obra uuid, p_fecha date)
 returns table (coste numeric, nivel text)
 language sql stable security definer set search_path to ''
as $$
  select c.coste_hora, c.ambito
    from public.empleado_costes c
   where public.ve_costes()   -- como coste_hora_de: sin ver costes, nada (las vistas son invoker)
     and c.desde <= p_fecha and (c.hasta is null or c.hasta >= p_fecha)
     and ((c.ambito = 'persona' and c.empleado_id = p_empleado)
       or (c.ambito = 'obra' and c.obra_id = p_obra)
       or (c.ambito = 'empresa' and c.marca = coalesce(private.marca_obra(p_obra), private.marca_empleado(p_empleado))))
   order by case c.ambito when 'persona' then 1 when 'obra' then 2 else 3 end, c.desde desc
   limit 1
$$;
revoke all on function private.coste_hora_nivel(uuid, uuid, date) from public, anon;
grant execute on function private.coste_hora_nivel(uuid, uuid, date) to authenticated, service_role;

create or replace function public.coste_hora_aplicable(p_empleado uuid, p_obra uuid, p_fecha date)
 returns table (coste numeric, nivel text)
 language sql stable security invoker set search_path to ''
as $$
  select n.coste, n.nivel from private.coste_hora_nivel(p_empleado, p_obra, p_fecha) n
   where private.es_admin_marca(coalesce(private.marca_obra(p_obra), private.marca_empleado(p_empleado)))
$$;
revoke all on function public.coste_hora_aplicable(uuid, uuid, date) from public, anon;
grant execute on function public.coste_hora_aplicable(uuid, uuid, date) to authenticated, service_role;

create or replace function public.coste_hora_de(p_empleado uuid, p_fecha date)
 returns numeric language sql stable security definer set search_path to 'public'
as $$
  -- etapa200: el de la persona o, si no tiene, el de su empresa; solo Administración de su marca (son sueldos)
  select n.coste from private.coste_hora_nivel(p_empleado, null, p_fecha) n
   where private.es_admin_marca(private.marca_empleado(p_empleado))
$$;

create or replace function public.coste_obra_personas(p_obra uuid)
 returns table (empleado_id uuid, nombre text, nivel text, coste_hora numeric, horas numeric, coste numeric, desde date, hasta date)
 language sql stable security invoker set search_path to ''
as $$
  select h.empleado_id, e.nombre, coalesce(n.nivel, 'sin_coste'), n.coste,
         round(sum(h.minutos) / 60.0, 2), round(sum(h.minutos / 60.0 * coalesce(n.coste, 0)), 2), min(h.fecha), max(h.fecha)
    from public.v_obra_horas_reales h
    left join public.empleados e on e.id = h.empleado_id
    left join lateral private.coste_hora_nivel(h.empleado_id, h.obra_id, h.fecha) n on true
   where h.obra_id = p_obra and private.es_admin_marca(private.marca_obra(p_obra))
   group by h.empleado_id, e.nombre, n.nivel, n.coste
   order by e.nombre, min(h.fecha)
$$;
revoke all on function public.coste_obra_personas(uuid) from public, anon;
grant execute on function public.coste_obra_personas(uuid) to authenticated, service_role;

-- 6) Margen hora a hora con el coste aplicable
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
                    (SELECT n.coste FROM private.coste_hora_nivel(p.empleado_id, p.obra_id, p.fecha) n) AS ch
                 OFFSET 0) x
          GROUP BY p.obra_id, (date_trunc('month'::text, p.fecha::timestamp with time zone)::date)
        ), "real" AS (
         SELECT h.obra_id,
            date_trunc('month'::text, h.fecha::timestamp with time zone)::date AS mes,
            sum(h.minutos)::numeric / 60.0 AS horas,
            sum(h.minutos::numeric / 60.0 * x.ch) AS coste,
            count(*) FILTER (WHERE x.ch IS NULL) AS sin_coste
           FROM v_obra_horas_reales h
             CROSS JOIN LATERAL ( SELECT (SELECT n.coste FROM private.coste_hora_nivel(h.empleado_id, h.obra_id, h.fecha) n) AS ch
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
            sum(v_obra_horas_reales.minutos::numeric / 60.0 * COALESCE((SELECT n.coste FROM private.coste_hora_nivel(v_obra_horas_reales.empleado_id, v_obra_horas_reales.obra_id, v_obra_horas_reales.fecha) n), 0::numeric)) AS coste_mo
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
            sum(h.minutos::numeric / 60.0 * COALESCE(x.ch, 0::numeric)) AS coste_mano_obra_real,
            count(*) FILTER (WHERE x.ch IS NULL) AS dias_sin_coste,
            sum(h.minutos) FILTER (WHERE x.ch IS NULL)::numeric / 60.0 AS horas_sin_coste
           FROM v_obra_horas_reales h
             CROSS JOIN LATERAL ( SELECT (SELECT n.coste FROM private.coste_hora_nivel(h.empleado_id, h.obra_id, h.fecha) n) AS ch
                 OFFSET 0) x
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
           sum(ph.horas * coalesce((select n.coste from private.coste_hora_nivel(ph.empleado_id, p_obra, po.fecha) n), 0)) as c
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
-- ======== Comprobaciones tras la subida ========
do $$ begin
  if exists (select 1 from public.empleado_costes where coste_hora = 20.11) then raise exception 'FALLO: quedan filas 20,11 de etapa199'; end if;
  if (select count(*) from public.empleado_costes where ambito = 'empresa' and marca = 'BENSOL' and coste_hora = 20.10 and desde = '2026-12-01' and hasta is null) <> 1
    then raise exception 'FALLO: falta la fila de empresa 20,10'; end if;
end $$;

-- Como Administración
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"aec24e15-8bc0-4bce-abd6-9294ed695ea3","role":"authenticated"}', true);
do $$
declare
  o9 uuid := 'f1ca481e-fe4a-4332-9d2b-f519f4f19722'; o8 uuid := '1be2856a-ecf4-40f7-aa3d-46ae15f279be';
  e uuid := '05baa06b-9470-443a-9603-302307be143a';   -- operario BENSOL con horas en OB-009
  mario uuid := '975c5ec2-4d9d-46ee-add5-2be69e6f7ebb'; -- jefe con horas en OB-008
  r record; v_mano numeric; v_vista numeric;
begin
  -- Margen recalculado = cálculo a mano (horas reales desde 01/12 × 20,10; antes de diciembre, sin coste)
  for r in select o, num from (values (o9, 9), (o8, 8)) t(o, num) loop
    select round(coalesce(sum(minutos) filter (where fecha >= '2026-12-01'), 0) / 60.0 * 20.10, 2) into v_mano
      from public.v_obra_horas_reales where obra_id = r.o;
    select coste_mano_obra_real - coste_extra into v_vista from public.v_obra_economia where obra_id = r.o;
    if v_vista is distinct from v_mano then raise exception 'FALLO: margen OB-00% vista % ≠ a mano %', r.num, v_vista, v_mano; end if;
    insert into _p200 values ('despues_' || r.num, v_vista);
  end loop;
  if (select sum(coste_mano_obra) from public.margen_obra_partidas(o9)) is null then raise exception 'FALLO: margen_obra_partidas'; end if;

  -- Empresa
  select * into r from public.coste_hora_aplicable(e, o9, '2026-12-10');
  if r.coste <> 20.10 or r.nivel <> 'empresa' then raise exception 'FALLO: empresa %', r; end if;
  if exists (select 1 from public.coste_hora_aplicable(e, o9, '2026-11-20')) then raise exception 'FALLO: antes de 01/12 debía ser sin coste'; end if;
  -- Obra
  insert into public.empleado_costes (obra_id, coste_hora, desde) values (o9, 22, '2026-12-01');
  select * into r from public.coste_hora_aplicable(e, o9, '2026-12-10');
  if r.coste <> 22 or r.nivel <> 'obra' then raise exception 'FALLO: obra %', r; end if;
  select * into r from public.coste_hora_aplicable(mario, o8, '2026-12-10');
  if r.coste <> 20.10 or r.nivel <> 'empresa' then raise exception 'FALLO: el coste de OB-009 entra en OB-008 %', r; end if;
  -- Persona (manda en todas las obras)
  insert into public.empleado_costes (empleado_id, coste_hora, desde) values (e, 25, '2026-12-05');
  select * into r from public.coste_hora_aplicable(e, o9, '2026-12-10');
  if r.coste <> 25 or r.nivel <> 'persona' then raise exception 'FALLO: persona %', r; end if;
  select * into r from public.coste_hora_aplicable(e, o8, '2026-12-10');
  if r.coste <> 25 or r.nivel <> 'persona' then raise exception 'FALLO: persona en otra obra %', r; end if;
  select * into r from public.coste_hora_aplicable(e, o9, '2026-12-03');
  if r.coste <> 22 or r.nivel <> 'obra' then raise exception 'FALLO: vigencia persona %', r; end if;
  -- Cierre del anterior por nivel
  insert into public.empleado_costes (empleado_id, coste_hora, desde) values (e, 26, '2026-12-15');
  if (select hasta from public.empleado_costes where empleado_id = e and coste_hora = 25) <> '2026-12-14' then raise exception 'FALLO: cierre persona'; end if;
  if (select hasta from public.empleado_costes where obra_id = o9 and coste_hora = 22) is not null then raise exception 'FALLO: cerró la obra al poner persona'; end if;
  insert into public.empleado_costes (obra_id, coste_hora, desde) values (o9, 23, '2026-12-16');
  if (select hasta from public.empleado_costes where obra_id = o9 and coste_hora = 22) <> '2026-12-15' then raise exception 'FALLO: cierre obra'; end if;
  insert into public.empleado_costes (marca, coste_hora, desde) values ('BENSOL', 21, '2026-12-18');
  if (select hasta from public.empleado_costes where ambito = 'empresa' and marca = 'BENSOL' and coste_hora = 20.10) <> '2026-12-17' then raise exception 'FALLO: cierre empresa'; end if;
  select * into r from public.coste_hora_aplicable(mario, o8, '2026-12-20');
  if r.coste <> 21 or r.nivel <> 'empresa' then raise exception 'FALLO: empresa nueva %', r; end if;
  -- Alta con fecha pasada delante de una ya puesta: termina el día antes de la siguiente
  insert into public.empleado_costes (empleado_id, coste_hora, desde) values (e, 24, '2026-11-20');
  if (select hasta from public.empleado_costes where empleado_id = e and coste_hora = 24) <> '2026-12-04' then raise exception 'FALLO: hasta de la fecha pasada'; end if;
  select * into r from public.coste_hora_aplicable(e, o9, '2026-11-25');
  if r.coste <> 24 or r.nivel <> 'persona' then raise exception 'FALLO: fecha pasada %', r; end if;
  -- Separación de marcas: una empresa MARES no entra en obras de BENSOL
  insert into public.empleado_costes (marca, coste_hora, desde) values ('MARES', 30, '2026-11-01');
  select * into r from public.coste_hora_aplicable(mario, o8, '2026-11-20');
  if found and r.coste = 30 then raise exception 'FALLO: coste de Marès en obra de BENSOL'; end if;
  -- Checks
  begin insert into public.empleado_costes (ambito, empleado_id, obra_id, coste_hora, desde) values ('persona', e, o9, 1, '2026-12-01');
        raise exception 'FALLO: persona con obra'; exception when check_violation then null; end;
  begin insert into public.empleado_costes (obra_id, coste_hora, desde) values (o9, 1, '2026-12-16');
        raise exception 'FALLO: duplicado'; exception when unique_violation then null; end;
  -- Ficha de obra: nivel por persona
  if not exists (select 1 from public.coste_obra_personas(o9) where empleado_id = e and nivel = 'persona') then raise exception 'FALLO: coste_obra_personas'; end if;
  -- Auditoría con quién y cuándo
  if not exists (select 1 from public.auditoria where tabla = 'empleado_costes' and accion = 'I' and marca = 'BENSOL'
                  and usuario = 'aec24e15-8bc0-4bce-abd6-9294ed695ea3' and en is not null) then raise exception 'FALLO: auditoría'; end if;
end $$;
reset role;

-- Presupuestos (ve_costes) y un jefe con ver_costes en obras y personal: ni filas ni sueldos; margen agregado sí (presupuestos)
insert into public.usuario_permisos (user_id, marca, modulo, accion) values
  ('7c195636-50bc-4d0e-9595-2fd82028b065', 'BENSOL', 'obras', 'ver'), ('7c195636-50bc-4d0e-9595-2fd82028b065', 'BENSOL', 'obras', 'ver_costes'),
  ('7c195636-50bc-4d0e-9595-2fd82028b065', 'BENSOL', 'personal', 'ver'), ('7c195636-50bc-4d0e-9595-2fd82028b065', 'BENSOL', 'personal', 'ver_costes')
  on conflict do nothing;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"a1a89f66-d76c-4200-8897-b605586b2ccb","role":"authenticated"}', true);
do $$ begin
  if not public.ve_costes() then raise exception 'FALLO: presupuestos debía tener ve_costes'; end if;
  if exists (select 1 from public.empleado_costes) then raise exception 'FALLO: presupuestos lee filas de coste'; end if;
  if exists (select 1 from public.coste_hora_aplicable('05baa06b-9470-443a-9603-302307be143a', 'f1ca481e-fe4a-4332-9d2b-f519f4f19722', '2026-12-10')) then raise exception 'FALLO: presupuestos llama coste_hora_aplicable'; end if;
  if public.coste_hora_de('05baa06b-9470-443a-9603-302307be143a', '2026-12-10') is not null then raise exception 'FALLO: presupuestos llama coste_hora_de'; end if;
  if exists (select 1 from public.coste_obra_personas('f1ca481e-fe4a-4332-9d2b-f519f4f19722')) then raise exception 'FALLO: presupuestos llama coste_obra_personas'; end if;
  if (select sum(coste_real) from public.v_obra_mo_prevista_real where obra_id = 'f1ca481e-fe4a-4332-9d2b-f519f4f19722') is null then raise exception 'FALLO: presupuestos sin margen agregado'; end if;
  begin insert into public.empleado_costes (marca, coste_hora, desde) values ('BENSOL', 1, '2027-01-01');
        raise exception 'FALLO: presupuestos escribe'; exception when insufficient_privilege then null; end;
end $$;
select set_config('request.jwt.claims', '{"sub":"7c195636-50bc-4d0e-9595-2fd82028b065","role":"authenticated"}', true);
do $$ begin
  if not private.puede('obras', 'ver_costes', 'BENSOL') then raise exception 'FALLO: el jefe debía tener ver_costes'; end if;
  if exists (select 1 from public.empleado_costes) then raise exception 'FALLO: jefe con ver_costes lee filas'; end if;
  if exists (select 1 from public.coste_hora_aplicable('05baa06b-9470-443a-9603-302307be143a', 'f1ca481e-fe4a-4332-9d2b-f519f4f19722', '2026-12-10')) then raise exception 'FALLO: jefe llama coste_hora_aplicable'; end if;
  if exists (select 1 from public.coste_obra_personas('f1ca481e-fe4a-4332-9d2b-f519f4f19722')) then raise exception 'FALLO: jefe llama coste_obra_personas'; end if;
end $$;
reset role;

-- Quita las filas de la prueba (la bajada respeta los costes por persona que haya)
delete from public.empleado_costes where nota is null and coste_hora in (21, 22, 23, 24, 25, 26, 30);

-- ======== Bajada (copia de etapa200_coste_hora_niveles_down.sql) ========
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
-- ======== Comprobaciones tras la bajada (como etapa199) ========
do $$ begin
  if exists (select 1 from information_schema.columns where table_name = 'empleado_costes' and column_name in ('ambito', 'obra_id', 'marca')) then raise exception 'FALLO: down columnas'; end if;
  if to_regprocedure('public.coste_hora_aplicable(uuid,uuid,date)') is not null or to_regprocedure('private.coste_hora_nivel(uuid,uuid,date)') is not null then raise exception 'FALLO: down funciones'; end if;
  if (select count(*) from public.empleado_costes where coste_hora = 20.11 and desde = '2026-12-01') <> 4 then raise exception 'FALLO: down filas etapa199'; end if;
  if not exists (select 1 from pg_policy where polrelid = 'public.empleado_costes'::regclass and polname = 'empleado_costes_costes') then raise exception 'FALLO: down RLS'; end if;
end $$;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"aec24e15-8bc0-4bce-abd6-9294ed695ea3","role":"authenticated"}', true);
do $$ declare r record; begin
  for r in select o.numero, v.coste_mano_obra_real c from public.v_obra_economia v join public.obras o on o.id = v.obra_id
            where v.obra_id in ('f1ca481e-fe4a-4332-9d2b-f519f4f19722', '1be2856a-ecf4-40f7-aa3d-46ae15f279be') loop
    if r.c is distinct from (select n from _p200 where k = 'antes_' || r.numero) then raise exception 'FALLO: down margen OB-00% %', r.numero, r.c; end if;
  end loop;
  raise exception 'PRUEBA_OK_TODO antes OB-009 % después % · antes OB-008 % después %',
    (select n from _p200 where k = 'antes_9'), (select n from _p200 where k = 'despues_9'),
    (select n from _p200 where k = 'antes_8'), (select n from _p200 where k = 'despues_8');
end $$;
rollback;
