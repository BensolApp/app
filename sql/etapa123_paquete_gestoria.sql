-- =============================================================================
-- etapa123_paquete_gestoria
--
-- QUÉ HACE (aditiva; no cambia nada de lo que ya existe):
--   1. Tabla public.paquetes_gestoria: registro del último paquete trimestral
--      generado por marca y trimestre (carpeta y Excel en Drive, nº de
--      facturas, PDF subidos, pendientes, totales, avisos). La escribe solo la
--      Edge Function `paquete-gestoria` (service role). Ver: solo ve_costes()
--      (admin y presupuestos). anon sin acceso; authenticated solo SELECT.
--   2. Función public.lanzar_paquete_gestoria(): llama a la Edge Function con
--      pg_net con la clave común de los cron (Vault `avisos_clave` = secreto
--      AVISOS_CLAVE de Edge Functions, cabecera x-clave). Sin secretos aquí.
--      Solo la ejecuta el cron (postgres): revocada a public/anon/authenticated.
--   3. Cron `paquete-gestoria`: día 5 de enero, abril, julio y octubre a las
--      04:15 UTC (06:15 en Madrid en abril/julio/octubre, 05:15 en enero).
--      La función, sin marca ni trimestre, hace el trimestre anterior de cada
--      marca que tenga DRIVE_CARPETA_GESTORIA configurada.
--
-- REQUIERE: nada nuevo en Vault (avisos_clave ya existe). Si faltara, el cron
--   no llama a nada y deja un aviso (NOTICE) en su log.
--
-- REVERTIR:
--   select cron.unschedule('paquete-gestoria');
--   drop function if exists public.lanzar_paquete_gestoria();
--   drop table if exists public.paquetes_gestoria;
-- =============================================================================

-- 1. Registro de paquetes -----------------------------------------------------
create table if not exists public.paquetes_gestoria (
  id            uuid primary key default gen_random_uuid(),
  marca         text not null check (marca in ('BENSOL', 'MARES')),
  trimestre     text not null check (trimestre ~ '^\d{4}-T[1-4]$'),
  carpeta_id    text,
  carpeta_url   text,
  excel_id      text,
  excel_url     text,
  n_facturas    integer not null default 0,
  n_pdfs_nuevos integer not null default 0,
  n_pendientes  integer not null default 0,
  base          numeric(12,2),
  iva           numeric(12,2),
  total         numeric(12,2),
  avisos        jsonb not null default '[]'::jsonb,
  incompleto    boolean not null default false,
  origen        text not null default 'app' check (origen in ('app', 'cron')),
  generado_por  uuid references public.empleados(id) on delete set null,
  generado_en   timestamptz not null default now(),
  creado_en     timestamptz not null default now(),
  unique (marca, trimestre)
);
comment on table public.paquetes_gestoria is
  'Último paquete trimestral para la gestoría por marca y trimestre. Lo escribe la Edge Function paquete-gestoria (etapa123).';

alter table public.paquetes_gestoria enable row level security;
revoke all on public.paquetes_gestoria from anon;
revoke all on public.paquetes_gestoria from authenticated;
grant select on public.paquetes_gestoria to authenticated;

drop policy if exists paquetes_gestoria_select on public.paquetes_gestoria;
create policy paquetes_gestoria_select on public.paquetes_gestoria
  for select to authenticated using (public.ve_costes());
-- Sin políticas de insert/update/delete: solo escribe el service role.

-- 2. Llamada a la Edge Function desde el cron --------------------------------
create or replace function public.lanzar_paquete_gestoria()
returns bigint
language plpgsql
security definer
set search_path = public
as $$
declare
  v_url   text;
  v_clave text;
begin
  v_url := 'https://qmlweijcckzdtnebhbdj.supabase.co/functions/v1/paquete-gestoria';
  select decrypted_secret into v_clave from vault.decrypted_secrets where name = 'avisos_clave';
  if coalesce(v_clave, '') = '' then
    raise notice 'paquete-gestoria: falta avisos_clave en Vault; no se llama a la función.';
    return null;
  end if;
  return net.http_post(
    url                  := v_url,
    headers              := jsonb_build_object('Content-Type', 'application/json', 'x-clave', v_clave),
    body                 := '{}'::jsonb,
    timeout_milliseconds := 150000
  );
end;
$$;
revoke all on function public.lanzar_paquete_gestoria() from public;
revoke all on function public.lanzar_paquete_gestoria() from anon;
revoke all on function public.lanzar_paquete_gestoria() from authenticated;

-- 3. Cron trimestral (pg_cron va en UTC) -------------------------------------
select cron.unschedule(jobid) from cron.job where jobname = 'paquete-gestoria';
select cron.schedule('paquete-gestoria', '15 4 5 1,4,7,10 *', $$select public.lanzar_paquete_gestoria();$$);
