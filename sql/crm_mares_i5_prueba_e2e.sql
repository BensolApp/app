-- crm_mares_i5_prueba_e2e
-- Prueba de punta a punta del CRM de Marès (MAR-SIS-MEM-001 I5) en producción, en una transacción que nunca se
-- confirma (no aplica nada). Recorre: alta web (utm/gclid) → oportunidad «nuevo»; entradas crm_entrada (Famulor de otra
-- persona y correo del mismo email que la web = dedupe); todas las etapas hasta ganado (visita_at y presupuesto_limite)
-- y otra a perdido con motivo; crm_crear_presupuesto como el admin MARES (marca MARES, precios provisionales); gasto
-- 300 € → v_crm_kpi (coste por visita y por obra); exclusión → baja_at; un usuario solo BENSOL ve 0 en todo; y las
-- consultas de la app BENSOL (visitas-db.js: clientes y presupuestos con .neq('marca','MARES')) no devuelven Marès.
-- Datos ficticios (69919900x, @example.com). Resultado esperado: ERROR «PRUEBA_OK_TODO». Cualquier otro = fallo.
begin;
do $$
declare
  v_admin uuid; v_bensol uuid; v_wc uuid; v_op1 uuid; v_op2 uuid; v_pre uuid; v_cli uuid;
  r jsonb; v_n int; v_n0 int; k record; k0 record; o record;
begin
  select um.user_id into v_admin from public.usuario_marcas um where um.marca = 'MARES' and um.rol = 'admin' limit 1;
  select um.user_id into v_bensol from public.usuario_marcas um where um.marca = 'BENSOL'
     and not exists (select 1 from public.usuario_marcas m where m.user_id = um.user_id and m.marca = 'MARES') limit 1;
  if v_admin is null or v_bensol is null then raise exception 'FALLO 0: faltan usuarios de prueba'; end if;

  select count(*) into v_n0 from public.crm_oportunidades where marca = 'MARES';
  select * into k0 from public.v_crm_kpi where marca = 'MARES';   -- vale para producción con datos reales: se comparan diferencias

  -- 1) Alta web (como la Edge web-contacto: service_role)
  set local role service_role;
  insert into public.web_contactos (marca, nombre, telefono, email, direccion, municipio, servicio, detalle,
    utm_source, utm_medium, utm_campaign, gclid, consentimiento, consentimiento_en)
  values ('MARES', 'Comunidad Prueba I5', '+34 699 199 001', 'PruebaI5@Example.com', 'C/ Prueba I5, 1', 'Palma',
    'fachada', 'Desprendimientos', 'google', 'cpc', 'fachadas-palma', 'GCLID-I5', true, now())
  returning id into v_wc;
  reset role;
  select * into o from public.crm_oportunidades where web_contacto_id = v_wc;
  if o.id is null or o.marca is distinct from 'MARES' or o.etapa is distinct from 'nuevo' or o.origen is distinct from 'web'
     or o.utm_source is distinct from 'google' or o.utm_campaign is distinct from 'fachadas-palma'
     or o.gclid is distinct from 'GCLID-I5' or coalesce(o.codigo, '') not like 'MAR-OP-%' then
    raise exception 'FALLO 1: %', row_to_json(o); end if;
  v_op1 := o.id;
  raise notice 'OK 1 · web → % nuevo con utm/gclid', o.codigo;

  -- 2) Entradas externas: Famulor (otra persona) y correo del mismo email que la web
  set local role service_role;
  r := public.crm_entrada('{"fuente":"famulor","externo_id":"I5-1","nombre":"Otra I5","telefono":"699 199 002","direccion":"C/ Otra I5, 2","municipio":"Inca","texto":"Llamada IA de prueba"}');
  if r ->> 'estado' is distinct from 'nueva' then raise exception 'FALLO 2a: %', r; end if;
  v_op2 := (r ->> 'oportunidad_id')::uuid;
  r := public.crm_entrada('{"fuente":"email","externo_id":"<i5@example.com>","email":"pruebai5@example.com","texto":"Correo del mismo cliente"}');
  if r ->> 'estado' is distinct from 'actividad' or (r ->> 'oportunidad_id')::uuid is distinct from v_op1 then raise exception 'FALLO 2b: %', r; end if;
  reset role;
  if (select count(*) from public.crm_oportunidades where marca = 'MARES') <> v_n0 + 2 then raise exception 'FALLO 2c: duplicó'; end if;
  raise notice 'OK 2 · Famulor nueva (llamada_ia) y correo deduplicado en la web';

  -- 3) Etapas como el admin MARES (RLS real)
  perform set_config('request.jwt.claims', json_build_object('sub', v_admin, 'role', 'authenticated')::text, true);
  set local role authenticated;
  update public.crm_oportunidades set etapa = 'contactado' where id = v_op1;
  update public.crm_oportunidades set etapa = 'visita_agendada', visita_at = '2027-01-05 10:00+01' where id = v_op1;
  update public.crm_oportunidades set etapa = 'visitado' where id = v_op1;
  r := public.crm_crear_presupuesto(v_op1);
  v_pre := (r ->> 'presupuesto_id')::uuid;
  update public.crm_oportunidades set etapa = 'presupuesto_enviado', importe_presupuesto = 18500 where id = v_op1;
  update public.crm_oportunidades set etapa = 'ganado' where id = v_op1;
  update public.crm_oportunidades set etapa = 'perdido', motivo_perdida = 'precio' where id = v_op2;
  select * into o from public.crm_oportunidades where id = v_op1;
  if o.etapa is distinct from 'ganado' or o.contactado_at is null or o.visita_agendada_at is null or o.visitado_at is null
     or o.presupuesto_enviado_at is null or o.ganado_at is null then raise exception 'FALLO 3: %', row_to_json(o); end if;
  if o.presupuesto_limite is distinct from date '2027-01-12' then raise exception 'FALLO 3b: límite %', o.presupuesto_limite; end if;
  if (select count(*) from public.crm_actividades where oportunidad_id = v_op1 and tipo = 'cambio_etapa') <> 5 then raise exception 'FALLO 3c'; end if;
  if not exists (select 1 from public.crm_oportunidades where id = v_op2 and etapa = 'perdido' and perdido_at is not null and motivo_perdida = 'precio')
     or not exists (select 1 from public.crm_actividades where oportunidad_id = v_op2 and texto = 'nuevo → perdido (precio)') then raise exception 'FALLO 3d'; end if;
  raise notice 'OK 3 · 5 etapas hasta ganado (límite presupuesto %), otra perdida por precio', o.presupuesto_limite;

  -- 4) Presupuesto Marès
  if (r ->> 'nuevo')::boolean is not true or not exists (select 1 from public.presupuestos where id = v_pre and marca = 'MARES'
     and cliente_id is null and (ajustes ->> 'precios_provisionales')::boolean) or o.presupuesto_id is distinct from v_pre then
    raise exception 'FALLO 4: %', r; end if;
  raise notice 'OK 4 · presupuesto MARES con precios provisionales';

  -- 5) Gasto 300 € y KPI
  insert into public.crm_gastos (marca, fecha, canal, campana, importe) values ('MARES', current_date, 'google_ads', 'fachadas-palma', 300);
  select * into k from public.v_crm_kpi where marca = 'MARES';
  if k.entradas - coalesce(k0.entradas, 0) is distinct from 2::bigint or k.visitas - coalesce(k0.visitas, 0) is distinct from 1::bigint
     or k.ganadas - coalesce(k0.ganadas, 0) is distinct from 1::bigint or k.gasto_acumulado - coalesce(k0.gasto_acumulado, 0) is distinct from 300::numeric
     or k.coste_por_visita is distinct from round(k.gasto_acumulado / k.visitas, 2)
     or k.coste_por_obra_ganada is distinct from round(k.gasto_acumulado / k.ganadas, 2)
     or k.pct_presupuesto is distinct from round(k.gasto_acumulado * 100 / 1500, 1) then raise exception 'FALLO 5: %', row_to_json(k); end if;
  raise notice 'OK 5 · KPI: % €/visita, % €/obra, % %% de 1.500 €', k.coste_por_visita, k.coste_por_obra_ganada, k.pct_presupuesto;

  -- 6) Exclusión → baja del contacto
  insert into public.crm_exclusiones (marca, email_norm, motivo, canal) values ('MARES', 'PruebaI5@example.com', 'baja', 'prueba');
  reset role;
  if exists (select 1 from public.crm_contactos where email_norm = 'pruebai5@example.com' and baja_at is null) then raise exception 'FALLO 6'; end if;
  raise notice 'OK 6 · exclusión → baja_at';

  -- 7) Cliente Marès en clientes_cache (para probar que la app BENSOL no lo lista)
  insert into public.clientes_cache (marca, nombre) values ('MARES', 'Comunidad Prueba I5') returning id into v_cli;

  -- 8) Usuario solo BENSOL: 0 en todo lo de Marès
  perform set_config('request.jwt.claims', json_build_object('sub', v_bensol, 'role', 'authenticated')::text, true);
  set local role authenticated;
  select (select count(*) from public.crm_oportunidades) + (select count(*) from public.crm_contactos)
       + (select count(*) from public.crm_empresas) + (select count(*) from public.crm_actividades)
       + (select count(*) from public.crm_gastos) + (select count(*) from public.crm_exclusiones)
       + (select count(*) from public.v_crm_kpi where marca = 'MARES')
       + (select count(*) from public.web_contactos where marca = 'MARES')
       + (select count(*) from public.presupuestos where marca = 'MARES')
       + (select count(*) from public.clientes_cache where marca = 'MARES') into v_n;
  if v_n <> 0 then raise exception 'FALLO 8: usuario BENSOL ve % filas de Marès', v_n; end if;
  begin perform public.crm_crear_presupuesto(v_op2); raise exception 'FALLO 8b'; exception when insufficient_privilege or no_data_found then null; end;
  reset role;
  raise notice 'OK 8 · usuario solo BENSOL ve 0';

  -- 9) Consultas de la app BENSOL como el admin (tiene las dos marcas)
  perform set_config('request.jwt.claims', json_build_object('sub', v_admin, 'role', 'authenticated')::text, true);
  set local role authenticated;
  if not exists (select 1 from public.clientes_cache where id = v_cli) then raise exception 'FALLO 9a: el admin no ve el cliente Marès (prueba inválida)'; end if;
  -- listarClientes / buscarClientes / listarClientesAgenda
  if exists (select 1 from public.clientes_cache where marca <> 'MARES' and id = v_cli)
     or exists (select 1 from public.clientes_cache where marca <> 'MARES' and nombre ilike '%Prueba I5%') then raise exception 'FALLO 9b'; end if;
  -- listarPresupuestos
  if exists (select 1 from public.presupuestos where marca <> 'MARES' and id = v_pre) then raise exception 'FALLO 9c'; end if;
  reset role;
  raise notice 'OK 9 · consultas de la app BENSOL sin Marès';

  raise exception 'PRUEBA_OK_TODO';
end $$;
rollback;
