-- etapa191_garantias_obra
-- G1 (BEN-SIS-MEM-015, «Diseño G1 · Garantías retenidas por obra»). La garantía no va en las facturas:
-- se resta antes de facturar. Lo retenido en certificaciones sale de certificaciones.retencion_pct;
-- lo demás (p. ej. el 5 % de un anticipo) y su devolución se apuntan en obra_garantias.
--  1) Tabla public.obra_garantias: apuntes 'retencion' | 'devolucion_facturada' | 'devolucion_cobrada',
--     importe > 0. Sin DELETE: un apunte equivocado se corrige con otro contrario (regla 7).
--  2) RLS: solo Administración de la marca de la fila (private.es_admin_marca) + d11_marca restrictiva;
--     nada a anon. Disparadores zz_d11_coherencia (obra y factura de la misma marca) y zz_auditar.
--  3) Vista public.v_obra_garantia (security_invoker) por obra y marca:
--     retenido_certificaciones (cert. no borrador ni anulada, round(importe_actual*retencion_pct/100,2) por cert.),
--     retenido_manual, devuelto_facturado, devuelto_cobrado,
--     pendiente_facturar = retenido total − facturado, pendiente_cobro = facturado − cobrado.
--     No toca v_emitida_cobro: nunca suma a lo exigible ni a vencidos.
--  4) Primer apunte: OB-8 «Finca limonada», 5 % del anticipo restado en la fra 34 (BENSOL ING, 24/08/2026).
-- No modifica facturas ni certificaciones emitidas.
-- Vuelta atrás: etapa191_garantias_obra_down.sql. Prueba: etapa191_garantias_obra_prueba.sql (rollback).

-- 1) Tabla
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

-- 2) Permisos y RLS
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

-- 3) Vista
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

-- 4) Primer apunte: OB-8, 5 % del anticipo 40 % restado en la fra 34 (antes del IVA)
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
