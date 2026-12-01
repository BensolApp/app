-- =============================================================================
-- etapa118_presupuesto_iva
--
-- QUÉ HACE: el IVA deja de ser un 21 % fijo. Cada presupuesto guarda su tipo:
--   iva_pct  numeric, por defecto 21, solo 21, 10 o 0.
--            (10 %: reforma de vivienda; 0 %: inversión del sujeto pasivo,
--            exento…, con el motivo en iva_nota).
--   iva_nota text opcional: el motivo que sale en el PDF (obligatorio en la
--            app cuando el IVA es 0 %).
-- Los presupuestos que ya existen quedan con 21 (el default rellena las filas).
-- Aditivo: sin políticas nuevas; la RLS de presupuestos no cambia y anon no
-- gana ningún permiso nuevo. La web funciona antes y después de aplicarla
-- (sin la columna usa 21 y no rompe el guardado).
-- La Edge Function presupuesto-cliente (página de firma, correo y PDF firmado)
-- lee iva_pct con el cambio propuesto en supabase/functions/presupuesto-cliente.
--
-- CÓMO REVERTIR:
--   alter table public.presupuestos drop constraint if exists presupuestos_iva_pct_chk;
--   alter table public.presupuestos drop column if exists iva_nota;
--   alter table public.presupuestos drop column if exists iva_pct;
-- =============================================================================

alter table public.presupuestos
  add column if not exists iva_pct numeric not null default 21,
  add column if not exists iva_nota text;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'presupuestos_iva_pct_chk') then
    alter table public.presupuestos
      add constraint presupuestos_iva_pct_chk check (iva_pct in (21, 10, 0));
  end if;
end $$;

comment on column public.presupuestos.iva_pct is 'Tipo de IVA del presupuesto: 21, 10 o 0 (etapa118).';
comment on column public.presupuestos.iva_nota is 'Motivo del IVA reducido o 0 % (p. ej. inversión del sujeto pasivo); sale en el PDF (etapa118).';
