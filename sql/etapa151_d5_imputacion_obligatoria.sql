-- etapa151_d5_imputacion_obligatoria (BEN-SIS-MEM-002 · D5, E9). Completa etapa150_d5_imputacion_pgc_terceros
-- (ya aplicada: columna imputacion, check NOT VALID teso_gasto_lineas_obra_o_general, función y trigger
-- teso_linea_cuenta_pgc). No duplica ni revierte nada de ella.
-- Qué hace (aditiva; no toca filas existentes):
--   teso_gasto_lineas: + motivo_general. Check nuevo NOT VALID teso_gasto_lineas_general_chk: si es
--     «Estructura / general», sin obra y con motivo (>= 3 letras). Junto con obra_o_general (etapa150) =
--     cada línea nueva o editada tiene obra, o es general con motivo. Las 59 líneas «general» antiguas sin
--     motivo no rompen; se piden al editarlas. Validar cuando la cola «Sin obra» esté limpia.
--   teso_linea_cuenta_pgc(): misma función y trigger de etapa150; solo añade 629 si la categoría no tiene mapeo.
--   facturas_recibidas (solo BENSOL): imputacion, motivo_general y categoria. Al pasar de
--     «pendiente de revisión» a revisada (o al cambiar la obra o la imputación) son obligatorias.
--     Las de Marès no se tocan (otra empresa, otra app).
-- Permisos: no cambia RLS (teso_gasto_lineas solo es_admin(); facturas_recibidas como estaba). anon sin acceso.
-- Verificación: 0 líneas nuevas sin obra ni general; 0 líneas nuevas sin cuenta_pgc;
--   cuando la cola esté a 0: alter table public.teso_gasto_lineas add column if not exists motivo_general text;
alter table public.teso_gasto_lineas
  add constraint teso_gasto_lineas_general_chk check (
    imputacion <> 'general' or (obra_id is null and length(btrim(coalesce(motivo_general, ''))) >= 3)) not valid;

create or replace function public.teso_linea_cuenta_pgc() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.cuenta_pgc is null or btrim(new.cuenta_pgc) = '' then
    new.cuenta_pgc := coalesce((select m.cuenta_pgc from public.teso_pgc_mapeo m where m.categoria = new.categoria), '629');
  end if;
  return new;
end $$;
revoke execute on function public.teso_linea_cuenta_pgc() from public, anon;

alter table public.facturas_recibidas drop column if exists imputacion, drop column if exists motivo_general, drop column if exists categoria;
--   alter table public.teso_gasto_lineas drop constraint if exists teso_gasto_lineas_general_chk, drop column if exists motivo_general;
--   create or replace function public.teso_linea_cuenta_pgc() returns trigger language plpgsql set search_path = '' as $$
--   begin
--     if new.cuenta_pgc is null or new.cuenta_pgc = '' then
--       select m.cuenta_pgc into new.cuenta_pgc from public.teso_pgc_mapeo m where m.categoria = new.categoria;
--     end if;
--     return new;
--   end $$;

alter table public.teso_gasto_lineas validate constraint teso_gasto_lineas_imputada_chk;
-- DOWN:
--   drop trigger if exists trg_facturas_recibidas_imputacion on public.facturas_recibidas;
--   drop function if exists public.facturas_recibidas_imputacion();
--   alter table public.facturas_recibidas drop column if exists imputacion, drop column if exists motivo_general, drop column if exists categoria;
--   drop trigger if exists trg_teso_linea_cuenta_pgc on public.teso_gasto_lineas;
--   drop function if exists public.teso_linea_cuenta_pgc();
--   alter table public.teso_gasto_lineas drop constraint if exists teso_gasto_lineas_imputada_chk,
--     drop column if exists imputacion, drop column if exists motivo_general;

alter table public.teso_gasto_lineas
  add column if not exists imputacion text not null default 'obra' check (imputacion in ('obra', 'general')),
  add column if not exists motivo_general text;
alter table public.teso_gasto_lineas
  add constraint teso_gasto_lineas_imputada_chk check (
    case when imputacion = 'general' then obra_id is null and length(btrim(coalesce(motivo_general, ''))) >= 3
         else obra_id is not null end) not valid;

create or replace function public.teso_linea_cuenta_pgc() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  if new.cuenta_pgc is null or btrim(new.cuenta_pgc) = '' then
    new.cuenta_pgc := coalesce((select m.cuenta_pgc from public.teso_pgc_mapeo m where m.categoria = new.categoria), '629');
  end if;
  return new;
end $$;
revoke all on function public.teso_linea_cuenta_pgc() from public, anon;
create trigger trg_teso_linea_cuenta_pgc before insert or update of categoria, cuenta_pgc
  on public.teso_gasto_lineas for each row execute function public.teso_linea_cuenta_pgc();

alter table public.facturas_recibidas
  add column if not exists imputacion text check (imputacion in ('obra', 'general')),
  add column if not exists motivo_general text,
  add column if not exists categoria text check (categoria in ('material','subcontrata','mano_obra','transporte','maquinaria','general','otro','servicios_profesionales','seguros','suministros'));

create or replace function public.facturas_recibidas_imputacion() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  if new.marca <> 'BENSOL' or new.estado = 'pendiente_revision' then return new; end if;
  if new.estado is not distinct from old.estado and new.obra_id is not distinct from old.obra_id
     and new.imputacion is not distinct from old.imputacion and new.categoria is not distinct from old.categoria
     and new.motivo_general is not distinct from old.motivo_general then
    return new;   -- p. ej. solo cambian los datos de Drive: no se exige nada a las antiguas
  end if;
  if new.categoria is null then
    raise exception 'Falta la categoría del gasto de la factura.' using errcode = '23514';
  end if;
  if coalesce(new.imputacion, 'obra') = 'obra' and new.obra_id is null then
    raise exception 'Elige la obra de la factura o «Estructura / general» con el motivo.' using errcode = '23514';
  end if;
  if new.imputacion = 'general' and length(btrim(coalesce(new.motivo_general, ''))) < 3 then
    raise exception 'Escribe el motivo de imputarla a «Estructura / general».' using errcode = '23514';
  end if;
  return new;
end $$;
revoke all on function public.facturas_recibidas_imputacion() from public, anon;
create trigger trg_facturas_recibidas_imputacion before update of estado, obra_id, imputacion, categoria, motivo_general
  on public.facturas_recibidas for each row execute function public.facturas_recibidas_imputacion();
