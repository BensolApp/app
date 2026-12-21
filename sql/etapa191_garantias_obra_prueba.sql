-- etapa191_garantias_obra_prueba
-- Prueba de etapa191_garantias_obra.sql en una transacción que nunca se confirma: aplica la subida
-- (copia literal) y comprueba OB-8 = 9057.13 pendiente de facturar y 0 de cobro, que lo exigible de
-- v_emitida_cobro no cambia, que importe 0 o negativo se rechaza, D11, auditoría, que anon no lee y,
-- con usuarios ya existentes (no se crea nada en auth.users), que Administración BENSOL ve la garantía
-- y no puede borrar, y que un usuario solo de Marès no ve nada.
-- Resultado esperado: ERROR «PRUEBA_OK_TODO» (todo deshecho). Cualquier otro error = fallo.
begin;

-- 0) Lo exigible antes
create temp table _g1_antes on commit drop as
  select marca, count(*) n, sum(pendiente) p from public.v_emitida_cobro group by marca;

-- 1) Subida (copia de etapa191_garantias_obra.sql)
create table public.obra_garantias (
  id uuid primary key default gen_random_uuid(),
  marca text not null constraint obra_garantias_marca_d11_check
    check (marca = any (array['BENSOL','MARES','PIONEROS','VERA'])),
  obra_id uuid not null references public.obras(id),
  fecha date not null default current_date,
  tipo text not null constraint obra_garantias_tipo_check
    check (tipo in ('retencion','devolucion_facturada','devolucion_cobrada')),
  importe numeric(12,2) not null constraint obra_garantias_importe_check check (importe > 0),
  factura_id uuid references public.facturas_emitidas(id),
  nota text,
  creado_por uuid default auth.uid(),
  creado_en timestamptz not null default now()
);
create index obra_garantias_obra_idx on public.obra_garantias (obra_id);
create index obra_garantias_factura_idx on public.obra_garantias (factura_id) where factura_id is not null;
comment on table public.obra_garantias is
  'Garantías retenidas por obra fuera de las certificaciones y su devolución (etapa191). Sin borrado: se corrige con un apunte contrario.';

alter table public.obra_garantias enable row level security;
revoke all on public.obra_garantias from public, anon, authenticated;
grant select, insert, update on public.obra_garantias to authenticated;

create policy obra_garantias_select on public.obra_garantias for select to authenticated
  using ((select private.es_admin_marca(marca)));
create policy obra_garantias_insert on public.obra_garantias for insert to authenticated
  with check ((select private.es_admin_marca(marca)));
create policy obra_garantias_update on public.obra_garantias for update to authenticated
  using ((select private.es_admin_marca(marca))) with check ((select private.es_admin_marca(marca)));
create policy d11_marca on public.obra_garantias as restrictive for all to authenticated
  using (marca = any ((select private.marcas_usuario())::text[]))
  with check (marca = any ((select private.marcas_usuario())::text[]));

insert into private.d11_rls_cfg (tabla, expr) values ('obra_garantias', 'marca::text')
  on conflict (tabla) do nothing;

create trigger zz_d11_coherencia before insert or update on public.obra_garantias
  for each row execute function private.d11_coherencia('marca', 'obra_id=marca_obra', 'factura_id=marca_factura_emitida');
create trigger zz_auditar after insert or delete or update on public.obra_garantias
  for each row execute function private.auditar('IUD', '', '');

create view public.v_obra_garantia with (security_invoker = true) as
with m as (
  select c.marca, c.obra_id,
         round(coalesce(c.importe_actual, 0) * c.retencion_pct / 100, 2) as ret_cert,
         0::numeric as ret_man, 0::numeric as dev_fac, 0::numeric as dev_cob
    from public.certificaciones c
   where c.estado not in ('borrador', 'anulada') and coalesce(c.retencion_pct, 0) <> 0
  union all
  select g.marca, g.obra_id, 0,
         case when g.tipo = 'retencion' then g.importe else 0 end,
         case when g.tipo = 'devolucion_facturada' then g.importe else 0 end,
         case when g.tipo = 'devolucion_cobrada' then g.importe else 0 end
    from public.obra_garantias g
)
select m.obra_id, m.marca,
       sum(m.ret_cert) as retenido_certificaciones,
       sum(m.ret_man) as retenido_manual,
       sum(m.dev_fac) as devuelto_facturado,
       sum(m.dev_cob) as devuelto_cobrado,
       sum(m.ret_cert) + sum(m.ret_man) - sum(m.dev_fac) as pendiente_facturar,
       sum(m.dev_fac) - sum(m.dev_cob) as pendiente_cobro
  from m
 group by m.obra_id, m.marca;
revoke all on public.v_obra_garantia from public, anon, authenticated;
grant select on public.v_obra_garantia to authenticated;
comment on view public.v_obra_garantia is
  'Garantía por obra: certificaciones + obra_garantias (etapa191). No forma parte de lo exigible.';

do $$
declare v_n int;
begin
  insert into public.obra_garantias (marca, obra_id, fecha, tipo, importe, factura_id, nota)
  select f.marca, f.obra_id, date '2026-08-24', 'retencion', 3993.67, f.id,
         '5 % del anticipo 40 %, restado antes del IVA (fra 34)'
    from public.facturas_emitidas f
    join public.obras o on o.id = f.obra_id and o.marca = f.marca and o.numero = 8
   where f.marca = 'BENSOL' and f.serie = 'BENSOL ING' and f.numero = '34' and f.estado = 'emitida'
     and not exists (select 1 from public.obra_garantias g where g.factura_id = f.id and g.tipo = 'retencion');
  get diagnostics v_n = row_count;
  if v_n <> 1 then
    raise exception 'etapa191: no se encontró la fra 34 de BENSOL (serie BENSOL ING) de la obra 8 (filas %)', v_n;
  end if;
end $$;

-- 2) Comprobaciones
do $$
declare
  r record; v_n int; v_ok boolean; v_admin uuid; v_mares uuid;
  v_ob8 uuid := (select id from public.obras where marca = 'BENSOL' and numero = 8);
begin
  -- 2.1 OB-8 en la vista
  select * into r from public.v_obra_garantia where obra_id = v_ob8 and marca = 'BENSOL';
  if r is null then raise exception 'FALLO: OB-8 no sale en v_obra_garantia'; end if;
  if r.retenido_certificaciones <> 5063.46 or r.retenido_manual <> 3993.67 then
    raise exception 'FALLO: retenido cert % / manual % (esperado 5063.46 / 3993.67)', r.retenido_certificaciones, r.retenido_manual;
  end if;
  if r.pendiente_facturar <> 9057.13 then raise exception 'FALLO: pendiente_facturar % (esperado 9057.13)', r.pendiente_facturar; end if;
  if r.pendiente_cobro <> 0 then raise exception 'FALLO: pendiente_cobro % (esperado 0)', r.pendiente_cobro; end if;
  select count(*) into v_n from public.v_obra_garantia where pendiente_facturar <> 0 or pendiente_cobro <> 0;
  if v_n <> 1 then raise exception 'FALLO: % obras con garantía (esperada solo OB-8)', v_n; end if;
  raise notice 'OK 1 · OB-8: cert 5063.46 + anticipo 3993.67 = pendiente de facturar 9057.13, pendiente de cobro 0';

  -- 2.2 Lo exigible (v_emitida_cobro) no cambia
  if exists (select 1 from (select marca, count(*) n, sum(pendiente) p from public.v_emitida_cobro group by marca) d
               full join pg_temp._g1_antes a using (marca)
              where d.n is distinct from a.n or d.p is distinct from a.p) then
    raise exception 'FALLO: v_emitida_cobro cambia con la etapa191';
  end if;
  raise notice 'OK 2 · exigible de v_emitida_cobro igual antes y después';

  -- 2.3 Importe 0 o negativo rechazado
  foreach v_n in array array[0, -5] loop
    v_ok := false;
    begin
      insert into public.obra_garantias (marca, obra_id, tipo, importe) values ('BENSOL', v_ob8, 'retencion', v_n);
    exception when check_violation then v_ok := true;
    end;
    if not v_ok then raise exception 'FALLO: se acepta importe %', v_n; end if;
  end loop;
  raise notice 'OK 3 · importe 0 y negativo rechazados';

  -- 2.4 D11: un apunte de Marès no puede colgar de una obra de BENSOL
  v_ok := false;
  begin
    insert into public.obra_garantias (marca, obra_id, tipo, importe) values ('MARES', v_ob8, 'retencion', 1);
  exception when check_violation then v_ok := true;
  end;
  if not v_ok then raise exception 'FALLO: D11 deja mezclar marcas'; end if;
  raise notice 'OK 4 · D11 rechaza mezclar BENSOL y Marès';

  -- 2.5 La auditoría registra el apunte de OB-8
  if not exists (select 1 from public.auditoria where tabla = 'obra_garantias' and accion = 'I' and marca = 'BENSOL') then
    raise exception 'FALLO: sin auditoría del apunte';
  end if;
  raise notice 'OK 5 · auditoría del apunte';

  -- 2.6 anon no lee ni la tabla ni la vista
  v_ok := false;
  begin
    set local role anon;
    perform count(*) from public.obra_garantias;
  exception when insufficient_privilege then v_ok := true;
  end;
  reset role;
  if not v_ok then raise exception 'FALLO: anon lee obra_garantias'; end if;
  v_ok := false;
  begin
    set local role anon;
    perform count(*) from public.v_obra_garantia;
  exception when insufficient_privilege then v_ok := true;
  end;
  reset role;
  if not v_ok then raise exception 'FALLO: anon lee v_obra_garantia'; end if;
  raise notice 'OK 6 · anon sin acceso';

  -- 2.7 Administración de BENSOL (usuario existente, sin crear nada en auth) ve 9057.13 y no puede borrar;
  --     un usuario solo de Marès no ve nada
  select um.user_id into v_admin from public.usuario_marcas um
    join public.empleados e on e.user_id = um.user_id and e.rol = 'admin' and e.activo is not false
   where um.marca = 'BENSOL' and um.rol = 'admin' limit 1;
  if v_admin is not null then
    perform set_config('request.jwt.claims', json_build_object('sub', v_admin, 'role', 'authenticated')::text, true);
    set local role authenticated;
    select pendiente_facturar into r from public.v_obra_garantia where obra_id = v_ob8;
    if r.pendiente_facturar is distinct from 9057.13 then
      reset role; raise exception 'FALLO: Administración BENSOL ve % en OB-8', r.pendiente_facturar;
    end if;
    v_ok := false;
    begin
      delete from public.obra_garantias where obra_id = v_ob8;
    exception when insufficient_privilege then v_ok := true;
    end;
    reset role;
    if not v_ok then raise exception 'FALLO: Administración puede borrar apuntes'; end if;
    raise notice 'OK 7 · Administración BENSOL ve 9057.13 y no puede borrar';
  else
    raise notice 'AVISO 7 · sin usuario admin BENSOL para probar como authenticated';
  end if;
  select um.user_id into v_mares from public.usuario_marcas um
   where um.marca = 'MARES' and not exists (select 1 from public.usuario_marcas b where b.user_id = um.user_id and b.marca = 'BENSOL')
   limit 1;
  if v_mares is not null then
    perform set_config('request.jwt.claims', json_build_object('sub', v_mares, 'role', 'authenticated')::text, true);
    set local role authenticated;
    select count(*) into v_n from public.v_obra_garantia;
    reset role;
    if v_n <> 0 then raise exception 'FALLO: un usuario de Marès ve % filas de garantías', v_n; end if;
    raise notice 'OK 8 · usuario de Marès no ve garantías de BENSOL';
  else
    raise notice 'AVISO 8 · sin usuario solo de Marès';
  end if;
  perform set_config('request.jwt.claims', '', true);

  raise exception 'PRUEBA_OK_TODO';
end $$;

rollback;
