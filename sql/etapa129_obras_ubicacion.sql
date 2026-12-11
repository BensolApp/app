-- etapa129_obras_ubicacion
-- SIN APLICAR (rama claude/fichaje-geo-firmas). Aplicar ANTES que la 130 y 131.
-- (La 128 queda reservada para facturas_imap, ver CLAUDE.md.)
--
-- Qué hace: cada obra tiene un punto (lat, lng) y un radio en metros (por
-- defecto 100) con el que se comprueba el fichaje (etapa130).
--   · geo_origen: 'auto' (lo puso la función obra-geocodificar desde la
--     dirección) o 'manual' (Administración movió el punto en el mapa). Una
--     obra 'manual' no se vuelve a geocodificar sola.
--   · Si cambia la dirección o la población de una obra 'auto', el punto se
--     borra para que la app lo vuelva a pedir a obra-geocodificar.
--   · Solo Administración cambia lat/lng/radio_m desde la app. La función
--     obra-geocodificar escribe con service_role (auth.uid() nulo), y solo
--     cuando la obra no es 'manual'.
--
-- RLS: no cambia. obras_update sigue igual; el trigger obras_geo_guardia es
-- quien protege las columnas nuevas. Nada nuevo para anon.
--
-- Revertir:
--   drop trigger if exists obras_geo_guardia on public.obras;
--   drop function if exists public.obras_geo_guardia();
--   alter table public.obras drop column if exists lat, drop column if exists lng,
--     drop column if exists radio_m, drop column if exists geo_origen,
--     drop column if exists geo_actualizado_en;

begin;

alter table public.obras add column if not exists lat double precision;
alter table public.obras add column if not exists lng double precision;
alter table public.obras add column if not exists radio_m int not null default 100;
alter table public.obras add column if not exists geo_origen text;
alter table public.obras add column if not exists geo_actualizado_en timestamptz;

do $$ begin
  alter table public.obras add constraint obras_lat_ok check (lat is null or lat between -90 and 90);
  alter table public.obras add constraint obras_lng_ok check (lng is null or lng between -180 and 180);
  alter table public.obras add constraint obras_latlng_juntas check ((lat is null) = (lng is null));
  alter table public.obras add constraint obras_radio_ok check (radio_m between 20 and 5000);
  alter table public.obras add constraint obras_geo_origen_ok check (geo_origen is null or geo_origen in ('auto', 'manual'));
exception when duplicate_object then null; end $$;

comment on column public.obras.radio_m is 'Radio en metros para dar por bueno un fichaje (etapa129, por defecto 100).';
comment on column public.obras.geo_origen is 'auto = geocodificada desde la dirección; manual = punto puesto por Administración.';

create or replace function public.obras_geo_guardia()
returns trigger
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
begin
  -- Ubicación: solo Administración desde la app; service_role (sin auth.uid()) también.
  if (new.lat, new.lng, new.radio_m, new.geo_origen) is distinct from (old.lat, old.lng, old.radio_m, old.geo_origen) then
    if auth.uid() is not null and not public.es_admin() then
      raise exception 'Solo Administración cambia la ubicación de la obra.' using errcode = '42501';
    end if;
    -- El servicio de geocodificación nunca pisa un punto manual.
    if auth.uid() is null and old.geo_origen = 'manual' and new.geo_origen is distinct from 'manual' then
      new.lat := old.lat; new.lng := old.lng; new.geo_origen := old.geo_origen;
    end if;
    if (new.lat, new.lng) is distinct from (old.lat, old.lng) then
      new.geo_actualizado_en := now();
    end if;
  end if;

  -- Cambió la dirección de una obra geocodificada sola: el punto ya no vale.
  if (new.direccion, new.poblacion) is distinct from (old.direccion, old.poblacion)
     and coalesce(old.geo_origen, 'auto') = 'auto'
     and (new.lat, new.lng) is not distinct from (old.lat, old.lng) then
    new.lat := null; new.lng := null; new.geo_origen := null; new.geo_actualizado_en := now();
  end if;
  return new;
end $$;

drop trigger if exists obras_geo_guardia on public.obras;
create trigger obras_geo_guardia before update on public.obras
  for each row execute function public.obras_geo_guardia();

-- En el alta, un usuario que no es Administración no puede traer coordenadas.
create or replace function public.obras_geo_alta()
returns trigger
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
begin
  if auth.uid() is not null and not public.es_admin() then
    new.lat := null; new.lng := null; new.geo_origen := null; new.radio_m := 100;
  end if;
  return new;
end $$;

drop trigger if exists obras_geo_alta on public.obras;
create trigger obras_geo_alta before insert on public.obras
  for each row execute function public.obras_geo_alta();

commit;
