-- etapa198_marca_visitas_citas
-- D11 en Agenda y Visitas antes de que Marès las use. Hasta ahora la marca de visitas y citas se deducía
-- (del cliente o del técnico); pasa a ser columna propia, como en D11 (etapa170-171) y el CRM (etapa193-197).
--  1) visitas.marca y citas.marca: text NOT NULL default 'BENSOL' con check D11. Relleno:
--     visitas = marca del cliente, si no la del técnico, si no 'BENSOL' (la misma regla que usaba la RLS);
--     citas   = marca del cliente, si no la de su visita (visita_id o visitas.cita_id), si no 'BENSOL'.
--  2) Las hijas sin marca (visita_fichas, visita_adjuntos, sync_cola) la heredan de la visita:
--     private.marca_visita() pasa a leer visitas.marca (sus políticas d11_marca no cambian).
--     Nueva private.marca_cita() para comprobar visitas.cita_id.
--  3) d11_marca RESTRICTIVA en visitas y citas = marca de la fila ∈ private.marcas_usuario().
--  4) zz_d11_coherencia: visitas (marca, cliente, cita), citas (marca, cliente, visita), y además visita_id en
--     presupuestos y crm_oportunidades. Alta/cambio en private.d11_rls_cfg y private.d11_coherencia_cfg.
--  5) Índices por marca.
-- Quien inserte sin marca obtiene 'BENSOL' (la app BENSOL y las Edge Functions siguen igual); Marès debe
-- enviar marca='MARES' (si no, la coherencia con el cliente MARES lo rechaza).
-- Vuelta atrás: etapa198_marca_visitas_citas_down.sql. Prueba: etapa198_marca_visitas_citas_prueba.sql (rollback).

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
