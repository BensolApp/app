-- =============================================================================
-- etapa112_facturas_recibidas
--
-- QUÉ HACE (aditiva, no toca nada existente):
--   1. Tabla `facturas_recibidas`: facturas de proveedor subidas desde la app
--      (fotos o PDF). Guarda la marca (BENSOL / MARES, para reutilizarla en
--      MaresApp), la obra (o ninguna), los datos que extrae la IA, los datos
--      revisados por la persona, el estado y los enlaces de Drive.
--   2. Bucket privado `facturas-recibidas` (PDF original hasta que se revisa).
--      Solo lo usa la Edge Function `factura-recibida` con service role: no se
--      dan políticas de Storage a usuarios.
--   3. RLS:
--      - ver: quien ve costes (ve_costes(): Administración y presupuestos) o
--        quien la subió;
--      - crear: comerciales (es_comercial(): admin, jefe, presupuestos) y solo
--        a su nombre;
--      - editar: ve_costes(), o quien la subió mientras no esté pagada (y no
--        puede marcarla pagada);
--      - borrar: ve_costes().
--      `anon` no recibe ningún permiso.
--
-- CÓMO REVERTIR:
--   drop table if exists public.facturas_recibidas;
--   delete from storage.objects where bucket_id = 'facturas-recibidas';
--   delete from storage.buckets where id = 'facturas-recibidas';
-- =============================================================================

create table if not exists public.facturas_recibidas (
  id               uuid primary key default gen_random_uuid(),
  marca            text not null default 'BENSOL' check (marca in ('BENSOL', 'MARES')),
  obra_id          uuid references public.obras(id) on delete set null,
  obra_sugerida_id uuid references public.obras(id) on delete set null,
  proveedor        text,
  cif              text,
  numero           text,
  fecha            date,
  base             numeric(12,2),
  iva              numeric(12,2),
  total            numeric(12,2),
  concepto         text,
  datos_ia         jsonb,            -- respuesta tal cual de la IA (para auditar)
  ia_error         text,             -- si la IA no pudo leerla
  estado           text not null default 'pendiente_revision'
                   check (estado in ('pendiente_revision', 'revisada', 'pagada')),
  pdf_ruta         text,             -- ruta en el bucket facturas-recibidas
  paginas          integer,
  drive_id         text,             -- copia contable
  drive_url        text,
  drive_obra_id    text,             -- copia en la carpeta de la obra
  drive_obra_url   text,
  drive_error      text,
  drive_at         timestamptz,
  creado_por       uuid references public.empleados(id) on delete set null default public.empleado_id_actual(),
  revisado_por     uuid references public.empleados(id) on delete set null,
  revisado_at      timestamptz,
  pagado_at        timestamptz,
  creado_en        timestamptz not null default now(),
  actualizado_en   timestamptz not null default now()
);

comment on table public.facturas_recibidas is
  'Facturas de proveedor subidas desde la app (etapa112). Marca BENSOL o MARES.';

create index if not exists facturas_recibidas_obra_idx   on public.facturas_recibidas (obra_id);
create index if not exists facturas_recibidas_estado_idx on public.facturas_recibidas (marca, estado, creado_en desc);
create index if not exists facturas_recibidas_autor_idx  on public.facturas_recibidas (creado_por);

create or replace function public.facturas_recibidas_tocar()
returns trigger language plpgsql set search_path = public as $$
begin
  new.actualizado_en := now();
  return new;
end $$;

drop trigger if exists facturas_recibidas_tocar on public.facturas_recibidas;
create trigger facturas_recibidas_tocar before update on public.facturas_recibidas
  for each row execute function public.facturas_recibidas_tocar();

alter table public.facturas_recibidas enable row level security;

revoke all on public.facturas_recibidas from anon;
grant select, insert, update, delete on public.facturas_recibidas to authenticated;

drop policy if exists facturas_recibidas_select on public.facturas_recibidas;
create policy facturas_recibidas_select on public.facturas_recibidas
  for select to authenticated
  using (ve_costes() or creado_por = empleado_id_actual());

drop policy if exists facturas_recibidas_insert on public.facturas_recibidas;
create policy facturas_recibidas_insert on public.facturas_recibidas
  for insert to authenticated
  with check (es_comercial() and creado_por = empleado_id_actual());

drop policy if exists facturas_recibidas_update on public.facturas_recibidas;
create policy facturas_recibidas_update on public.facturas_recibidas
  for update to authenticated
  using (ve_costes() or (creado_por = empleado_id_actual() and estado <> 'pagada'))
  with check (ve_costes() or (creado_por = empleado_id_actual() and estado <> 'pagada'));

drop policy if exists facturas_recibidas_delete on public.facturas_recibidas;
create policy facturas_recibidas_delete on public.facturas_recibidas
  for delete to authenticated
  using (ve_costes());

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('facturas-recibidas', 'facturas-recibidas', false, 15728640, array['application/pdf'])
on conflict (id) do nothing;
