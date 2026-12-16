-- etapa177 · Firma en dos pasos de documentos laborales (MEM-014 §1, fase 0)
-- Qué hace: estado con check (pendiente_trabajador → pendiente_empresa → firmado; sin contrafirma → acusado;
--   anulado con motivo), columnas de la firma del trabajador (p1), contrafirma, PDF final y Drive;
--   tabla doc_acuses (solo inserción, desde la Edge con service_role); transiciones e inmutabilidad
--   por trigger (firmado/acusado/anulado: solo cambian drive_*); auditoría X8 (zz_auditar).
-- Permisos: documentos_laborales sigue con su RLS (admin o el propio + d11_marca); doc_acuses: lectura
--   admin o el propio + d11_marca; nadie escribe salvo service_role. anon sin privilegios.
-- Storage: el bucket laboral ya no tiene políticas de insert/update/delete para usuarios (comprobado 16-12).
-- Borrado: prohibido salvo purga de pruebas como postgres con set local bensol.purga_prueba = 'on'.
-- Bajada: aplicadas/down/etapa177_down.sql
-- Prueba previa: do $$ … raise exception 'OK_ROLLBACK' $$ (16-12-2026).

alter table public.documentos_laborales
  add column requiere_contrafirma boolean not null default false,
  add column nombre_archivo text,
  add column ruta_p1 text,
  add column sha256_p1 text,
  add column ruta_final text,
  add column sha256_final text,
  add column contrafirmado_en timestamptz,
  add column contrafirmado_por uuid references public.empleados(id) on delete restrict,
  add column contrafirmado_ip text,
  add column contrafirmado_ua text,
  add column drive_id text,
  add column drive_url text,
  add column drive_intentos int not null default 0,
  add column anulado_en timestamptz,
  add column anulado_motivo text;

-- estado era una columna generada (enviado/visto/firmado según fechas): pasa a ser un estado real con check.
-- Ninguna vista la usa (v_inicio_bandeja usa enviado_en/firmado_en). Tabla con 0 filas el 16-12.
alter table public.documentos_laborales drop column estado;
alter table public.documentos_laborales
  add column estado text not null default 'pendiente_trabajador',
  add constraint documentos_laborales_estado_check
    check (estado in ('pendiente_trabajador','pendiente_empresa','firmado','acusado','anulado')),
  add constraint documentos_laborales_anulado_check
    check ((estado = 'anulado') = (anulado_en is not null and coalesce(btrim(anulado_motivo), '') <> ''));
update public.documentos_laborales set estado = 'acusado' where firmado_en is not null;

create index documentos_laborales_estado_idx on public.documentos_laborales (estado) where estado = 'pendiente_empresa';

-- Transiciones e inmutabilidad
create or replace function private.documentos_laborales_estado()
 returns trigger language plpgsql security definer set search_path = ''
as $$
declare
  v_drive text[] := array['drive_id','drive_url','drive_intentos'];
  k text;
begin
  if tg_op = 'DELETE' then
    if current_user = 'postgres' and current_setting('bensol.purga_prueba', true) = 'on' then
      return old;
    end if;
    raise exception 'Los documentos laborales no se borran: anúlalo con motivo.';
  end if;

  if tg_op = 'INSERT' then
    if new.estado <> 'pendiente_trabajador' or new.firmado_en is not null or new.contrafirmado_en is not null then
      raise exception 'Un documento nuevo empieza pendiente del trabajador.';
    end if;
    return new;
  end if;

  -- UPDATE: una vez cerrado, solo cambian los datos de Drive
  if old.estado in ('firmado','acusado','anulado') then
    for k in select jsonb_object_keys(to_jsonb(new)) loop
      continue when k = any(v_drive);
      if (to_jsonb(old) -> k) is distinct from (to_jsonb(new) -> k) then
        raise exception 'Documento % cerrado (%): no se puede cambiar %.', old.id, old.estado, k;
      end if;
    end loop;
    return new;
  end if;

  -- Huellas, rutas y quién firmó no se reescriben
  if (old.sha256 is distinct from new.sha256) or (old.ruta is distinct from new.ruta)
     or (old.empleado_id is distinct from new.empleado_id) or (old.requiere_contrafirma is distinct from new.requiere_contrafirma)
     or (old.firmado_en is not null and old.firmado_en is distinct from new.firmado_en)
     or (old.sha256_p1 is not null and old.sha256_p1 is distinct from new.sha256_p1)
     or (old.ruta_p1 is not null and old.ruta_p1 is distinct from new.ruta_p1) then
    raise exception 'No se puede reescribir la huella, la ruta ni la firma del documento %.', old.id;
  end if;

  if new.estado is distinct from old.estado then
    if old.estado = 'pendiente_trabajador' and new.estado = 'pendiente_empresa' then
      if not new.requiere_contrafirma or new.firmado_en is null or new.ruta_p1 is null or new.sha256_p1 is null then
        raise exception 'Para pasar a pendiente de la empresa falta la firma del trabajador.';
      end if;
    elsif old.estado = 'pendiente_trabajador' and new.estado = 'acusado' then
      if new.requiere_contrafirma or new.firmado_en is null or new.acuse_ruta is null then
        raise exception 'Para acusar recibo falta el acuse firmado (o el documento requiere contrafirma).';
      end if;
    elsif old.estado = 'pendiente_empresa' and new.estado = 'firmado' then
      if new.contrafirmado_en is null or new.contrafirmado_por is null or new.ruta_final is null or new.sha256_final is null then
        raise exception 'Para firmar falta la contrafirma de la empresa.';
      end if;
    elsif old.estado in ('pendiente_trabajador','pendiente_empresa') and new.estado = 'anulado' then
      null; -- el check exige fecha y motivo
    else
      raise exception 'Cambio de estado no permitido: % → %.', old.estado, new.estado;
    end if;
  elsif new.contrafirmado_en is not null or new.ruta_final is not null then
    raise exception 'La contrafirma solo se registra al pasar a firmado.';
  end if;
  return new;
end $$;
revoke all on function private.documentos_laborales_estado() from public, anon, authenticated;

create trigger aa_documentos_laborales_estado
  before insert or update or delete on public.documentos_laborales
  for each row execute function private.documentos_laborales_estado();

create trigger zz_auditar after insert or update or delete on public.documentos_laborales
  for each row execute function private.auditar('IUD', 'firma_ip,firma_ua,contrafirmado_ip,contrafirmado_ua', '');

-- Registro de entregas y firmas (solo inserción)
create table public.doc_acuses (
  id bigint generated always as identity primary key,
  documento_id uuid not null references public.documentos_laborales(id) on delete restrict,
  empleado_id uuid not null references public.empleados(id) on delete restrict,   -- titular del documento
  actor_id uuid references public.empleados(id) on delete restrict,               -- quien actúa (null = sistema)
  evento text not null check (evento in ('enviado','visto','firmado_trabajador','contrafirmado','descargado','drive','anulado')),
  detalle text,
  sha256 text,
  ip text,
  ua text,
  en timestamptz not null default now()
);
create index doc_acuses_doc_idx on public.doc_acuses (documento_id, en);
alter table public.doc_acuses enable row level security;
revoke all on public.doc_acuses from public, anon, authenticated;
grant select on public.doc_acuses to authenticated;
create policy doc_acuses_select on public.doc_acuses for select to authenticated
  using (public.es_admin() or empleado_id = public.empleado_id_actual());
create policy d11_marca on public.doc_acuses as restrictive for all to authenticated
  using (private.marca_empleado(empleado_id) = any ((select private.marcas_usuario())::text[]))
  with check (private.marca_empleado(empleado_id) = any ((select private.marcas_usuario())::text[]));

create or replace function private.doc_acuses_inmutable()
 returns trigger language plpgsql set search_path = ''
as $$
begin
  if current_user = 'postgres' and current_setting('bensol.purga_prueba', true) = 'on' then
    return case when tg_op = 'DELETE' then old else new end;
  end if;
  raise exception 'El registro de acuses no se cambia ni se borra.';
end $$;
revoke all on function private.doc_acuses_inmutable() from public, anon, authenticated;
create trigger doc_acuses_inmutable before update or delete on public.doc_acuses
  for each row execute function private.doc_acuses_inmutable();

-- Reintento de subida a Drive de los firmados (la Edge sube; si falla, el cron insiste hasta 20 veces)
select cron.schedule('firmas-drive-reintento', '17 * * * *', $c$
  select net.http_post(
    url := 'https://qmlweijcckzdtnebhbdj.supabase.co/functions/v1/firmas-laborales',
    headers := jsonb_build_object('Content-Type', 'application/json',
      'x-clave', (select decrypted_secret from vault.decrypted_secrets where name = 'avisos_clave')),
    body := '{"accion":"drive_reintentar"}'::jsonb, timeout_milliseconds := 120000)
  where exists (select 1 from public.documentos_laborales
                 where estado = 'firmado' and drive_id is null and drive_intentos < 20)
$c$);
