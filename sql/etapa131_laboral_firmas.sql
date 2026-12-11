-- etapa131_laboral_firmas
-- SIN APLICAR (rama claude/fichaje-geo-firmas). Independiente de la 129/130.
--
-- Qué hace:
--   1. Bucket privado `laboral` (contratos, nóminas, acuses y la comunicación de
--      geolocalización firmada). Ruta: <empleado_id>/<...>. Cada empleado ve
--      solo su carpeta; Administración, todas. Encargados NO (a diferencia del
--      bucket `documentos`, que es_jefe() ve entero). Todo lo escribe la
--      función firmas-laborales (service_role), que comprueba el rol.
--      Nadie borra ni sobrescribe desde la app.
--   2. geo_avisos_firmas: registro de la comunicación informativa de
--      geolocalización (art. 90 LOPDGDD) firmada: versión del texto, hash del
--      texto y del PDF, fecha y hora, IP y navegador. Si cambia la versión, la
--      app vuelve a pedir la firma (no bloquea el fichaje).
--   3. documentos_laborales: documento que Administración envía a un empleado
--      (contrato, nómina, otro) con su hash; fecha en que lo abre (visto_en) y
--      en que firma el acuse de recibo (firmado_en, acuse PDF + hash, IP, UA).
--      Estado = enviado / visto / firmado (columna calculada).
--      Se usa una tabla NUEVA y no `documentos` porque esa la ven los
--      encargados (es_jefe), la usa Make y su estructura es la de planillas.
--
-- RLS: lectura propia o Administración; escrituras solo Administración (alta)
-- o funciones security definer / service_role. anon: nada.
--
-- Revertir (si no hay datos que conservar; si los hay, NO borrar: son registros legales):
--   drop table if exists public.documentos_laborales; drop table if exists public.geo_avisos_firmas;
--   drop policy laboral_select on storage.objects; delete from storage.buckets where id='laboral';

begin;

-- 1 · bucket ------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('laboral', 'laboral', false, 15728640, array['application/pdf'])
on conflict (id) do nothing;

drop policy if exists laboral_select on storage.objects;
create policy laboral_select on storage.objects for select to authenticated
  using (bucket_id = 'laboral'
         and (public.es_admin() or (storage.foldername(name))[1] = public.empleado_id_actual()::text));

-- Sin políticas de insert, update ni delete: todo lo escribe la función
-- firmas-laborales (service_role); nada se sobrescribe ni se borra desde la app.

-- 2 · comunicación de geolocalización firmada ---------------------------------------
create table if not exists public.geo_avisos_firmas (
  id            uuid primary key default gen_random_uuid(),
  empleado_id   uuid not null references public.empleados(id) on delete restrict,
  version       text not null,                 -- p. ej. 'BEN-RRHH-FO-001 R00'
  texto_sha256  text not null,                 -- hash del texto mostrado
  pdf_ruta      text not null,                 -- laboral/<empleado_id>/geo/...
  pdf_sha256    text not null,
  firmado_en    timestamptz not null default now(),
  ip            text,
  user_agent    text,
  creado_por    uuid                           -- auth.uid() de quien firmó
);
create index if not exists geo_avisos_firmas_emp_idx on public.geo_avisos_firmas (empleado_id, version);
alter table public.geo_avisos_firmas enable row level security;
drop policy if exists geo_avisos_firmas_select on public.geo_avisos_firmas;
create policy geo_avisos_firmas_select on public.geo_avisos_firmas for select to authenticated
  using (public.es_admin() or empleado_id = public.empleado_id_actual());
revoke all on public.geo_avisos_firmas from anon;
revoke insert, update, delete, truncate on public.geo_avisos_firmas from authenticated;

-- 3 · documentos laborales ------------------------------------------------------------
create table if not exists public.documentos_laborales (
  id             uuid primary key default gen_random_uuid(),
  empleado_id    uuid not null references public.empleados(id) on delete restrict,
  tipo           text not null check (tipo in ('contrato', 'nomina', 'otro')),
  titulo         text not null,
  periodo        text,                          -- nóminas: AAAA-MM
  ruta           text not null unique,          -- laboral/<empleado_id>/docs/<id>.pdf
  bytes          int,
  sha256         text not null,                 -- del PDF original (lo calcula el servidor)
  subido_por     uuid references public.empleados(id) on delete set null,
  enviado_en     timestamptz not null default now(),
  aviso_correo_en timestamptz,
  visto_en       timestamptz,
  firmado_en     timestamptz,
  acuse_ruta     text,
  acuse_sha256   text,
  firma_ip       text,
  firma_ua       text,
  estado         text generated always as (
                   case when firmado_en is not null then 'firmado'
                        when visto_en is not null then 'visto' else 'enviado' end) stored
);
create index if not exists documentos_laborales_emp_idx on public.documentos_laborales (empleado_id, enviado_en desc);
alter table public.documentos_laborales enable row level security;
drop policy if exists documentos_laborales_select on public.documentos_laborales;
create policy documentos_laborales_select on public.documentos_laborales for select to authenticated
  using (public.es_admin() or empleado_id = public.empleado_id_actual());
-- El alta la hace la función firmas-laborales (calcula el hash): sin insert/update/delete directos.
revoke all on public.documentos_laborales from anon;
revoke insert, update, delete, truncate on public.documentos_laborales from authenticated;

-- visto_en (primera apertura) lo pone firmas-laborales al dar el enlace firmado.

commit;
