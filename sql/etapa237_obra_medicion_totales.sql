-- etapa237: lo que lee cada rol de BENSOL (filas y md5 de todas las tablas y vistas: v_obra_margen, previsión, libros,
-- 303…) es idéntico antes y después, con datos ficticios en el espacio nuevo. Nunca se confirma.
-- Cambiar 'jefe' por admin, presupuestos u operario y lanzar de uno en uno (bloquea tablas unos 10 s). Esperado: «distintas: ninguna».
begin;
set local statement_timeout='60s';
-- Huella de todo lo que lee una persona (filas y md5 de cada tabla y vista). Sin lo del espacio nuevo.
create function pg_temp.huella(p_uid uuid) returns jsonb language plpgsql as $$
declare r record; n bigint; h text; j jsonb := '{}';
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated', 'aal', 'aal2')::text, true);
  for r in select c.relname from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'v')
            and c.relname !~ '^(v_)?med_'
            and c.relname not in ('partida_descompuestos', 'partida_conceptos')   -- base de precios: 15.000 filas que no dependen de la marca
            order by 1 loop
    perform set_config('role', 'authenticated', true);
    begin
      if r.relname in ('empleados', 'usuario_marcas', 'auditoria') then
        execute format('select count(*), md5(string_agg(md5(t::text), '''' order by md5(t::text))) from public.%I t where marca::text <> ''TUCUMAN''', r.relname) into n, h;
      else
        execute format('select count(*), md5(string_agg(md5(t::text), '''' order by md5(t::text))) from public.%I t', r.relname) into n, h;
      end if;
    exception when insufficient_privilege then n := -1; h := null;
    end;
    perform set_config('role', 'postgres', true);
    j := j || jsonb_build_object(r.relname, jsonb_build_array(n, h));
  end loop;
  perform set_config('request.jwt.claims', '', true);
  return j;
end $$;

create temp table h (antes jsonb, despues jsonb, u uuid) on commit drop;
insert into h (u) select user_id from public.empleados where rol = 'jefe' and marca = 'BENSOL' and activo and user_id is not null order by nombre limit 1;
update h set antes = pg_temp.huella(u);
\ir etapa237_obra_medicion.sql


do $$
declare jo uuid := gen_random_uuid(); ob uuid; je uuid; pa uuid;
begin
  insert into auth.users (id, email, aud, role) values (jo, 'jefe-obra@ejemplo.test', 'authenticated', 'authenticated');
  insert into public.empleados (nombre, rol, marca, email, user_id) values ('Jefe de prueba', 'jefe_obra', 'TUCUMAN', 'jefe-obra@ejemplo.test', jo) returning id into je;
  insert into public.med_obras (nombre, inicio) values ('Obra de prueba', current_date - 10) returning id into ob;
  insert into public.med_obra_jefes (obra_id, empleado_id) values (ob, je);
  insert into public.med_partidas (obra_id, codigo, resumen, medicion) values (ob, '1', 'x', 10) returning id into pa;
  insert into public.med_partida_precios values (pa, 1000000);
  insert into public.med_partes (id, obra_id, fecha, autor_id, personal) values (gen_random_uuid(), ob, current_date, je, 5);
  insert into public.med_parte_lineas select id, pa, 5 from public.med_partes;
end $$;

update h set despues = pg_temp.huella(u);
do $$
declare v text; n int; f int;
begin
  select count(*), count(*) filter (where (b.value ->> 0)::int > 0) into n, f from h, jsonb_each(antes) b;
  select string_agg(b.key || ' ' || b.value::text || ' → ' || (despues -> b.key)::text, E'\n') into v from h, jsonb_each(antes) b where b.value is distinct from despues -> b.key;
  raise exception '% · % tablas y vistas comparadas (% con datos) · distintas: %', 'jefe', n, f, coalesce(v, 'ninguna');
end $$;
