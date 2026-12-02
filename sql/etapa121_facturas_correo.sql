-- =============================================================================
-- etapa121_facturas_correo
--
-- QUÉ HACE (aditiva, no cambia nada existente):
--   1. `facturas_recibidas`: columnas nuevas `origen` ('app' | 'correo',
--      por defecto 'app'), `gmail_msg_id`, `correo_de`, `correo_asunto`.
--      Las rellena la Edge Function `factura-recibida` cuando la llama
--      `facturas-correo`. Las filas existentes quedan con origen 'app'.
--   2. Tabla `facturas_correo_procesados`: un registro por adjunto PDF leído de
--      cada buzón (y uno con parte '*' por mensaje terminado). Es la
--      idempotencia de la importación: un adjunto ya importado, omitido o
--      descartado después no se vuelve a importar. Guarda la huella SHA-256
--      del PDF para omitir el mismo PDF llegado a otro buzón.
--      RLS: solo lee quien ve costes (ve_costes()); escribe solo la Edge
--      Function con service role. `anon` no recibe nada.
--   3. `ajustes`: valores por defecto de la consulta de Gmail
--      (`facturas_correo_query`) y de las direcciones a excluir
--      (`facturas_correo_excluir`, vacía; p. ej. la de la gestoría, separadas
--      por comas). No pisa valores ya puestos.
--   4. pg_cron `facturas-correo`: 06:10 y 06:40 UTC todos los días (07:10 y
--      07:40 en Madrid en invierno, 08:10 y 08:40 en verano). Llama a la
--      función con pg_net; la URL y la clave se leen de Vault
--      (`facturas_correo_url`, `facturas_correo_clave`). Si no están en Vault
--      no hace nada. Aquí NO se escribe ningún secreto.
--
-- REQUIERE ANTES (pasos manuales, una vez):
--   select vault.create_secret('https://<proyecto>.supabase.co/functions/v1/facturas-correo', 'facturas_correo_url');
--   select vault.create_secret('<la misma clave que el secreto CRON_SECRET>', 'facturas_correo_clave');
--
-- CÓMO REVERTIR:
--   select cron.unschedule('facturas-correo');
--   drop table if exists public.facturas_correo_procesados;
--   alter table public.facturas_recibidas
--     drop column if exists origen, drop column if exists gmail_msg_id,
--     drop column if exists correo_de, drop column if exists correo_asunto;
--   delete from public.ajustes where clave in ('facturas_correo_query', 'facturas_correo_excluir');
--   (y en Vault: delete from vault.secrets where name in ('facturas_correo_url', 'facturas_correo_clave');)
-- =============================================================================

-- 1. origen de la factura ------------------------------------------------------
alter table public.facturas_recibidas
  add column if not exists origen        text not null default 'app',
  add column if not exists gmail_msg_id  text,
  add column if not exists correo_de     text,
  add column if not exists correo_asunto text;

do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'facturas_recibidas_origen_chk') then
    alter table public.facturas_recibidas
      add constraint facturas_recibidas_origen_chk check (origen in ('app', 'correo'));
  end if;
end $$;

comment on column public.facturas_recibidas.origen is
  'app = subida desde la app; correo = importada de Gmail por facturas-correo (etapa121).';

-- 2. idempotencia de la importación -------------------------------------------
create table if not exists public.facturas_correo_procesados (
  marca          text not null default 'BENSOL' check (marca in ('BENSOL', 'MARES')),
  buzon          text not null,                -- cuenta de Gmail que autorizó el token
  gmail_msg_id   text not null,
  parte          text not null,                -- '<partId>|<nombre>' o '*' = mensaje terminado
  nombre         text,
  correo_de      text,
  correo_asunto  text,
  sha256         text,                         -- huella del PDF
  resultado      text not null default 'en_curso'
                 check (resultado in ('en_curso', 'ok', 'omitido', 'error')),
  detalle        text,
  intentos       integer not null default 0,
  factura_id     uuid references public.facturas_recibidas(id) on delete set null,
  procesado_en   timestamptz not null default now(),
  primary key (marca, buzon, gmail_msg_id, parte)
);

comment on table public.facturas_correo_procesados is
  'Adjuntos de Gmail ya procesados por facturas-correo (etapa121). Solo la Edge Function escribe.';

create index if not exists facturas_correo_procesados_sha_idx
  on public.facturas_correo_procesados (marca, sha256) where sha256 is not null;
create index if not exists facturas_correo_procesados_factura_idx
  on public.facturas_correo_procesados (factura_id);

alter table public.facturas_correo_procesados enable row level security;
revoke all on public.facturas_correo_procesados from anon, authenticated;
grant select on public.facturas_correo_procesados to authenticated;

drop policy if exists facturas_correo_procesados_select on public.facturas_correo_procesados;
create policy facturas_correo_procesados_select on public.facturas_correo_procesados
  for select to authenticated
  using (ve_costes());

-- 3. ajustes por defecto ------------------------------------------------------
insert into public.ajustes (clave, valor) values
  ('facturas_correo_query', 'has:attachment filename:pdf (factura OR fra OR invoice) -in:sent'),
  ('facturas_correo_excluir', '')
on conflict (clave) do nothing;

-- 4. cron diario --------------------------------------------------------------
select cron.schedule('facturas-correo', '10,40 6 * * *', $cron$
  select net.http_post(
    url     := (select decrypted_secret from vault.decrypted_secrets where name = 'facturas_correo_url'),
    headers := jsonb_build_object('Content-Type', 'application/json',
                 'x-clave', (select decrypted_secret from vault.decrypted_secrets where name = 'facturas_correo_clave')),
    body    := '{"max": 10}'::jsonb,
    timeout_milliseconds := 150000)
  where exists (select 1 from vault.decrypted_secrets where name = 'facturas_correo_url')
    and exists (select 1 from vault.decrypted_secrets where name = 'facturas_correo_clave');
$cron$);
