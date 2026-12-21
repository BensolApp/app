-- etapa198_marca_visitas_citas_prueba
-- Prueba de etapa198 en una transacción que nunca se confirma: aplica la subida (copia literal), crea un cliente,
-- una visita y una cita de Marès de prueba, y comprueba: relleno sin nulos, herencia de las hijas, rechazo al
-- mezclar marcas, RLS por marca (usuario de Presupuestos solo BENSOL, el mismo pasado a solo MARES, y
-- Administración con las dos), control-marca sin nulos ni cruces; después aplica la bajada (copia literal) y
-- comprueba que todo queda como en etapa171. Usuarios existentes; no se crea nada en auth.users.
-- Resultado esperado: ERROR «PRUEBA_OK_TODO» (todo deshecho). Cualquier otro error = fallo.
begin;

-- Subida (copia de etapa198_marca_visitas_citas.sql)
-- 1) Columnas y relleno
alter table public.visitas add column marca text not null default 'BENSOL'
  constraint visitas_marca_d11_check check (marca = any (array['BENSOL','MARES','PIONEROS','VERA']));
alter table public.citas add column marca text not null default 'BENSOL'
  constraint citas_marca_d11_check check (marca = any (array['BENSOL','MARES','PIONEROS','VERA']));

update public.visitas v
   set marca = coalesce(private.marca_cliente(v.cliente_id), private.marca_empleado_user(v.tecnico_id), 'BENSOL')
 where marca is distinct from coalesce(private.marca_cliente(v.cliente_id), private.marca_empleado_user(v.tecnico_id), 'BENSOL');
update public.citas c
   set marca = coalesce(private.marca_cliente(c.cliente_id), (select v.marca from public.visitas v where v.id = c.visita_id),
                   (select v.marca from public.visitas v where v.cita_id = c.id limit 1), 'BENSOL')
 where marca is distinct from coalesce(private.marca_cliente(c.cliente_id), (select v.marca from public.visitas v where v.id = c.visita_id),
                   (select v.marca from public.visitas v where v.cita_id = c.id limit 1), 'BENSOL');

comment on column public.visitas.marca is 'Empresa de la visita (D11, etapa198). Las fichas, adjuntos y cola la heredan.';
comment on column public.citas.marca is 'Empresa de la cita (D11, etapa198).';

-- 2) Funciones de marca
create or replace function private.marca_visita(p uuid)
 returns text language sql stable security definer set search_path to ''
as $$ select marca from public.visitas where id = $1 $$;

create or replace function private.marca_cita(p uuid)
 returns text language sql stable security definer set search_path to ''
as $$ select marca from public.citas where id = $1 $$;
revoke all on function private.marca_cita(uuid) from public, anon;
grant execute on function private.marca_cita(uuid) to authenticated, service_role;

-- 3) RLS restrictiva por marca de la fila
drop policy if exists d11_marca on public.visitas;
create policy d11_marca on public.visitas as restrictive for all to authenticated
  using (marca = any ((select private.marcas_usuario())::text[]))
  with check (marca = any ((select private.marcas_usuario())::text[]));
drop policy if exists d11_marca on public.citas;
create policy d11_marca on public.citas as restrictive for all to authenticated
  using (marca = any ((select private.marcas_usuario())::text[]))
  with check (marca = any ((select private.marcas_usuario())::text[]));

insert into private.d11_rls_cfg (tabla, expr) values ('visitas', 'marca::text'), ('citas', 'marca::text')
  on conflict (tabla) do update set expr = excluded.expr;

-- 4) Coherencia
create trigger zz_d11_coherencia before insert or update on public.visitas
  for each row execute function private.d11_coherencia('marca', 'cliente_id=marca_cliente', 'cita_id=marca_cita');
drop trigger if exists zz_d11_coherencia on public.citas;
create trigger zz_d11_coherencia before insert or update on public.citas
  for each row execute function private.d11_coherencia('marca', 'cliente_id=marca_cliente', 'visita_id=marca_visita');
drop trigger if exists zz_d11_coherencia on public.presupuestos;
create trigger zz_d11_coherencia before insert or update on public.presupuestos
  for each row execute function private.d11_coherencia('marca', 'obra_id=marca_obra', 'cliente_id=marca_cliente',
    'conjunto_reglas_id=marca_conjunto', 'visita_id=marca_visita');
drop trigger if exists zz_d11_coherencia on public.crm_oportunidades;
create trigger zz_d11_coherencia before insert or update on public.crm_oportunidades
  for each row execute function private.d11_coherencia('marca', 'cliente_id=marca_cliente', 'empresa_id=marca_crm_empresa',
    'contacto_id=marca_crm_contacto', 'web_contacto_id=marca_web_contacto', 'presupuesto_id=marca_presupuesto',
    'obra_id=marca_obra', 'visita_id=marca_visita');

insert into private.d11_coherencia_cfg (tabla, args) values
  ('visitas', array['marca','cliente_id=marca_cliente','cita_id=marca_cita']),
  ('citas', array['marca','cliente_id=marca_cliente','visita_id=marca_visita']),
  ('presupuestos', array['marca','obra_id=marca_obra','cliente_id=marca_cliente','conjunto_reglas_id=marca_conjunto','visita_id=marca_visita']),
  ('crm_oportunidades', array['marca','cliente_id=marca_cliente','empresa_id=marca_crm_empresa','contacto_id=marca_crm_contacto',
                              'web_contacto_id=marca_web_contacto','presupuesto_id=marca_presupuesto','obra_id=marca_obra','visita_id=marca_visita'])
  on conflict (tabla) do update set args = excluded.args;

-- 5) Índices
create index visitas_marca_idx on public.visitas (marca);
create index citas_marca_inicio_idx on public.citas (marca, inicio);

-- Comprobaciones tras la subida
create temp table _p198 (k text primary key, v uuid) on commit drop;
grant all on _p198 to authenticated;
do $$
declare
  v_n int; v_ok boolean; r jsonb;
  v_cm uuid := gen_random_uuid(); v_vm uuid := gen_random_uuid(); v_ctm uuid := gen_random_uuid();
  v_vb uuid := (select id from public.visitas where marca = 'BENSOL' limit 1);
  v_cb uuid := (select id from public.clientes_cache where marca = 'BENSOL' limit 1);
begin
  -- 1 Relleno
  if exists (select 1 from public.visitas where marca is null) or exists (select 1 from public.citas where marca is null) then
    raise exception 'FALLO: marca nula';
  end if;
  if exists (select 1 from public.visitas v where v.marca <> coalesce(private.marca_cliente(v.cliente_id), private.marca_empleado_user(v.tecnico_id), 'BENSOL'))
     or exists (select 1 from public.citas c where c.marca <> coalesce(private.marca_cliente(c.cliente_id), 'BENSOL')) then
    raise exception 'FALLO: relleno distinto de la marca del cliente';
  end if;
  raise notice 'OK 1 · relleno: visitas % / citas % filas, sin nulos',
    (select count(*) from public.visitas), (select count(*) from public.citas);

  -- 2 Datos de Marès de prueba (código fijo: no gasta la secuencia de visitas)
  insert into public.clientes_cache (id, nombre, marca) values (v_cm, 'PRUEBA 198 Marès', 'MARES');
  insert into public.visitas (id, codigo, cliente_id, tecnico_id, marca) values (v_vm, 'V-PRUEBA-198', v_cm, 'aec24e15-8bc0-4bce-abd6-9294ed695ea3', 'MARES');
  insert into public.citas (id, cliente_id, visita_id, marca) values (v_ctm, v_cm, v_vm, 'MARES');
  update public.visitas set cita_id = v_ctm where id = v_vm;
  insert into pg_temp._p198 values ('vm', v_vm), ('ctm', v_ctm), ('vb', v_vb);
  if private.marca_visita(v_vm) <> 'MARES' or private.marca_cita(v_ctm) <> 'MARES' or private.marca_visita(v_vb) <> 'BENSOL' then
    raise exception 'FALLO: marca_visita / marca_cita';
  end if;
  raise notice 'OK 2 · hijas heredan: marca_visita(Marès)=MARES, marca_visita(BENSOL)=BENSOL';

  -- 3 Mezclar marcas: rechazo
  v_ok := false; begin insert into public.citas (cliente_id, marca) values (v_cm, 'BENSOL'); exception when check_violation then v_ok := true; end;
  if not v_ok then raise exception 'FALLO: cita BENSOL con cliente MARES aceptada'; end if;
  v_ok := false; begin insert into public.citas (cliente_id) values (v_cm); exception when check_violation then v_ok := true; end;
  if not v_ok then raise exception 'FALLO: cita sin marca (BENSOL por defecto) con cliente MARES aceptada'; end if;
  v_ok := false; begin update public.citas set marca = 'BENSOL' where id = v_ctm; exception when check_violation then v_ok := true; end;
  if not v_ok then raise exception 'FALLO: cambiar marca de cita sin cambiar cliente aceptado'; end if;
  v_ok := false; begin insert into public.visitas (codigo, cliente_id, tecnico_id, marca) values ('V-PRUEBA-198B', v_cm, 'aec24e15-8bc0-4bce-abd6-9294ed695ea3', 'BENSOL'); exception when check_violation then v_ok := true; end;
  if not v_ok then raise exception 'FALLO: visita BENSOL con cliente MARES aceptada'; end if;
  if v_cb is not null then
    v_ok := false; begin insert into public.citas (cliente_id, visita_id, marca) values (v_cb, v_vm, 'BENSOL'); exception when check_violation then v_ok := true; end;
    if not v_ok then raise exception 'FALLO: cita BENSOL colgando de visita MARES aceptada'; end if;
  end if;
  v_ok := false; begin insert into public.visitas (codigo, tecnico_id, marca) values ('V-PRUEBA-198C', 'aec24e15-8bc0-4bce-abd6-9294ed695ea3', 'OTRA'); exception when check_violation then v_ok := true; end;
  if not v_ok then raise exception 'FALLO: marca fuera de D11 aceptada'; end if;
  raise notice 'OK 3 · mezclar marcas (cita/visita/cliente) y marca inválida: rechazado';

  -- 4 control-marca
  r := private.control_marca();
  if (r->>'nulos')::int <> 0 or (r->>'cruces')::int <> 0 then raise exception 'FALLO: control_marca %', r; end if;
  raise notice 'OK 4 · control_marca sin nulos ni cruces';
end $$;

-- 5 RLS por marca
do $$
declare
  v_p uuid := 'a1a89f66-d76c-4200-8897-b605586b2ccb';   -- Presupuestos, solo BENSOL
  v_a uuid := 'aec24e15-8bc0-4bce-abd6-9294ed695ea3';   -- Administración, BENSOL + MARES
  v_vm uuid := (select v from pg_temp._p198 where k = 'vm');
  v_ctm uuid := (select v from pg_temp._p198 where k = 'ctm');
  v_vb uuid := (select v from pg_temp._p198 where k = 'vb');
  nv int; nc int; nb int; v_ok boolean;
begin
  if not exists (select 1 from public.usuario_marcas where user_id = v_p and marca = 'BENSOL')
     or exists (select 1 from public.usuario_marcas where user_id = v_p and marca <> 'BENSOL') then
    raise exception 'FALLO: el usuario de prueba de Presupuestos ya no es solo BENSOL';
  end if;
  -- 5.1 BENSOL: no ve Marès
  perform set_config('request.jwt.claims', json_build_object('sub', v_p, 'role', 'authenticated')::text, true);
  set local role authenticated;
  select count(*) into nv from public.visitas where id = v_vm;
  select count(*) into nc from public.citas where id = v_ctm;
  select count(*) into nb from public.visitas where id = v_vb;
  v_ok := false;
  begin insert into public.citas (cliente_id, marca) values (null, 'MARES'); exception when insufficient_privilege then v_ok := true; end;
  reset role;
  if nv <> 0 or nc <> 0 then raise exception 'FALLO: usuario BENSOL ve visita % / cita % de Marès', nv, nc; end if;
  if v_vb is not null and nb <> 1 then raise exception 'FALLO: usuario BENSOL no ve su visita'; end if;
  if not v_ok then raise exception 'FALLO: usuario BENSOL crea una cita de Marès'; end if;
  raise notice 'OK 5.1 · BENSOL no ve ni crea visitas/citas de Marès y sí ve las suyas';

  -- 5.2 El mismo usuario pasado a solo MARES: ve Marès y no BENSOL
  update public.usuario_marcas set marca = 'MARES' where user_id = v_p;
  set local role authenticated;
  select count(*) into nv from public.visitas where id = v_vm;
  select count(*) into nc from public.citas where id = v_ctm;
  select count(*) into nb from public.visitas where marca = 'BENSOL';
  reset role;
  if nv <> 1 or nc <> 1 then raise exception 'FALLO: usuario MARES no ve su visita % / cita %', nv, nc; end if;
  if nb <> 0 then raise exception 'FALLO: usuario MARES ve % visitas de BENSOL', nb; end if;
  update public.usuario_marcas set marca = 'BENSOL' where user_id = v_p;
  raise notice 'OK 5.2 · MARES ve las suyas y ninguna de BENSOL';

  -- 5.3 Administración con las dos marcas: ve ambas
  perform set_config('request.jwt.claims', json_build_object('sub', v_a, 'role', 'authenticated')::text, true);
  set local role authenticated;
  select count(*) into nv from public.visitas where id in (v_vm, v_vb);
  select count(*) into nc from public.citas where id = v_ctm;
  reset role;
  if nv <> (case when v_vb is null then 1 else 2 end) or nc <> 1 then raise exception 'FALLO: Administración ve % visitas / % citas', nv, nc; end if;
  raise notice 'OK 5.3 · Administración (BENSOL+MARES) ve las dos';
  perform set_config('request.jwt.claims', '', true);
end $$;

-- Bajada (copia de etapa198_marca_visitas_citas_down.sql)
-- Coherencia como antes
drop trigger if exists zz_d11_coherencia on public.visitas;
drop trigger if exists zz_d11_coherencia on public.citas;
create trigger zz_d11_coherencia before insert or update on public.citas
  for each row execute function private.d11_coherencia('cliente_id=marca_cliente', 'visita_id=marca_visita');
drop trigger if exists zz_d11_coherencia on public.presupuestos;
create trigger zz_d11_coherencia before insert or update on public.presupuestos
  for each row execute function private.d11_coherencia('marca', 'obra_id=marca_obra', 'cliente_id=marca_cliente', 'conjunto_reglas_id=marca_conjunto');
drop trigger if exists zz_d11_coherencia on public.crm_oportunidades;
create trigger zz_d11_coherencia before insert or update on public.crm_oportunidades
  for each row execute function private.d11_coherencia('marca', 'cliente_id=marca_cliente', 'empresa_id=marca_crm_empresa',
    'contacto_id=marca_crm_contacto', 'web_contacto_id=marca_web_contacto', 'presupuesto_id=marca_presupuesto', 'obra_id=marca_obra');

delete from private.d11_coherencia_cfg where tabla in ('visitas', 'crm_oportunidades');
update private.d11_coherencia_cfg set args = array['cliente_id=marca_cliente','visita_id=marca_visita'] where tabla = 'citas';
update private.d11_coherencia_cfg set args = array['marca','obra_id=marca_obra','cliente_id=marca_cliente','conjunto_reglas_id=marca_conjunto']
 where tabla = 'presupuestos';

-- RLS como antes
drop policy if exists d11_marca on public.visitas;
create policy d11_marca on public.visitas as restrictive for all to authenticated
  using (coalesce(private.marca_cliente(cliente_id), private.marca_empleado_user(tecnico_id)) = any ((select private.marcas_usuario())::text[]))
  with check (coalesce(private.marca_cliente(cliente_id), private.marca_empleado_user(tecnico_id)) = any ((select private.marcas_usuario())::text[]));
drop policy if exists d11_marca on public.citas;
create policy d11_marca on public.citas as restrictive for all to authenticated
  using (private.marca_cliente(cliente_id) = any ((select private.marcas_usuario())::text[]))
  with check (private.marca_cliente(cliente_id) = any ((select private.marcas_usuario())::text[]));

update private.d11_rls_cfg set expr = 'coalesce(private.marca_cliente(cliente_id), private.marca_empleado_user(tecnico_id))' where tabla = 'visitas';
update private.d11_rls_cfg set expr = 'private.marca_cliente(cliente_id)' where tabla = 'citas';

-- Funciones como antes
create or replace function private.marca_visita(p uuid)
 returns text language sql stable security definer set search_path to ''
as $$ select coalesce(c.marca, e.marca)::text from public.visitas v left join public.clientes_cache c on c.id = v.cliente_id left join public.empleados e on e.user_id = v.tecnico_id where v.id = $1 $$;
drop function if exists private.marca_cita(uuid);

-- Columnas (con sus índices y checks)
alter table public.visitas drop column if exists marca;
alter table public.citas drop column if exists marca;

do $$
begin
  if exists (select 1 from information_schema.columns where table_schema = 'public' and table_name in ('visitas','citas') and column_name = 'marca') then
    raise exception 'FALLO bajada: siguen las columnas marca';
  end if;
  if to_regprocedure('private.marca_cita(uuid)') is not null then raise exception 'FALLO bajada: sigue marca_cita'; end if;
  if (select qual from pg_policies where tablename = 'citas' and policyname = 'd11_marca') not like '%marca_cliente(cliente_id)%'
     or (select qual from pg_policies where tablename = 'visitas' and policyname = 'd11_marca') not like '%marca_empleado_user(tecnico_id)%' then
    raise exception 'FALLO bajada: políticas d11_marca';
  end if;
  if exists (select 1 from pg_trigger where tgrelid = 'public.visitas'::regclass and tgname = 'zz_d11_coherencia') then
    raise exception 'FALLO bajada: sigue el disparador de visitas';
  end if;
  if (select args from private.d11_coherencia_cfg where tabla = 'citas') <> array['cliente_id=marca_cliente','visita_id=marca_visita']
     or exists (select 1 from private.d11_coherencia_cfg where tabla in ('visitas','crm_oportunidades'))
     or (select expr from private.d11_rls_cfg where tabla = 'citas') <> 'private.marca_cliente(cliente_id)' then
    raise exception 'FALLO bajada: configuración D11';
  end if;
  if private.marca_visita((select id from public.visitas where codigo = 'V-PRUEBA-198')) <> 'MARES' then
    raise exception 'FALLO bajada: marca_visita antigua';
  end if;
  raise notice 'OK 6 · bajada: todo como en etapa171';
  raise exception 'PRUEBA_OK_TODO';
end $$;

rollback;
