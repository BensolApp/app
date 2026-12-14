-- =============================================================================
-- etapa133_tesoreria
--
-- QUÉ HACE (aditiva; no cambia tablas, vistas ni funciones existentes):
--   Tesorería, solo para Administración. Cinco tablas nuevas:
--   1. teso_cuentas: cuentas bancarias por marca. tipo 'empresa' (cuenta de la
--      empresa) o 'socio' (cuenta personal de un socio; su dueño es quien la
--      crea, propietario_id). Del IBAN solo se guardan los 4 últimos dígitos.
--   2. teso_terceros: proveedores, subcontratas, trabajadores, socios y
--      organismos, con sus alias (varios nombres del extracto = un tercero).
--   3. teso_importaciones: registro de cada extracto cargado.
--   4. teso_movimientos: movimientos del extracto y su clasificación (tipo,
--      tercero, obra, factura recibida enlazada, base sin IVA). La huella
--      (cuenta + fecha + importe + saldo + concepto) evita duplicados al
--      volver a cargar un extracto que se solapa.
--      estado 'provisional': clasificado a falta de que el banco lo detalle
--      (p. ej. pago con tarjeta retenido); se confirma o se descarta después.
--   5. teso_reglas: «si el concepto contiene X → tipo, tercero, obra».
--   El extracto se lee en el navegador (tesoreria.js); aquí no hay funciones.
--
-- PERMISOS: RLS en las cinco tablas, todo con es_admin(). anon sin acceso.
--   Cuenta de socio: solo su dueño la modifica, la importa y ve todos sus
--   movimientos; el resto de Administración solo ve los ya clasificados como
--   gasto de empresa (los de tipo 'personal' y los pendientes, no).
--
-- REVERTIR:
--   drop table if exists public.teso_reglas, public.teso_movimientos,
--     public.teso_importaciones, public.teso_terceros, public.teso_cuentas;
--   drop function if exists public.teso_cuenta_ajena(uuid), public.teso_cuentas_dueno();
-- =============================================================================

create table if not exists public.teso_cuentas (
  id        uuid primary key default gen_random_uuid(),
  marca     text not null default 'BENSOL',
  nombre    text not null,
  tipo      text not null default 'empresa' check (tipo in ('empresa', 'socio')),
  iban_fin  text check (iban_fin is null or iban_fin ~ '^[0-9]{4}$'),
  propietario_id uuid references public.empleados(id) on delete set null,
  activo    boolean not null default true,
  creado_en timestamptz not null default now()
);

create table if not exists public.teso_terceros (
  id          uuid primary key default gen_random_uuid(),
  marca       text not null default 'BENSOL',
  nombre      text not null,
  tipo        text not null default 'proveedor'
              check (tipo in ('proveedor', 'subcontrata', 'trabajador', 'socio', 'organismo', 'cliente', 'otro')),
  empleado_id uuid references public.empleados(id) on delete set null,
  alias       text[] not null default '{}',
  activo      boolean not null default true,
  creado_en   timestamptz not null default now()
);

create table if not exists public.teso_importaciones (
  id         uuid primary key default gen_random_uuid(),
  cuenta_id  uuid not null references public.teso_cuentas(id) on delete cascade,
  archivo    text,
  desde      date,
  hasta      date,
  filas      integer not null default 0,
  nuevas     integer not null default 0,
  creado_por uuid references public.empleados(id) on delete set null default public.empleado_id_actual(),
  creado_en  timestamptz not null default now()
);

create table if not exists public.teso_movimientos (
  id             uuid primary key default gen_random_uuid(),
  cuenta_id      uuid not null references public.teso_cuentas(id) on delete cascade,
  importacion_id uuid references public.teso_importaciones(id) on delete set null,
  f_operacion    date not null,
  f_valor        date,
  concepto       text,
  ordenante      text,
  importe        numeric(12,2) not null,
  saldo          numeric(14,2),
  huella         text not null,
  tipo           text check (tipo in ('material', 'subcontrata', 'nomina', 'adelanto', 'tributos', 'alquiler',
                   'prestamo_socio', 'prestamo_a_socio', 'devolucion_socio', 'cobro_cliente', 'traspaso', 'banco', 'personal', 'otro')),
  tercero_id     uuid references public.teso_terceros(id) on delete set null,
  obra_id        uuid references public.obras(id) on delete set null,
  factura_id     uuid references public.facturas_recibidas(id) on delete set null,
  base           numeric(12,2),            -- importe sin IVA; null = no desglosado
  nota           text,
  estado         text not null default 'pendiente' check (estado in ('pendiente', 'provisional', 'clasificado', 'ignorado')),
  creado_en      timestamptz not null default now(),
  actualizado_en timestamptz not null default now(),
  unique (cuenta_id, huella)
);
create index if not exists teso_movimientos_cuenta_fecha on public.teso_movimientos (cuenta_id, f_operacion desc);
create index if not exists teso_movimientos_obra on public.teso_movimientos (obra_id) where obra_id is not null;

create table if not exists public.teso_reglas (
  id         uuid primary key default gen_random_uuid(),
  marca      text not null default 'BENSOL',
  patron     text not null check (length(btrim(patron)) >= 3),
  tipo       text,
  tercero_id uuid references public.teso_terceros(id) on delete cascade,
  obra_id    uuid references public.obras(id) on delete set null,
  creado_en  timestamptz not null default now()
);

do $$
declare t text;
begin
  foreach t in array array['teso_cuentas', 'teso_terceros', 'teso_importaciones', 'teso_movimientos', 'teso_reglas'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, public', t);
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
    execute format('drop policy if exists %I on public.%I', t || '_admin', t);
    execute format('create policy %I on public.%I for all to authenticated using (public.es_admin()) with check (public.es_admin())', t || '_admin', t);
  end loop;
end $$;

-- Cuenta de socio: el dueño es quien la crea.
create or replace function public.teso_cuentas_dueno() returns trigger
language plpgsql set search_path to 'public' as $$
begin
  new.propietario_id := case when new.tipo = 'socio' then public.empleado_id_actual() end;
  return new;
end $$;
drop trigger if exists teso_cuentas_dueno on public.teso_cuentas;
create trigger teso_cuentas_dueno before insert on public.teso_cuentas
  for each row execute function public.teso_cuentas_dueno();
revoke all on function public.teso_cuentas_dueno() from public, anon;

-- true si la cuenta es personal de otro socio (security definer: la consulta
-- no depende de las políticas de teso_cuentas).
create or replace function public.teso_cuenta_ajena(p_cuenta uuid) returns boolean
language sql stable security definer set search_path to 'public' as $$
  select exists (select 1 from public.teso_cuentas c
                  where c.id = p_cuenta and c.tipo = 'socio'
                    and c.propietario_id is distinct from public.empleado_id_actual());
$$;
revoke all on function public.teso_cuenta_ajena(uuid) from public, anon;
grant execute on function public.teso_cuenta_ajena(uuid) to authenticated;

drop policy if exists teso_cuentas_admin on public.teso_cuentas;
create policy teso_cuentas_select on public.teso_cuentas for select to authenticated using (public.es_admin());
create policy teso_cuentas_insert on public.teso_cuentas for insert to authenticated with check (public.es_admin());
create policy teso_cuentas_update on public.teso_cuentas for update to authenticated
  using (public.es_admin() and not public.teso_cuenta_ajena(id))
  with check (public.es_admin() and ((tipo = 'empresa' and propietario_id is null) or propietario_id = public.empleado_id_actual()));
create policy teso_cuentas_delete on public.teso_cuentas for delete to authenticated
  using (public.es_admin() and not public.teso_cuenta_ajena(id));

drop policy if exists teso_movimientos_admin on public.teso_movimientos;
create policy teso_movimientos_select on public.teso_movimientos for select to authenticated
  using (public.es_admin() and (not public.teso_cuenta_ajena(cuenta_id)
         or (estado = 'clasificado' and tipo is distinct from 'personal')));
create policy teso_movimientos_escribir on public.teso_movimientos for all to authenticated
  using (public.es_admin() and not public.teso_cuenta_ajena(cuenta_id))
  with check (public.es_admin() and not public.teso_cuenta_ajena(cuenta_id));

drop policy if exists teso_importaciones_admin on public.teso_importaciones;
create policy teso_importaciones_admin on public.teso_importaciones for all to authenticated
  using (public.es_admin() and not public.teso_cuenta_ajena(cuenta_id))
  with check (public.es_admin() and not public.teso_cuenta_ajena(cuenta_id));
