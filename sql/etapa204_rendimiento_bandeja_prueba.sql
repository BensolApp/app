-- etapa204 · prueba (BEGIN…ROLLBACK): mismos recuentos y mismo contenido (hash) por rol y marca antes y después.
-- Usuarios reales elegidos por rol dentro de la transacción: admin con BENSOL y MARES; jefe, presupuestos y operario sin MARES.
begin;
set local statement_timeout = '120s';
create temp table usuarios on commit drop as
  select 'admin' as rol, (select e.user_id from public.empleados e where e.rol='admin' and e.activo and e.user_id is not null
     and exists (select 1 from public.usuario_marcas um where um.user_id=e.user_id and um.marca='MARES') limit 1) as uid
  union all
  select r, (select e.user_id from public.empleados e where e.rol=r and e.activo and e.user_id is not null
     and not exists (select 1 from public.usuario_marcas um where um.user_id=e.user_id and um.marca='MARES') limit 1)
  from unnest(array['jefe','presupuestos','operario']) r;
do $$ begin if exists (select 1 from pg_temp.usuarios where uid is null) then raise exception 'PRUEBA_FALLO: falta un usuario de prueba por rol'; end if; end $$;
create temp table recuento (fase text, rol text, obj text, n bigint, h bigint) on commit drop;
grant all on pg_temp.recuento to authenticated;
select set_config('request.jwt.claims', json_build_object('sub',(select uid from pg_temp.usuarios where rol='admin'),'role','authenticated')::text, true);
set local role authenticated;
insert into pg_temp.recuento select 'antes','admin','teso_conciliacion', count(*), coalesce(sum(hashtext(x::text)::bigint),0) from public.teso_conciliacion x;
insert into pg_temp.recuento select 'antes','admin','teso_cuentas', count(*), coalesce(sum(hashtext(x::text)::bigint),0) from public.teso_cuentas x;
insert into pg_temp.recuento select 'antes','admin','teso_gastos', count(*), coalesce(sum(hashtext(x::text)::bigint),0) from public.teso_gastos x;
insert into pg_temp.recuento select 'antes','admin','teso_movimientos', count(*), coalesce(sum(hashtext(x::text)::bigint),0) from public.teso_movimientos x;
insert into pg_temp.recuento select 'antes','admin','teso_terceros', count(*), coalesce(sum(hashtext(x::text)::bigint),0) from public.teso_terceros x;
insert into pg_temp.recuento select 'antes','admin','v_conciliacion_propuestas', count(*), coalesce(sum(hashtext(x::text)::bigint),0) from public.v_conciliacion_propuestas x;
insert into pg_temp.recuento select 'antes','admin','v_inicio_bandeja', sum(n), sum(hashtext(tipo||n)::bigint) from public.v_inicio_bandeja;
reset role;
select set_config('request.jwt.claims', json_build_object('sub',(select uid from pg_temp.usuarios where rol='jefe'),'role','authenticated')::text, true);
set local role authenticated;
insert into pg_temp.recuento select 'antes','jefe','teso_conciliacion', count(*), coalesce(sum(hashtext(x::text)::bigint),0) from public.teso_conciliacion x;
insert into pg_temp.recuento select 'antes','jefe','teso_cuentas', count(*), coalesce(sum(hashtext(x::text)::bigint),0) from public.teso_cuentas x;
insert into pg_temp.recuento select 'antes','jefe','teso_gastos', count(*), coalesce(sum(hashtext(x::text)::bigint),0) from public.teso_gastos x;
insert into pg_temp.recuento select 'antes','jefe','teso_movimientos', count(*), coalesce(sum(hashtext(x::text)::bigint),0) from public.teso_movimientos x;
insert into pg_temp.recuento select 'antes','jefe','teso_terceros', count(*), coalesce(sum(hashtext(x::text)::bigint),0) from public.teso_terceros x;
insert into pg_temp.recuento select 'antes','jefe','v_conciliacion_propuestas', count(*), coalesce(sum(hashtext(x::text)::bigint),0) from public.v_conciliacion_propuestas x;
insert into pg_temp.recuento select 'antes','jefe','v_inicio_bandeja', sum(n), sum(hashtext(tipo||n)::bigint) from public.v_inicio_bandeja;
reset role;
select set_config('request.jwt.claims', json_build_object('sub',(select uid from pg_temp.usuarios where rol='presupuestos'),'role','authenticated')::text, true);
set local role authenticated;
insert into pg_temp.recuento select 'antes','presupuestos','teso_conciliacion', count(*), coalesce(sum(hashtext(x::text)::bigint),0) from public.teso_conciliacion x;
insert into pg_temp.recuento select 'antes','presupuestos','teso_cuentas', count(*), coalesce(sum(hashtext(x::text)::bigint),0) from public.teso_cuentas x;
insert into pg_temp.recuento select 'antes','presupuestos','teso_gastos', count(*), coalesce(sum(hashtext(x::text)::bigint),0) from public.teso_gastos x;
insert into pg_temp.recuento select 'antes','presupuestos','teso_movimientos', count(*), coalesce(sum(hashtext(x::text)::bigint),0) from public.teso_movimientos x;
insert into pg_temp.recuento select 'antes','presupuestos','teso_terceros', count(*), coalesce(sum(hashtext(x::text)::bigint),0) from public.teso_terceros x;
insert into pg_temp.recuento select 'antes','presupuestos','v_conciliacion_propuestas', count(*), coalesce(sum(hashtext(x::text)::bigint),0) from public.v_conciliacion_propuestas x;
insert into pg_temp.recuento select 'antes','presupuestos','v_inicio_bandeja', sum(n), sum(hashtext(tipo||n)::bigint) from public.v_inicio_bandeja;
reset role;
select set_config('request.jwt.claims', json_build_object('sub',(select uid from pg_temp.usuarios where rol='operario'),'role','authenticated')::text, true);
set local role authenticated;
insert into pg_temp.recuento select 'antes','operario','teso_conciliacion', count(*), coalesce(sum(hashtext(x::text)::bigint),0) from public.teso_conciliacion x;
insert into pg_temp.recuento select 'antes','operario','teso_cuentas', count(*), coalesce(sum(hashtext(x::text)::bigint),0) from public.teso_cuentas x;
insert into pg_temp.recuento select 'antes','operario','teso_gastos', count(*), coalesce(sum(hashtext(x::text)::bigint),0) from public.teso_gastos x;
insert into pg_temp.recuento select 'antes','operario','teso_movimientos', count(*), coalesce(sum(hashtext(x::text)::bigint),0) from public.teso_movimientos x;
insert into pg_temp.recuento select 'antes','operario','teso_terceros', count(*), coalesce(sum(hashtext(x::text)::bigint),0) from public.teso_terceros x;
insert into pg_temp.recuento select 'antes','operario','v_conciliacion_propuestas', count(*), coalesce(sum(hashtext(x::text)::bigint),0) from public.v_conciliacion_propuestas x;
insert into pg_temp.recuento select 'antes','operario','v_inicio_bandeja', sum(n), sum(hashtext(tipo||n)::bigint) from public.v_inicio_bandeja;
reset role;
-- etapa204 · Rendimiento de la bandeja (v_inicio_bandeja → v_conciliacion_propuestas).
-- Las políticas de administración de tesorería llamaban a es_admin() fila a fila; con el plan
-- anidado de v_conciliacion_propuestas eran ~37.600 llamadas (12,4 s > límite de 8 s de la API).
-- Se envuelve en (select …) para evaluarla una vez por consulta. Misma lógica: no cambia quién ve qué.
-- Medido como admin: v_inicio_bandeja 12.448 ms → 226 ms; v_conciliacion_propuestas (Tesorería) 12.371 ms → 220 ms.
-- es_admin() no depende de la fila: (select …) la evalúa una vez por consulta (initPlan) en lugar de una por fila.
alter policy teso_conciliacion_select on public.teso_conciliacion using ((select public.es_admin()));
alter policy teso_conciliacion_escribir on public.teso_conciliacion
  using ((select public.es_admin()) and not public.teso_cuenta_ajena((select m.cuenta_id from public.teso_movimientos m where m.id = teso_conciliacion.movimiento_id)))
  with check ((select public.es_admin()) and not public.teso_cuenta_ajena((select m.cuenta_id from public.teso_movimientos m where m.id = teso_conciliacion.movimiento_id)));
alter policy teso_cuentas_select on public.teso_cuentas using ((select public.es_admin()));
alter policy teso_gastos_admin on public.teso_gastos using ((select public.es_admin())) with check ((select public.es_admin()));
alter policy teso_movimientos_select on public.teso_movimientos
  using ((select public.es_admin()) and ((not public.teso_cuenta_ajena(cuenta_id)) or (estado = 'clasificado' and tipo is distinct from 'personal')));
alter policy teso_movimientos_escribir on public.teso_movimientos
  using ((select public.es_admin()) and not public.teso_cuenta_ajena(cuenta_id))
  with check ((select public.es_admin()) and not public.teso_cuenta_ajena(cuenta_id));
alter policy teso_terceros_admin on public.teso_terceros using ((select public.es_admin())) with check ((select public.es_admin()));

select set_config('request.jwt.claims', json_build_object('sub',(select uid from pg_temp.usuarios where rol='admin'),'role','authenticated')::text, true);
set local role authenticated;
insert into pg_temp.recuento select 'despues','admin','teso_conciliacion', count(*), coalesce(sum(hashtext(x::text)::bigint),0) from public.teso_conciliacion x;
insert into pg_temp.recuento select 'despues','admin','teso_cuentas', count(*), coalesce(sum(hashtext(x::text)::bigint),0) from public.teso_cuentas x;
insert into pg_temp.recuento select 'despues','admin','teso_gastos', count(*), coalesce(sum(hashtext(x::text)::bigint),0) from public.teso_gastos x;
insert into pg_temp.recuento select 'despues','admin','teso_movimientos', count(*), coalesce(sum(hashtext(x::text)::bigint),0) from public.teso_movimientos x;
insert into pg_temp.recuento select 'despues','admin','teso_terceros', count(*), coalesce(sum(hashtext(x::text)::bigint),0) from public.teso_terceros x;
insert into pg_temp.recuento select 'despues','admin','v_conciliacion_propuestas', count(*), coalesce(sum(hashtext(x::text)::bigint),0) from public.v_conciliacion_propuestas x;
insert into pg_temp.recuento select 'despues','admin','v_inicio_bandeja', sum(n), sum(hashtext(tipo||n)::bigint) from public.v_inicio_bandeja;
reset role;
select set_config('request.jwt.claims', json_build_object('sub',(select uid from pg_temp.usuarios where rol='jefe'),'role','authenticated')::text, true);
set local role authenticated;
insert into pg_temp.recuento select 'despues','jefe','teso_conciliacion', count(*), coalesce(sum(hashtext(x::text)::bigint),0) from public.teso_conciliacion x;
insert into pg_temp.recuento select 'despues','jefe','teso_cuentas', count(*), coalesce(sum(hashtext(x::text)::bigint),0) from public.teso_cuentas x;
insert into pg_temp.recuento select 'despues','jefe','teso_gastos', count(*), coalesce(sum(hashtext(x::text)::bigint),0) from public.teso_gastos x;
insert into pg_temp.recuento select 'despues','jefe','teso_movimientos', count(*), coalesce(sum(hashtext(x::text)::bigint),0) from public.teso_movimientos x;
insert into pg_temp.recuento select 'despues','jefe','teso_terceros', count(*), coalesce(sum(hashtext(x::text)::bigint),0) from public.teso_terceros x;
insert into pg_temp.recuento select 'despues','jefe','v_conciliacion_propuestas', count(*), coalesce(sum(hashtext(x::text)::bigint),0) from public.v_conciliacion_propuestas x;
insert into pg_temp.recuento select 'despues','jefe','v_inicio_bandeja', sum(n), sum(hashtext(tipo||n)::bigint) from public.v_inicio_bandeja;
reset role;
select set_config('request.jwt.claims', json_build_object('sub',(select uid from pg_temp.usuarios where rol='presupuestos'),'role','authenticated')::text, true);
set local role authenticated;
insert into pg_temp.recuento select 'despues','presupuestos','teso_conciliacion', count(*), coalesce(sum(hashtext(x::text)::bigint),0) from public.teso_conciliacion x;
insert into pg_temp.recuento select 'despues','presupuestos','teso_cuentas', count(*), coalesce(sum(hashtext(x::text)::bigint),0) from public.teso_cuentas x;
insert into pg_temp.recuento select 'despues','presupuestos','teso_gastos', count(*), coalesce(sum(hashtext(x::text)::bigint),0) from public.teso_gastos x;
insert into pg_temp.recuento select 'despues','presupuestos','teso_movimientos', count(*), coalesce(sum(hashtext(x::text)::bigint),0) from public.teso_movimientos x;
insert into pg_temp.recuento select 'despues','presupuestos','teso_terceros', count(*), coalesce(sum(hashtext(x::text)::bigint),0) from public.teso_terceros x;
insert into pg_temp.recuento select 'despues','presupuestos','v_conciliacion_propuestas', count(*), coalesce(sum(hashtext(x::text)::bigint),0) from public.v_conciliacion_propuestas x;
insert into pg_temp.recuento select 'despues','presupuestos','v_inicio_bandeja', sum(n), sum(hashtext(tipo||n)::bigint) from public.v_inicio_bandeja;
reset role;
select set_config('request.jwt.claims', json_build_object('sub',(select uid from pg_temp.usuarios where rol='operario'),'role','authenticated')::text, true);
set local role authenticated;
insert into pg_temp.recuento select 'despues','operario','teso_conciliacion', count(*), coalesce(sum(hashtext(x::text)::bigint),0) from public.teso_conciliacion x;
insert into pg_temp.recuento select 'despues','operario','teso_cuentas', count(*), coalesce(sum(hashtext(x::text)::bigint),0) from public.teso_cuentas x;
insert into pg_temp.recuento select 'despues','operario','teso_gastos', count(*), coalesce(sum(hashtext(x::text)::bigint),0) from public.teso_gastos x;
insert into pg_temp.recuento select 'despues','operario','teso_movimientos', count(*), coalesce(sum(hashtext(x::text)::bigint),0) from public.teso_movimientos x;
insert into pg_temp.recuento select 'despues','operario','teso_terceros', count(*), coalesce(sum(hashtext(x::text)::bigint),0) from public.teso_terceros x;
insert into pg_temp.recuento select 'despues','operario','v_conciliacion_propuestas', count(*), coalesce(sum(hashtext(x::text)::bigint),0) from public.v_conciliacion_propuestas x;
insert into pg_temp.recuento select 'despues','operario','v_inicio_bandeja', sum(n), sum(hashtext(tipo||n)::bigint) from public.v_inicio_bandeja;
reset role;
do $$
declare d int; a int;
begin
  select count(*) into a from pg_temp.recuento where fase='antes';
  select count(*) into d from pg_temp.recuento a join pg_temp.recuento b on b.rol=a.rol and b.obj=a.obj and b.fase='despues'
   where a.fase='antes' and a.n is not distinct from b.n and a.h is not distinct from b.h;
  if a <> 28 or d <> a then raise exception 'PRUEBA_FALLO: % de % recuentos iguales', d, a; end if;
  if not exists (select 1 from pg_temp.recuento where fase='despues' and rol='admin' and obj='teso_gastos' and n>0) then raise exception 'PRUEBA_FALLO admin sin gastos'; end if;
  raise notice 'PRUEBA_OK_TODO (% recuentos iguales)', d;
end $$;
select fase, rol, obj, n from pg_temp.recuento order by rol, obj, fase;
rollback;
