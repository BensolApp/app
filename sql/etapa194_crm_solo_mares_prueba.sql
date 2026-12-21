-- etapa194_crm_solo_mares_prueba
-- Prueba de etapa194 en una transacción que nunca se confirma: aplica la subida (copia literal), comprueba que
-- Administración (admin en BENSOL y MARES) no puede crear filas BENSOL en ninguna tabla crm_* y sí MARES, que
-- tampoco puede pasar una fila MARES a BENSOL; aplica la bajada y comprueba que no queda ningún check.
-- Resultado esperado: ERROR «PRUEBA_OK_TODO» (todo deshecho). Cualquier otro error = fallo.
begin;

-- 1) Subida (copia de etapa194_crm_solo_mares.sql)
-- etapa194_crm_solo_mares
-- CRM de Marès (MAR-SIS-MEM-001, I3): el CRM es solo de Marès por ahora. Check marca = 'MARES' en las 6 tablas crm_*
-- para que un administrador de las dos marcas (d11_marca le deja escribir BENSOL y MARES) no pueda crear filas BENSOL.
-- Se suma al check D11 de marcas (no lo sustituye). Si algún día el CRM sirve a otra marca, se quita este check.
-- Vuelta atrás: etapa194_crm_solo_mares_down.sql. Prueba (BEGIN…ROLLBACK): etapa194_crm_solo_mares_prueba.sql.
alter table public.crm_empresas    add constraint crm_empresas_solo_mares    check (marca = 'MARES');
alter table public.crm_contactos   add constraint crm_contactos_solo_mares   check (marca = 'MARES');
alter table public.crm_oportunidades add constraint crm_oportunidades_solo_mares check (marca = 'MARES');
alter table public.crm_actividades add constraint crm_actividades_solo_mares check (marca = 'MARES');
alter table public.crm_gastos      add constraint crm_gastos_solo_mares      check (marca = 'MARES');
alter table public.crm_exclusiones add constraint crm_exclusiones_solo_mares check (marca = 'MARES');

-- 2) Pruebas como Administración (admin en las dos marcas)
do $$
declare v_admin uuid; v_ok boolean; v_n int; v_emp uuid; v_op uuid; t text;
begin
  select um.user_id into v_admin from public.usuario_marcas um
    join public.usuario_marcas b on b.user_id = um.user_id and b.marca = 'BENSOL' and b.rol = 'admin'
    join public.empleados e on e.user_id = um.user_id and e.rol = 'admin' and e.activo is not false
   where um.marca = 'MARES' and um.rol = 'admin' limit 1;
  if v_admin is null then raise exception 'FALLO 0: no hay administrador en las dos marcas'; end if;
  perform set_config('request.jwt.claims', json_build_object('sub', v_admin, 'role', 'authenticated')::text, true);
  set local role authenticated;

  -- 2.1 Altas MARES: sí
  insert into public.crm_empresas (marca, nombre) values ('MARES', 'PRUEBA194') returning id into v_emp;
  insert into public.crm_oportunidades (marca, origen, direccion, empresa_id) values ('MARES', 'otro', 'PRUEBA194', v_emp) returning id into v_op;
  insert into public.crm_contactos (marca, nombre) values ('MARES', 'PRUEBA194');
  insert into public.crm_actividades (marca, oportunidad_id, tipo, texto) values ('MARES', v_op, 'nota', 'PRUEBA194');
  insert into public.crm_gastos (marca, canal, importe) values ('MARES', 'google', 1);
  insert into public.crm_exclusiones (marca, email_norm, motivo, canal) values ('MARES', 'prueba194@example.com', 'baja', 'erp');
  raise notice 'OK 1 · altas MARES admitidas';

  -- 2.2 Altas BENSOL: no, en ninguna tabla
  v_n := 0;
  begin insert into public.crm_empresas (marca, nombre) values ('BENSOL', 'X'); exception when check_violation then if sqlerrm like '%solo_mares%' then v_n := v_n + 1; end if; end;
  begin insert into public.crm_contactos (marca, nombre) values ('BENSOL', 'X'); exception when check_violation then if sqlerrm like '%solo_mares%' then v_n := v_n + 1; end if; end;
  begin insert into public.crm_oportunidades (marca, origen, direccion) values ('BENSOL', 'otro', 'X'); exception when check_violation then if sqlerrm like '%solo_mares%' then v_n := v_n + 1; end if; end;
  -- actividades: con padre MARES, D11 (zz_d11_coherencia) ya la rechaza; sin ese disparador (solo en la prueba) se ve el check nuevo
  begin insert into public.crm_actividades (marca, empresa_id, tipo, texto) values ('BENSOL', v_emp, 'nota', 'X'); exception when check_violation then null; end;
  reset role; alter table public.crm_actividades disable trigger zz_d11_coherencia;
  begin insert into public.crm_actividades (marca, empresa_id, tipo, texto) values ('BENSOL', v_emp, 'nota', 'X'); exception when check_violation then if sqlerrm like '%solo_mares%' then v_n := v_n + 1; end if; end;
  alter table public.crm_actividades enable trigger zz_d11_coherencia; set local role authenticated;
  begin insert into public.crm_gastos (marca, canal, importe) values ('BENSOL', 'google', 1); exception when check_violation then if sqlerrm like '%solo_mares%' then v_n := v_n + 1; end if; end;
  begin insert into public.crm_exclusiones (marca, email_norm, motivo, canal) values ('BENSOL', 'x@example.com', 'baja', 'erp'); exception when check_violation then if sqlerrm like '%solo_mares%' then v_n := v_n + 1; end if; end;
  if v_n <> 6 then raise exception 'FALLO 2: solo % de 6 altas BENSOL rechazadas', v_n; end if;
  raise notice 'OK 2 · 6 altas BENSOL rechazadas';

  -- 2.3 Pasar una fila MARES a BENSOL: no
  v_ok := false;
  begin update public.crm_gastos set marca = 'BENSOL' where canal = 'google' and importe = 1; exception when check_violation then v_ok := sqlerrm like '%solo_mares%'; end;
  if not v_ok then raise exception 'FALLO 3: fila MARES pasada a BENSOL'; end if;
  raise notice 'OK 3 · cambio de marca rechazado';
  reset role;
end $$;

-- 3) Bajada (copia de etapa194_crm_solo_mares_down.sql) y comprobación
-- etapa194_crm_solo_mares_down
-- Vuelta atrás de etapa194_crm_solo_mares.sql: quita el check «solo MARES» de las tablas crm_* (queda el check D11).
alter table public.crm_empresas    drop constraint if exists crm_empresas_solo_mares;
alter table public.crm_contactos   drop constraint if exists crm_contactos_solo_mares;
alter table public.crm_oportunidades drop constraint if exists crm_oportunidades_solo_mares;
alter table public.crm_actividades drop constraint if exists crm_actividades_solo_mares;
alter table public.crm_gastos      drop constraint if exists crm_gastos_solo_mares;
alter table public.crm_exclusiones drop constraint if exists crm_exclusiones_solo_mares;

do $$
begin
  if exists (select 1 from pg_constraint where conname like 'crm\_%\_solo\_mares') then raise exception 'FALLO 4: la bajada deja checks'; end if;
  raise exception 'PRUEBA_OK_TODO';
end $$;
