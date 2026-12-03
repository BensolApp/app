-- etapa124_externos (antes etapa122_externos: renumerada porque la 122 ya se usó)
-- APLICADA el 03-12-2026. Aplicar con apply_migration tras revisar. Se puede aplicar antes
-- o después de publicar la web: sin la tabla, el parte sigue con la mano extra
-- escrita a mano de siempre.
--
-- Qué hace:
--   Tabla `externos`: fichas de trabajadores externos y subcontratas (nombre,
--   empresa y categoría fija). En el parte se eligen de una lista con búsqueda.
--   Las horas se siguen guardando en `partes.horas_externas` con la misma clave
--   de siempre, '<categoría>|<nombre>' (p. ej. 'oficial|Juan Pérez'): así la
--   economía de la obra (v_obra_economia) y las tarifas por categoría
--   (empleado_costes.externo) no cambian, y los partes antiguos en texto libre
--   se siguen leyendo igual.
--   - categoria: en minúsculas, como la clave de tarifas ('peon', 'oficial',
--     'electricista'…). Sin '|'.
--   - nombre único entre las fichas activas (sin distinguir mayúsculas): es lo
--     que une la ficha con sus horas.
--   - Dar de baja = activo false (no se borra: los partes antiguos la nombran).
-- Permisos: leen todos los usuarios con sesión menos colaborador (quien hace
-- partes necesita la lista); dan de alta y cambian Administración y encargado.
-- anon sin acceso.
--
-- Revertir:
--   drop table if exists public.externos;

create table if not exists public.externos (
  id         uuid primary key default gen_random_uuid(),
  nombre     text not null check (btrim(nombre) <> '' and position('|' in nombre) = 0),
  empresa    text,
  categoria  text not null check (categoria = lower(btrim(categoria)) and categoria <> '' and position('|' in categoria) = 0),
  activo     boolean not null default true,
  creado_en  timestamptz not null default now(),
  creado_por uuid references public.empleados(id) on delete set null
);
create unique index if not exists externos_nombre_activo_uq on public.externos (lower(btrim(nombre))) where activo;
comment on table public.externos is
  'Trabajadores externos y subcontratas. En partes.horas_externas cuentan con la clave <categoria>|<nombre> (etapa122).';

alter table public.externos enable row level security;
drop policy if exists externos_select on public.externos;
create policy externos_select on public.externos for select to authenticated
  using (public.rol_actual() is not null and not public.es_colaborador());
drop policy if exists externos_insert on public.externos;
create policy externos_insert on public.externos for insert to authenticated
  with check (public.es_jefe());
drop policy if exists externos_update on public.externos;
create policy externos_update on public.externos for update to authenticated
  using (public.es_jefe()) with check (public.es_jefe());
-- Sin delete: se dan de baja.
revoke all on public.externos from anon, public;
grant select, insert, update on public.externos to authenticated;
