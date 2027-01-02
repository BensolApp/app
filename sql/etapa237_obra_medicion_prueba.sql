-- Prueba de etapa237 en una transacción que nunca se confirma (acaba en ERROR a propósito). Datos ficticios.
-- Resultado esperado: «PRUEBA_OK_TODO» y una línea por comprobación. Con psql, tal cual; por la API de Supabase,
-- sustituir la línea \\ir por el contenido del archivo.
begin;
set local statement_timeout = '60s';
\ir etapa237_obra_medicion.sql

-- Datos ficticios. ---------------------------------------------------------
create function pg_temp.soy(p_uid uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated', 'aal', 'aal2')::text, true);
  perform set_config('role', 'authenticated', true);
end $$;
create function pg_temp.fin() returns void language plpgsql as $$
begin perform set_config('role', 'postgres', true); perform set_config('request.jwt.claims', '', true); end $$;
create temp table res (n serial, prueba text, bien boolean, detalle text) on commit drop;

do $$
declare
  a uuid; jo uuid := gen_random_uuid(); je uuid; ob uuid; pa uuid := gen_random_uuid(); pb uuid := gen_random_uuid(); pc uuid := gen_random_uuid();
  m1 uuid; m2 uuid; ob2 uuid; je2 uuid; jo2 uuid := gen_random_uuid(); k2 uuid := gen_random_uuid(); hoy date; r record; n bigint; j jsonb; v text; tot bigint; det text; t text; f text;
begin
  select user_id into a from public.empleados where rol = 'admin' and marca = 'BENSOL' and activo limit 1;
  insert into auth.users (id, email, aud, role) values (jo, 'jefe-obra@ejemplo.test', 'authenticated', 'authenticated');

  -- Alta por Administración, como hará el panel
  perform pg_temp.soy(a);
  insert into public.empleados (nombre, rol, marca, email) values ('Jefe de prueba', 'jefe_obra', 'TUCUMAN', 'jefe-obra@ejemplo.test') returning id into je;
  insert into public.med_obras (nombre, ubicacion, moneda, inicio) values ('Obra de prueba', 'Lugar', 'USD', (now() at time zone 'America/Argentina/Tucuman')::date - 10) returning id into ob;
  insert into public.med_obra_jefes (obra_id, empleado_id) values (ob, je);
  -- Otra obra del mismo espacio, con su presupuesto, su parte y otro jefe de obra sin asignar
  insert into public.med_obras (nombre, moneda, inicio) values ('Otra obra', 'EUR', current_date - 5) returning id into ob2;
  insert into public.empleados (nombre, rol, marca, email) values ('Jefe sin obra', 'jefe_obra', 'TUCUMAN', 'jefe-dos@ejemplo.test') returning id into je2;
  perform public.med_importar(ob2, '[{"codigo":"9","resumen":"Secreta","unidad":"u","medicion":1,"precio":7777}]', 'EUR', true);
  perform public.med_guardar_parte(jsonb_build_object('id', k2, 'obra_id', ob2, 'fecha', current_date - 2, 'personal', 1, 'incidencias', 'de la otra', 'motivo', 'x'));
  perform pg_temp.fin();
  insert into storage.objects (bucket_id, name) values ('medicion', ob2 || '/' || k2 || '/f9.jpg');
  insert into auth.users (id, email, aud, role) values (jo2, 'jefe-dos@ejemplo.test', 'authenticated', 'authenticated');
  update public.empleados set user_id = jo2 where id = je2;
  update public.empleados set user_id = jo where id = je;
  select v_med_hoy.hoy into hoy from public.v_med_hoy where obra_id = ob;
  insert into res (prueba, bien, detalle) select '0 acceso creado solo en TUCUMAN', array_agg(marca::text || '/' || rol) = array['TUCUMAN/jefe_obra'], string_agg(marca::text || '/' || rol, ',') from public.usuario_marcas where user_id = jo;
  insert into res (prueba, bien, detalle) select '0 hora de la obra = UTC-3', hoy = ((now() at time zone 'UTC') - interval '3 hours')::date, hoy::text;

  -- Importador: simular, aplicar, repetir
  j := '[{"capitulo_codigo":"01","capitulo":"Cap 1","codigo":"01.01","resumen":"Hormigón","unidad":"m3","medicion":10,"precio":100},
         {"capitulo_codigo":"01","capitulo":"Cap 1","codigo":"01.02","resumen":"Acero","unidad":"kg","medicion":500,"precio":2.5}]';
  perform pg_temp.soy(a);
  v := public.med_importar(ob, j, 'USD', false)::text;
  select count(*) into n from public.med_partidas where obra_id = ob;
  perform pg_temp.fin();
  insert into res (prueba, bien, detalle) values ('5 importador: simular no escribe', n = 0 and v::jsonb ->> 'nuevas' = '2' and (v::jsonb ->> 'total')::numeric = 2250, v);
  perform pg_temp.soy(a);
  perform public.med_importar(ob, j, 'USD', true);
  v := public.med_importar(ob, j, 'USD', true)::text;
  perform pg_temp.fin();
  insert into res (prueba, bien, detalle) values ('5 importador: repetir no duplica', v::jsonb ->> 'nuevas' = '0' and v::jsonb ->> 'cambian' = '0' and (select count(*) from public.med_partidas where obra_id = ob) = 2, v);
  select id into m1 from public.med_partidas where obra_id = ob and codigo = '01.01';
  select id into m2 from public.med_partidas where obra_id = ob and codigo = '01.02';

  -- 4) Parte: alta, acumulado, exceso, mismo día, otro día
  perform pg_temp.soy(jo);
  v := public.med_guardar_parte(jsonb_build_object('id', pa, 'obra_id', ob, 'fecha', hoy, 'personal', 6, 'incidencias', '', 'lineas', jsonb_build_array(jsonb_build_object('partida_id', m1, 'cantidad', 4))))::text;
  select ejecutado into n from public.v_med_avance where id = m1;
  perform pg_temp.fin();
  insert into res (prueba, bien, detalle) values ('4 alta del parte y acumulado', n = 4 and v::jsonb -> 'exceso' = '[]', v);
  perform pg_temp.soy(jo);
  v := public.med_guardar_parte(jsonb_build_object('id', pa, 'obra_id', ob, 'fecha', hoy, 'personal', 6, 'incidencias', 'x', 'version', v::jsonb ->> 'version', 'lineas', jsonb_build_array(jsonb_build_object('partida_id', m1, 'cantidad', 12))))::text;
  perform pg_temp.fin();
  insert into res (prueba, bien, detalle) values ('4 edición el mismo día y exceso: avisa y guarda', v::jsonb #>> '{exceso,0,codigo}' = '01.01' and (v::jsonb #>> '{exceso,0,ejecutado}')::numeric = 12, v);

  for r in select * from (values
    ('4 segundo parte del mismo día', format('select public.med_guardar_parte(%L)', jsonb_build_object('id', pb, 'obra_id', ob, 'fecha', hoy, 'personal', 1, 'incidencias', 'x')), jo),
    ('4 versión vieja', format('select public.med_guardar_parte(%L)', jsonb_build_object('id', pa, 'obra_id', ob, 'fecha', hoy, 'personal', 1, 'incidencias', 'x', 'version', '2020-01-01')), jo),
    ('4 alta de ayer por el jefe de obra', format('select public.med_guardar_parte(%L)', jsonb_build_object('id', pb, 'obra_id', ob, 'fecha', hoy - 1, 'personal', 1, 'incidencias', 'x')), jo),
    ('4 parte de mañana', format('select public.med_guardar_parte(%L)', jsonb_build_object('id', pb, 'obra_id', ob, 'fecha', hoy + 1, 'personal', 1, 'incidencias', 'x', 'motivo', 'm')), a),
    ('4 cantidad negativa', format('select public.med_guardar_parte(%L)', jsonb_build_object('id', pa, 'obra_id', ob, 'fecha', hoy, 'personal', 1, 'incidencias', 'x', 'version', v::jsonb ->> 'version', 'lineas', jsonb_build_array(jsonb_build_object('partida_id', m1, 'cantidad', -1)))), jo),
    ('4 cantidad NaN', format('select public.med_guardar_parte(%L)', jsonb_build_object('id', pa, 'obra_id', ob, 'fecha', hoy, 'personal', 1, 'incidencias', 'x', 'version', v::jsonb ->> 'version', 'lineas', jsonb_build_array(jsonb_build_object('partida_id', m1, 'cantidad', 'NaN')))), jo),
    ('4 Administración sin motivo', format('select public.med_guardar_parte(%L)', jsonb_build_object('id', pa, 'obra_id', ob, 'fecha', hoy, 'personal', 1, 'incidencias', 'x', 'version', v::jsonb ->> 'version')), a),
    ('4 escribir la tabla a mano', format('insert into public.med_partes (id, obra_id, fecha, autor_id, personal) values (%L, %L, %L, %L, 1)', pb, ob, hoy - 2, je), jo),
    ('4 cambiar líneas a mano', format('update public.med_parte_lineas set cantidad = 1 where parte_id = %L', pa), jo),
    ('1 importa el presupuesto de otra obra', format('select public.med_importar(%L, %L, ''USD'', true)', ob2, j), jo),
    ('1 hace el parte de otra obra', format('select public.med_guardar_parte(%L)', jsonb_build_object('id', pb, 'obra_id', ob2, 'fecha', hoy, 'personal', 1, 'incidencias', 'x')), jo),
    ('1 se asigna otra obra', format('insert into public.med_obra_jefes (obra_id, empleado_id) values (%L, %L)', ob2, je), jo),
    ('1 asigna su obra a otro', format('insert into public.med_obra_jefes (obra_id, empleado_id) values (%L, %L)', ob, je2), jo),
    ('1 da de alta a otro jefe de obra', 'insert into public.empleados (nombre, rol, marca) values (''x'', ''jefe_obra'', ''TUCUMAN'')', jo),
    ('1 cambia un PIN', format('select public.admin_cambiar_pin(%L, ''0000'')', je2), jo),
    ('1 cambia el calendario de la obra', format('with x as (update public.med_obras set dias_laborables = ''{}'' where id = %L returning 1) select 1 / count(*) from x', ob), jo),
    ('1 cambia un precio a mano', format('update public.med_partida_precios set precio = 1 where partida_id = %L', m1), jo),
    ('1 jefe sin obra importa', format('select public.med_importar(%L, %L, ''USD'', true)', ob, j), jo2),
    ('1 jefe sin obra hace el parte', format('select public.med_guardar_parte(%L)', jsonb_build_object('id', pb, 'obra_id', ob, 'fecha', hoy, 'personal', 1, 'incidencias', 'x')), jo2),
    ('1 encargado de BENSOL como jefe de obra', format('insert into public.med_obra_jefes (obra_id, empleado_id) values (%L, %L)', ob, (select id from public.empleados where rol = 'jefe' limit 1)), a),
    ('1 jefe de obra crea obra', 'insert into public.med_obras (nombre, inicio) values (''x'', current_date)', jo),
    ('1 jefe de obra se cambia el rol', format('with x as (update public.empleados set rol = ''admin'' where id = %L returning 1) select 1 / count(*) from x', je), jo),
    ('1 jefe de obra ficha', format('insert into public.fichajes (empleado_id, entrada) values (%L, now())', je), jo),
    ('1 jefe de obra sube documento', format('insert into public.documentos (empleado_id, tipo, ruta) values (%L, ''x'', ''x'')', je), jo),
    ('1 jefe de obra escribe nota', format('insert into public.notas_equipo (autor_id, texto) values (%L, ''x'')', je), jo),
    ('1 jefe de obra pide material', format('insert into public.material_pedidos (pedido_por, texto) values (%L, ''x'')', je), jo),
    ('1 jefe de obra sube a otro bucket', format('insert into storage.objects (bucket_id, name) values (''partes'', %L)', pa || '/x.jpg'), jo),
    ('1 rol jefe en TUCUMAN', 'insert into public.empleados (nombre, rol, marca) values (''x'', ''jefe'', ''TUCUMAN'')', a),
    ('1 jefe_obra en BENSOL', 'insert into public.empleados (nombre, rol, marca) values (''x'', ''jefe_obra'', ''BENSOL'')', a),
    ('1 dar BENSOL al jefe de obra', format('insert into public.usuario_marcas (user_id, marca, rol) values (%L, ''BENSOL'', ''jefe_obra'')', jo), a)
  ) x(nom, q, quien) loop
    det := null;
    begin
      perform pg_temp.soy(r.quien);
      execute r.q;
    exception when others then det := sqlstate || ' ' || sqlerrm;
    end;
    perform pg_temp.fin();
    insert into res (prueba, bien, detalle) values (r.nom || ' → rechazado', det is not null and left(det, 5) not in ('42703', '42P01', '42883', '23502'), coalesce(det, 'NO SE RECHAZÓ'));
  end loop;

  -- Un parte de ayer existe (lo crea Administración en nombre del jefe de obra) y él ya no lo toca
  perform pg_temp.soy(a);
  v := public.med_guardar_parte(jsonb_build_object('id', pc, 'obra_id', ob, 'fecha', hoy - 1, 'autor_id', je, 'personal', 3, 'incidencias', '', 'motivo', 'No tuvo cobertura', 'lineas', jsonb_build_array(jsonb_build_object('partida_id', m2, 'cantidad', 50))))::text;
  perform pg_temp.fin(); det := null;
  begin
    perform pg_temp.soy(jo);
    perform public.med_guardar_parte(jsonb_build_object('id', pc, 'obra_id', ob, 'fecha', hoy - 1, 'personal', 9, 'incidencias', 'x', 'version', v::jsonb ->> 'version'));
  exception when others then det := sqlerrm; end;
  perform pg_temp.fin();
  insert into res (prueba, bien, detalle) values ('4 edición fuera de día por su autor → rechazada', det like 'El parte solo se hace%', coalesce(det, 'NO'));
  perform pg_temp.soy(a);
  perform public.med_guardar_parte(jsonb_build_object('id', pc, 'obra_id', ob, 'fecha', hoy - 1, 'personal', 4, 'incidencias', 'x', 'motivo', 'Corrige personal', 'version', v::jsonb ->> 'version'));
  select count(*) into n from public.med_parte_ediciones where parte_id = pc;
  select count(*) into tot from public.v_med_dias_sin_parte where obra_id = ob and fecha = hoy - 1;
  perform pg_temp.fin();
  insert into res (prueba, bien, detalle) select '4 Administración corrige con rastro', n = 2 and e.motivo = 'Corrige personal' and e.antes ->> 'personal' = '3' and e.despues ->> 'personal' = '4', e.antes::text || ' → ' || e.despues::text from public.med_parte_ediciones e where e.parte_id = pc order by id desc limit 1;
  select count(*) into n from public.v_med_dias_sin_parte where obra_id = ob;
  insert into res (prueba, bien, detalle) select '4 días laborables sin parte', n = count(*) and tot = 0, n || ' de ' || count(*) from generate_series(hoy - 10, hoy - 2, interval '1 day') d where extract(isodow from d) < 6;

  -- Fotos: su ruta sí; otra no; parte de ayer no
  perform pg_temp.soy(jo);
  insert into storage.objects (bucket_id, name) values ('medicion', ob || '/' || pa || '/f1.jpg');
  insert into public.med_parte_fotos (parte_id, ruta) values (pa, ob || '/' || pa || '/f1.jpg');
  perform pg_temp.fin();
  foreach t in array array[ob || '/' || pc || '/f2.jpg', 'suelta.jpg'] loop
    det := null;
    begin perform pg_temp.soy(jo); insert into storage.objects (bucket_id, name) values ('medicion', t); exception when others then det := sqlerrm; end;
    perform pg_temp.fin();
    insert into res (prueba, bien, detalle) values ('4 foto fuera de su parte de hoy → rechazada', det is not null, coalesce(det, 'NO'));
  end loop;

  -- 1) Lo que lee el jefe de obra en TODAS las tablas y vistas
  det := ''; tot := 0;
  for r in select c.relname from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'v') order by 1 loop
    perform pg_temp.soy(jo);   -- v_inicio_bandeja trae siempre una fila por categoría: cuenta la suma de pendientes
    begin execute format(case when r.relname = 'v_inicio_bandeja' then 'select coalesce(sum(n), 0) from public.%I' else 'select count(*) from public.%I' end, r.relname) into n; exception when insufficient_privilege then n := 0; end;
    perform pg_temp.fin();
    if n > 0 then det := det || r.relname || '=' || n || ' '; end if;
  end loop;
  insert into res (prueba, bien, detalle) values ('1 jefe de obra: solo lee lo suyo en las tablas y vistas', det = 'empleados=1 med_importaciones=2 med_obra_jefes=1 med_obras=1 med_parte_ediciones=' || (select count(*) from public.med_parte_ediciones e where e.parte_id in (pa, pc)) || ' med_parte_fotos=1 med_parte_lineas=1 med_partes=2 med_partida_precios=2 med_partidas=2 usuario_marcas=1 v_med_avance=2 v_med_dias_sin_parte=' || (select count(*) from public.v_med_dias_sin_parte where obra_id = ob) || ' v_med_hoy=1 ', det);
  perform pg_temp.soy(jo);
  select count(*), count(*) filter (where bucket_id <> 'medicion') into n, tot from storage.objects;
  select string_agg(nombre, ',') into v from public.empleados;
  perform pg_temp.fin();
  insert into res (prueba, bien, detalle) values ('1 jefe de obra: archivos', n = 1 and tot = 0, n || ' propios, ' || tot || ' ajenos; empleados que ve: ' || v);

  -- Funciones que puede llamar y devuelven datos
  perform pg_temp.soy(jo); det := '';
  for r in select * from (values ('teso_coste_obras', 'select count(*) from public.teso_coste_obras()'), ('obra_venta', 'select count(*) from public.obra_venta(''BENSOL'')'),
     ('mis_anticipos', 'select count(*) from public.mis_anticipos()'), ('partidas_arbol', 'select count(*) from public.partidas_arbol(null)'), ('buscar_partidas', 'select count(*) from public.buscar_partidas(''a'', null, null, null, 5, true)'),
     ('coste_hora_externo', 'select count(*) from (select public.coste_hora_externo(''oficial'', current_date) x) q where x is not null')) x(nom, q) loop
    begin execute r.q into n; exception when others then n := 0; end;
    if n > 0 then det := det || r.nom || '=' || n || ' '; end if;
  end loop;
  perform pg_temp.fin();
  insert into res (prueba, bien, detalle) values ('1 jefe de obra: funciones con datos de BENSOL', det = '', coalesce(nullif(det, ''), 'ninguna'));

  -- Todas las funciones con permisos propios (security definer) llamadas a mano con datos reales de BENSOL
  det := ''; tot := 0;
  for r in select * from (
      select 'margen_obra_partidas' nom, format('select count(*) from public.margen_obra_partidas(%L)', id) q from (select id from public.obras order by numero desc limit 6) o
      union all select 'cuadrilla_hoy', format('select count(*) from public.cuadrilla_hoy(%L)', id) from (select id from public.obras order by numero desc limit 6) o
      union all select 've_obra', format('select count(*) from public.ve_obra(%L) x where x', id) from public.obras o
      union all select 'pertenece_a_obra', format('select count(*) from public.pertenece_a_obra(%L) x where x', id) from public.obras o
      union all select 'coste_hora_de', format('select count(*) from public.coste_hora_de(%L, current_date) x where x is not null', id) from public.empleados where marca::text = 'BENSOL'
      union all select 'obra_por_defecto', format('select count(*) from public.obra_por_defecto(%L, current_date) x where x is not null', id) from public.empleados where marca::text = 'BENSOL'
      union all select 'proponer_imputaciones', format('select count(*) from public.proponer_imputaciones(%L, current_date) x where x is not null', id) from public.empleados where marca::text = 'BENSOL'
      union all select 'coste_hora_externo', format('select count(*) from public.coste_hora_externo(%L, current_date) x where x is not null', c) from unnest(array['operario', 'jefe', 'oficial', 'peon', 'externo']) c
      union all select 've_parte', format('select count(*) from public.ve_parte(%L) x where x', id) from (select id from public.partes limit 20) o
      union all select 'parte_editable', format('select count(*) from public.parte_editable(%L) x where x', id) from (select id from public.partes limit 20) o
      union all select 'parte_corregible', format('select count(*) from public.parte_corregible(%L) x where x', id) from (select id from public.partes limit 20) o
      union all select 'cliente_asignado', format('select count(*) from public.cliente_asignado(%L) x where x', id) from (select id from public.clientes_cache limit 20) o
      union all select 'generar_fases_obra', format('select 1 from public.generar_fases_obra(%L)', id) from (select id from public.obras limit 2) o
      union all select 'fijar_precios_obra', format('select 1 from public.fijar_precios_obra(%L, ''{}'')', id) from (select id from public.obras limit 2) o
      union all select 'obra_presupuesto_congelar', format('select 1 from public.obra_presupuesto_congelar(%L, ''x'')', id) from (select id from public.obras limit 2) o
      union all select 'partida_coste_objetivo', format('select 1 from public.partida_coste_objetivo(%L, 1)', id) from (select id from public.obra_partidas limit 2) o
      union all select 'partida_aprobar', format('select 1 from public.partida_aprobar(%L, ''x'')', id) from (select id from public.obra_partidas limit 2) o
      union all select 'validar_fichaje', format('select 1 from public.validar_fichaje(%L, true, ''x'')', id) from (select id from public.fichajes limit 2) o
      union all select 'anular_fichaje', format('select 1 from public.anular_fichaje(%L, ''xxxxx'')', id) from (select id from public.fichajes limit 2) o
      union all select 'revisar_horas_fichaje', format('select 1 from public.revisar_horas_fichaje(%L, 60, ''xxxxx'')', id) from (select id from public.fichajes limit 2) o
      union all select 'admin_cambiar_pin', format('select 1 from public.admin_cambiar_pin(%L, ''0000'')', id) from public.empleados where marca::text = 'BENSOL'
      union all select 'aceptar_horas_encargado', format('select 1 from public.aceptar_horas_encargado(%L, current_date, 1, ''x'')', id) from public.empleados where marca::text = 'BENSOL'
      union all select 'presupuesto_fachada_totales', format('select count(*) from public.presupuesto_fachada_totales(%L) x where (x ->> ''lineas'')::int > 0', id) from (select id from public.presupuestos limit 5) o
      union all select 'presupuesto_fachada_emitir', format('select 1 from public.presupuesto_fachada_emitir(%L)', id) from (select id from public.presupuestos limit 5) o
      union all select 'crm_crear_presupuesto', format('select 1 from public.crm_crear_presupuesto(%L)', id) from (select id from public.crm_oportunidades limit 5) o
      union all select 'admin_exigir_mfa', 'select 1 from public.admin_exigir_mfa(true)') x loop
    tot := tot + 1; n := 0;
    begin perform pg_temp.soy(jo); execute r.q into n; exception when undefined_function or undefined_column or ambiguous_function then n := 99; when others then n := 0; end;
    perform pg_temp.fin();
    if coalesce(n, 0) > 0 and position(r.nom in det) = 0 then det := det || r.nom || '=' || n || ' '; end if;
  end loop;
  insert into res (prueba, bien, detalle) values ('1 jefe de obra: funciones llamadas a mano con datos reales', det = '' and tot > 60, tot || ' llamadas · ' || coalesce(nullif(det, ''), 'ninguna devuelve ni cambia nada'));
  perform set_config('role', 'anon', true);
  select count(*) into n from public.entrada_por_nombre(' jefe DE prueba '); select count(*) into tot from (select * from public.entrada_por_nombre('jefe') union all select * from public.entrada_por_nombre('%') union all select * from public.entrada_por_nombre((select 'Jefe de prueb'))) q;
  perform pg_temp.fin();
  insert into res (prueba, bien, detalle) values ('0 entrada por nombre: solo si es exacto', n = 1 and tot = 0, n || ' / ' || tot);

  -- Precios: lee los de su obra y no los de otra; valorado igual que Administración; carga su presupuesto
  perform pg_temp.soy(jo);
  select string_agg(precio::text, ',' order by precio) into v from public.med_partida_precios;
  select count(*) into n from public.med_partidas where obra_id = ob2 or resumen = 'Secreta';
  select sum(x.ejecutado * p.precio) into tot from public.v_med_avance x join public.med_partida_precios p on p.partida_id = x.id;
  perform pg_temp.fin();
  insert into res (prueba, bien, detalle) select '1 lee los precios de su obra y no los de otra', v = '2.5,100' and n = 0 and tot = sum(l.cantidad * p.precio), v || ' · valorado ' || tot
    from public.med_parte_lineas l join public.med_partida_precios p using (partida_id) join public.med_partes x on x.id = l.parte_id where x.obra_id = ob;
  perform pg_temp.soy(jo);
  v := public.med_importar(ob, '[{"capitulo_codigo":"01","capitulo":"Cap 1","codigo":"01.01","resumen":"Hormigón","unidad":"m3","medicion":10,"precio":110}]', 'USD', true)::text;
  perform pg_temp.fin();
  insert into res (prueba, bien, detalle) select '1 carga el presupuesto de su obra, con rastro', v::jsonb ->> 'cambian' = '1' and i.autor = 'Jefe de prueba' and i.por = jo and jsonb_array_length(i.filas) = 1, v from public.med_importaciones i where obra_id = ob order by id desc limit 1;
  det := ''; perform pg_temp.soy(jo2);
  for t in select c.relname from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'v') and c.relname ~ '^(v_)?med_' loop
    execute format('select count(*) from public.%I', t) into n; if n > 0 then det := det || t || '=' || n || ' '; end if;
  end loop;
  select count(*) into n from storage.objects; perform pg_temp.fin();
  insert into res (prueba, bien, detalle) values ('1 jefe de obra sin obra asignada: nada', det = '' and n = 0, coalesce(nullif(det, ''), '0 filas') || ' · ' || n || ' archivos');

  -- 2) Presupuestos, encargados, operarios y sin sesión: nada del espacio
  for r in select e.rol, e.user_id from public.empleados e where e.user_id is not null and e.activo and e.marca = 'BENSOL' and e.rol <> 'admin' loop
    tot := 0;
    perform pg_temp.soy(r.user_id);
    for v in select c.relname from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'v') and c.relname ~ '^(v_)?med_' loop
      execute format('select count(*) from public.%I', v) into n; tot := tot + n;
    end loop;
    select count(*) into n from storage.objects where bucket_id = 'medicion'; tot := tot + n;
    select count(*) into n from public.empleados where marca::text = 'TUCUMAN'; tot := tot + n;
    det := null;
    begin perform public.med_guardar_parte(jsonb_build_object('id', gen_random_uuid(), 'obra_id', ob, 'fecha', hoy, 'personal', 1, 'incidencias', 'x')); exception when others then det := sqlerrm; end;
    perform pg_temp.fin();
    insert into res (prueba, bien, detalle) values ('2 ' || r.rol || ': 0 filas, 0 archivos, no escribe', tot = 0 and det like 'Sin permiso%', tot || ' · ' || coalesce(det, 'ESCRIBIÓ'));
  end loop;
  perform set_config('role', 'anon', true); tot := 0;
  for v in select unnest(array['med_obras', 'med_partidas', 'med_partes', 'med_partida_precios', 'v_med_avance']) loop
    begin execute format('select count(*) from public.%I', v) into n; tot := tot + 1; exception when insufficient_privilege then null; end;
  end loop;
  select count(*) into n from public.lista_login('TUCUMAN');
  perform pg_temp.fin();
  insert into res (prueba, bien, detalle) values ('2 sin sesión: sin acceso ni nombre en la lista', tot = 0 and n = 0, tot || ' tablas · ' || n || ' nombres');
  perform set_config('role', 'anon', true); select count(*) into n from public.lista_login(); perform pg_temp.fin();
  insert into res (prueba, bien, detalle) values ('2 la lista de BENSOL sigue igual', n = (select count(*) from public.empleados where activo is not false and rol <> 'admin' and marca::text = 'BENSOL'), n::text);

  -- Administración sí ve precios; el jefe de obra no (0 filas arriba)
  perform pg_temp.soy(a);
  select count(*) into n from public.med_partida_precios; perform pg_temp.fin();
  insert into res (prueba, bien, detalle) values ('1 Administración ve los precios de todas las obras', n = 3, n::text);
end $$;

do $$
declare v text;
begin
  select string_agg(case when bien then 'OK ' else 'FALLO ' end || prueba || ' [' || coalesce(detalle, '') || ']', E'\n' order by n) into v from res;
  raise exception '%', case when (select bool_and(bien is true) from res) then 'PRUEBA_OK_TODO' else 'PRUEBA_FALLO' end || E'\n' || v;
end $$;
