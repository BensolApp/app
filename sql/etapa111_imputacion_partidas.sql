-- etapa111_imputacion_partidas
-- SIN APLICAR (rama imputacion-partidas). Aplicar con apply_migration tras revisar.
--
-- Qué hace:
--   1. obra_capitulos y obra_partidas: copia congelada del presupuesto de cada
--      obra (la carga Administración desde un Excel/CSV en la ficha de la obra).
--      `origen`: presupuesto | contradictorio | a_mano; `a_mano` marca las
--      partidas creadas a mano al reclasificar.
--   2. parte_reparto: a qué capítulo y partida se imputan las horas de un parte
--      (hasta 3 filas por parte). Partida opcional. Sin capítulo ni partida,
--      `texto_mano` guarda lo que escribió el operario («Sin clasificar») y
--      Administración lo reclasifica después.
--   3. partes.zona_ejecucion y partes.observaciones_trabajo (opcionales).
--      `partes.observaciones` ya existe y son las del cliente (paso de firma);
--      no se toca.
--
-- RLS (mismo patrón que obra_fases / parte_fases, etapa63):
--   - capítulos y partidas: los ve quien ve la obra; solo Administración escribe.
--   - reparto: lo ve quien ve el parte; lo crea quien puede crear el parte
--     (es_comercial() o parte_es_mio()); solo Administración modifica o borra.
--   - anon: nada.
--
-- Revertir:
--   drop table if exists public.parte_reparto;
--   drop table if exists public.obra_partidas;
--   drop table if exists public.obra_capitulos;
--   alter table public.partes drop column if exists zona_ejecucion,
--                             drop column if exists observaciones_trabajo;

-- 1. Presupuesto de la obra --------------------------------------------------
create table if not exists public.obra_capitulos (
  id         uuid primary key default gen_random_uuid(),
  obra_id    uuid not null references public.obras(id) on delete cascade,
  nombre     text not null check (length(trim(nombre)) > 0),
  orden      integer not null default 0,
  created_at timestamptz not null default now(),
  unique (obra_id, nombre)
);

create table if not exists public.obra_partidas (
  id          uuid primary key default gen_random_uuid(),
  obra_id     uuid not null references public.obras(id) on delete cascade,
  capitulo_id uuid not null references public.obra_capitulos(id) on delete cascade,
  codigo      text,
  resumen     text not null check (length(trim(resumen)) > 0),
  unidad      text,
  medicion    numeric(14,3),
  precio      numeric(14,2),
  origen      text not null default 'presupuesto'
              check (origen in ('presupuesto', 'contradictorio', 'a_mano')),
  a_mano      boolean not null default false,
  orden       integer not null default 0,
  created_at  timestamptz not null default now(),
  unique (obra_id, codigo)
);
create index if not exists obra_partidas_capitulo_idx on public.obra_partidas (capitulo_id);

-- 2. Reparto del parte -------------------------------------------------------
create table if not exists public.parte_reparto (
  id          uuid primary key default gen_random_uuid(),
  parte_id    uuid not null references public.partes(id) on delete cascade,
  capitulo_id uuid references public.obra_capitulos(id) on delete set null,
  partida_id  uuid references public.obra_partidas(id) on delete set null,
  texto_mano  text check (texto_mano is null or length(texto_mano) <= 120),
  horas       numeric(6,2) not null check (horas >= 0),
  created_at  timestamptz not null default now(),
  check (capitulo_id is not null or partida_id is not null or nullif(trim(texto_mano), '') is not null)
);
create index if not exists parte_reparto_parte_idx on public.parte_reparto (parte_id);
create index if not exists parte_reparto_partida_idx on public.parte_reparto (partida_id);

-- 3. Campos nuevos del parte -------------------------------------------------
alter table public.partes
  add column if not exists zona_ejecucion text check (zona_ejecucion is null or length(zona_ejecucion) <= 80),
  add column if not exists observaciones_trabajo text;

comment on column public.partes.zona_ejecucion is 'Zona de la obra donde se trabajó (Planta baja, Cubierta…). Opcional.';
comment on column public.partes.observaciones_trabajo is 'Observaciones internas del parte (no son las del cliente). Opcional.';

-- RLS ------------------------------------------------------------------------
alter table public.obra_capitulos enable row level security;
alter table public.obra_partidas  enable row level security;
alter table public.parte_reparto  enable row level security;

revoke all on public.obra_capitulos, public.obra_partidas, public.parte_reparto from anon;
grant select, insert, update, delete on public.obra_capitulos, public.obra_partidas, public.parte_reparto to authenticated;

create policy obra_capitulos_select on public.obra_capitulos for select to authenticated
  using (exists (select 1 from public.obras o where o.id = obra_capitulos.obra_id));
create policy obra_capitulos_insert on public.obra_capitulos for insert to authenticated with check (es_admin());
create policy obra_capitulos_update on public.obra_capitulos for update to authenticated using (es_admin()) with check (es_admin());
create policy obra_capitulos_delete on public.obra_capitulos for delete to authenticated using (es_admin());

create policy obra_partidas_select on public.obra_partidas for select to authenticated
  using (exists (select 1 from public.obras o where o.id = obra_partidas.obra_id));
create policy obra_partidas_insert on public.obra_partidas for insert to authenticated with check (es_admin());
create policy obra_partidas_update on public.obra_partidas for update to authenticated using (es_admin()) with check (es_admin());
create policy obra_partidas_delete on public.obra_partidas for delete to authenticated using (es_admin());

create policy parte_reparto_select on public.parte_reparto for select to authenticated
  using (exists (select 1 from public.partes p where p.id = parte_reparto.parte_id));
create policy parte_reparto_insert on public.parte_reparto for insert to authenticated
  with check (es_comercial() or parte_es_mio(parte_id));
create policy parte_reparto_update on public.parte_reparto for update to authenticated using (es_admin()) with check (es_admin());
create policy parte_reparto_delete on public.parte_reparto for delete to authenticated using (es_admin());
