-- etapa178 · «Mi documentación» (MEM-014 §2; tipos y conservación de MEM-003)
-- Qué hace: amplía los tipos de documentos_laborales (MEM-003), añade periodo_mes, origen, padre_id,
--   retencion_hasta (por tipo, en el alta) y requiere_firma; nuevo estado «entregado» para lo que no
--   se firma (cerrado e inmutable desde el alta); índice (empleado_id, tipo, periodo_mes desc).
--   Quita la política laboral_select del bucket: el PDF solo se entrega por la Edge (doc_url, 120 s,
--   registrado en doc_acuses). Ningún front lee el bucket directamente (comprobado 16-12).
-- Permisos: sin cambios en la RLS de la tabla (admin o el propio + d11_marca). anon sin privilegios.
-- Bajada: aplicadas/down/etapa178_down.sql
-- Prueba previa: do $$ … raise exception 'OK_ROLLBACK' $$ (16-12-2026).

alter table public.documentos_laborales drop constraint documentos_laborales_tipo_check;
alter table public.documentos_laborales
  add constraint documentos_laborales_tipo_check check (tipo in (
    'contrato','prorroga','nomina','finiquito','despido','sancion','alta_ss','baja_ss','variacion_ss',
    'certificado_empresa','rgpd','consentimiento_imagen','consentimiento_gps','epi','autorizacion_equipo',
    'formacion_prl','informacion_prl','aviso_gps','otro')),
  add column periodo_mes date check (periodo_mes is null or periodo_mes = date_trunc('month', periodo_mes)::date),
  add column origen text not null default 'manual' check (origen in ('manual','gestoria','alta','sistema')),
  add column padre_id uuid references public.documentos_laborales(id) on delete restrict,
  add column retencion_hasta date,
  add column requiere_firma boolean not null default true;

alter table public.documentos_laborales drop constraint documentos_laborales_estado_check;
alter table public.documentos_laborales add constraint documentos_laborales_estado_check
  check (estado in ('pendiente_trabajador','pendiente_empresa','firmado','acusado','entregado','anulado'));
alter table public.documentos_laborales add constraint documentos_laborales_firma_check
  check (requiere_firma or not requiere_contrafirma);

create index documentos_laborales_mis_docs_idx on public.documentos_laborales (empleado_id, tipo, periodo_mes desc);

-- Conservación (MEM-003 §3 bis): plazos fijos en el alta; los que dependen del fin de la relación
-- quedan en null (= no se borra; revisión manual).
create or replace function private.documentos_laborales_alta()
 returns trigger language plpgsql set search_path = ''
as $$
begin
  if new.retencion_hasta is null and new.tipo in ('nomina','alta_ss','baja_ss','variacion_ss') then
    new.retencion_hasta := (coalesce(new.periodo_mes, new.enviado_en::date, current_date) + interval '4 years')::date;
  end if;
  if not new.requiere_firma then
    new.requiere_contrafirma := false;
    new.estado := 'entregado';
  end if;
  return new;
end $$;
revoke all on function private.documentos_laborales_alta() from public, anon, authenticated;
create trigger a0_documentos_laborales_alta before insert on public.documentos_laborales
  for each row execute function private.documentos_laborales_alta();

-- Estados: «entregado» es válido en el alta (sin firma) y queda cerrado como firmado/acusado.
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
    if not (new.estado = 'pendiente_trabajador' or (new.estado = 'entregado' and not new.requiere_firma))
       or new.firmado_en is not null or new.contrafirmado_en is not null then
      raise exception 'Un documento nuevo empieza pendiente del trabajador (o entregado si no se firma).';
    end if;
    return new;
  end if;

  if old.estado in ('firmado','acusado','entregado','anulado') then
    for k in select jsonb_object_keys(to_jsonb(new)) loop
      continue when k = any(v_drive);
      continue when old.estado = 'entregado' and k = 'visto_en' and old.visto_en is null;
      if (to_jsonb(old) -> k) is distinct from (to_jsonb(new) -> k) then
        raise exception 'Documento % cerrado (%): no se puede cambiar %.', old.id, old.estado, k;
      end if;
    end loop;
    return new;
  end if;

  if (old.sha256 is distinct from new.sha256) or (old.ruta is distinct from new.ruta)
     or (old.empleado_id is distinct from new.empleado_id) or (old.requiere_contrafirma is distinct from new.requiere_contrafirma)
     or (old.requiere_firma is distinct from new.requiere_firma)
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
      null;
    else
      raise exception 'Cambio de estado no permitido: % → %.', old.estado, new.estado;
    end if;
  elsif new.contrafirmado_en is not null or new.ruta_final is not null then
    raise exception 'La contrafirma solo se registra al pasar a firmado.';
  end if;
  return new;
end $$;
revoke all on function private.documentos_laborales_estado() from public, anon, authenticated;

-- El PDF solo sale por la Edge (doc_url): nadie lee el bucket directamente.
drop policy laboral_select on storage.objects;
