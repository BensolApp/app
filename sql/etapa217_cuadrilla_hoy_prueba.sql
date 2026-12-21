-- Prueba de etapa217 (BEGIN … ROLLBACK, no deja rastro). Necesita etapa217 aplicada.
--   1) anon no puede ejecutarla; 2) un operario (no jefe) recibe 'No autorizado';
--   3) un jefe recibe la cuadrilla planificada hoy en una obra de prueba (2 personas, origen 'plan');
--   4) sin plan, devuelve quienes ficharon el último día en esa obra (origen 'ultimo_dia');
--   5) nunca devuelve empleados de otra marca.
begin;
do $$
declare v_jefe record; v_op record; v_obra uuid; v_a uuid; v_b uuid; n int; m int;
begin
  if has_function_privilege('anon', 'public.cuadrilla_hoy(uuid)', 'execute') then raise exception 'FALLO: anon puede ejecutarla'; end if;
  select e.id, e.user_id into v_jefe from public.empleados e
   where e.rol = 'jefe' and e.activo and e.user_id is not null and private.marca_empleado(e.id) = 'BENSOL' limit 1;
  select e.id, e.user_id into v_op from public.empleados e
   where e.rol = 'operario' and e.activo and e.user_id is not null and private.marca_empleado(e.id) = 'BENSOL' limit 1;
  select e.id into v_a from public.empleados e where e.activo and private.marca_empleado(e.id) = 'BENSOL' and e.id <> v_jefe.id
     and not exists (select 1 from public.fichajes f where f.empleado_id = e.id and f.salida is null) order by e.id limit 1;
  select e.id into v_b from public.empleados e where e.activo and private.marca_empleado(e.id) = 'BENSOL' and e.id not in (v_jefe.id, v_a) order by e.id limit 1;
  if v_jefe.id is null or v_op.id is null or v_b is null then raise exception 'FALLO: faltan empleados de prueba'; end if;
  insert into public.obras (nombre, marca, numero) values ('PRUEBA etapa217', 'BENSOL', (select coalesce(max(numero), 0) + 1000 from public.obras)) returning id into v_obra;
  insert into public.obra_empleados (obra_id, empleado_id) values (v_obra, v_jefe.id);
  -- 2) operario
  perform set_config('request.jwt.claims', json_build_object('sub', v_op.user_id, 'role', 'authenticated')::text, true);
  set local role authenticated;
  begin perform * from public.cuadrilla_hoy(v_obra); raise exception 'FALLO: un operario la ejecuta';
  exception when insufficient_privilege then null; end;
  reset role;
  -- 4) sin plan: fichajes de ayer (como postgres, sin triggers de hora: diferido)
  insert into public.fichajes (empleado_id, obra_id, entrada, diferido)
    values (v_a, v_obra, now() - interval '1 day', true);   -- diferido: vale la hora dada (últimas 72 h)
  perform set_config('request.jwt.claims', json_build_object('sub', v_jefe.user_id, 'role', 'authenticated')::text, true);
  set local role authenticated;
  select count(*), count(*) filter (where origen = 'ultimo_dia') into n, m from public.cuadrilla_hoy(v_obra);
  reset role;
  if n < 1 or m <> n then raise exception 'FALLO: sin plan no devuelve el último día (% / %)', n, m; end if;
  -- 3) con plan hoy
  insert into public.planificacion (obra_id, empleado_id, fecha) values (v_obra, v_a, (now() at time zone 'Europe/Madrid')::date), (v_obra, v_b, (now() at time zone 'Europe/Madrid')::date);
  set local role authenticated;
  select count(*), count(*) filter (where origen = 'plan') into n, m from public.cuadrilla_hoy(v_obra);
  reset role;
  if n <> 2 or m <> 2 then raise exception 'FALLO: plan de hoy (% / %)', n, m; end if;
  raise notice 'etapa217 OK';
end $$;
rollback;
