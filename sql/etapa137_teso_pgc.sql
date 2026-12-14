-- etapa137_teso_pgc (plan ERP · bloque PGC: cuentas contables)
-- Qué hace (aditiva):
--   teso_pgc_cuentas: cuentas estándar del PGC de pymes que usa la app (gasto/ingreso).
--   teso_pgc_mapeo: cuenta por defecto para cada categoría de línea de gasto y cada tipo de movimiento.
--   teso_gasto_lineas.cuenta_pgc: corrección manual por línea (null = la del mapeo por categoría).
--   v_teso_gastos_pgc: gastos por cuenta efectiva y trimestre (base, IVA proporcional, total, nº),
--     base para los libros de IVA. security_invoker: respeta el RLS (solo Administración).
-- Permisos: lectura y escritura solo es_admin(); anon sin acceso.
-- Revertir: drop view v_teso_gastos_pgc; alter table teso_gasto_lineas drop column cuenta_pgc;
--   drop table teso_pgc_mapeo, teso_pgc_cuentas;
create table public.teso_pgc_cuentas (
  codigo text primary key,
  nombre text not null,
  grupo text not null check (grupo in ('gasto','ingreso'))
);
insert into public.teso_pgc_cuentas (codigo, nombre, grupo) values
 ('600','Compras de mercaderías y materiales','gasto'),
 ('607','Trabajos realizados por otras empresas','gasto'),
 ('621','Arrendamientos y cánones','gasto'),
 ('622','Reparaciones y conservación','gasto'),
 ('623','Servicios de profesionales independientes','gasto'),
 ('624','Transportes','gasto'),
 ('625','Primas de seguros','gasto'),
 ('626','Servicios bancarios y similares','gasto'),
 ('628','Suministros','gasto'),
 ('629','Otros servicios','gasto'),
 ('631','Otros tributos','gasto'),
 ('640','Sueldos y salarios','gasto'),
 ('642','Seguridad Social a cargo de la empresa','gasto'),
 ('700','Ventas de mercaderías','ingreso'),
 ('705','Prestaciones de servicios','ingreso'),
 ('759','Ingresos por servicios diversos','ingreso'),
 ('769','Otros ingresos financieros','ingreso');

create table public.teso_pgc_mapeo (
  categoria text primary key,
  cuenta_pgc text not null references public.teso_pgc_cuentas(codigo)
);
insert into public.teso_pgc_mapeo (categoria, cuenta_pgc) values
 ('material','600'), ('subcontrata','607'), ('mano_obra','640'), ('transporte','624'),
 ('maquinaria','621'), ('general','629'), ('otro','629'),
 ('tributos','631'), ('banco','626'), ('nomina','640'), ('alquiler','621'), ('cobro_cliente','705');

alter table public.teso_gasto_lineas add column cuenta_pgc text references public.teso_pgc_cuentas(codigo);

alter table public.teso_pgc_cuentas enable row level security;
alter table public.teso_pgc_mapeo enable row level security;
create policy teso_pgc_cuentas_admin on public.teso_pgc_cuentas for all to authenticated using (es_admin()) with check (es_admin());
create policy teso_pgc_mapeo_admin on public.teso_pgc_mapeo for all to authenticated using (es_admin()) with check (es_admin());
revoke all on public.teso_pgc_cuentas, public.teso_pgc_mapeo from anon;

create view public.v_teso_gastos_pgc with (security_invoker = true) as
select coalesce(l.cuenta_pgc, m.cuenta_pgc, '629') as cuenta_pgc,
       c.nombre as cuenta_nombre,
       to_char(g.fecha, 'YYYY') || '-T' || to_char(g.fecha, 'Q') as trimestre,
       round(sum(l.importe), 2) as base,
       round(sum(case when g.base <> 0 then l.importe / g.base * g.iva else 0 end), 2) as iva,
       round(sum(l.importe + case when g.base <> 0 then l.importe / g.base * g.iva else 0 end), 2) as total,
       count(distinct g.id) as gastos_n
  from public.teso_gasto_lineas l
  join public.teso_gastos g on g.id = l.gasto_id
  left join public.teso_pgc_mapeo m on m.categoria = l.categoria
  left join public.teso_pgc_cuentas c on c.codigo = coalesce(l.cuenta_pgc, m.cuenta_pgc, '629')
 group by 1, 2, 3;
revoke all on public.v_teso_gastos_pgc from anon;
