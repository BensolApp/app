-- etapa212_parte_drive_repaso (S8 · MEM-021)
-- Qué hace: repaso nocturno de las copias de partes en Drive.
--   - public.parte_drive_repaso: registro de cada intento (parte, ok, archivo o error, bytes, ms).
--     RLS activa; solo Administración lee; nadie escribe desde la app (lo hace la Edge con service_role).
--   - public.partes_sin_drive(p_max): partes sin drive_id, no anulados, de obras BENSOL, que no
--     llevan 3 fallos o más en el registro; los más antiguos primero. Solo service_role.
--   - cron `parte-drive-repaso` a las 03:07 hora de Madrid en invierno (02:07 UTC): llama a la Edge
--     parte-drive v9 con x-clave (Vault avisos_clave) y {"repaso": true, "max": 5}. Solo si hay pendientes.
-- Marès: sus partes no entran (la carpeta de partes de Drive es de BENSOL).
-- Bajada: etapa212_parte_drive_repaso_down.sql
create table if not exists public.parte_drive_repaso (
  id bigint generated always as identity primary key,
  en timestamptz not null default now(),
  parte_id uuid not null,
  ok boolean not null,
  archivo text,
  error text,
  bytes integer,
  ms integer
);
create index if not exists parte_drive_repaso_parte_idx on public.parte_drive_repaso (parte_id, en desc);
alter table public.parte_drive_repaso enable row level security;
revoke all on public.parte_drive_repaso from anon, authenticated;
grant select on public.parte_drive_repaso to authenticated;
drop policy if exists parte_drive_repaso_admin on public.parte_drive_repaso;
create policy parte_drive_repaso_admin on public.parte_drive_repaso for select to authenticated using (public.es_admin());
comment on table public.parte_drive_repaso is 'Registro del repaso nocturno de copias de partes en Drive (etapa212).';

create or replace function public.partes_sin_drive(p_max int default 5)
returns table (parte_id uuid, fecha date, fallos int)
language sql stable security definer set search_path = public
as $$
  select p.id, p.fecha,
         (select count(*)::int from public.parte_drive_repaso r where r.parte_id = p.id and not r.ok)
    from public.partes p
   where p.drive_id is null and coalesce(p.estado, '') <> 'anulado'
     and private.marca_obra(p.obra_id) = 'BENSOL'
     and (select count(*) from public.parte_drive_repaso r where r.parte_id = p.id and not r.ok) < 3
   order by p.creado_en
   limit greatest(1, least(coalesce(p_max, 5), 1000));
$$;
revoke all on function public.partes_sin_drive(int) from public, anon, authenticated;
grant execute on function public.partes_sin_drive(int) to service_role;

select cron.unschedule('parte-drive-repaso') where exists (select 1 from cron.job where jobname = 'parte-drive-repaso');
select cron.schedule('parte-drive-repaso', '7 2 * * *', $c$
  select net.http_post(
    url     := 'https://qmlweijcckzdtnebhbdj.supabase.co/functions/v1/parte-drive',
    headers := jsonb_build_object('Content-Type', 'application/json',
                 'x-clave', (select decrypted_secret from vault.decrypted_secrets where name = 'avisos_clave')),
    body    := '{"repaso": true, "max": 5}'::jsonb,
    timeout_milliseconds := 150000)
  where exists (select 1 from public.partes_sin_drive(1));
$c$);
