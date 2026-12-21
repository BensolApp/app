-- etapa193_crm_mares_prueba
-- Prueba de etapa193_crm_mares.sql en una transacción que nunca se confirma: aplica la subida (copia literal), prueba
-- A1 (alta web, dedupe por teléfono/email, BENSOL fuera), etapas y plazo, código correlativo, D11, auditoría, anon,
-- Administración en MARES (ve, escribe y KPI) y un usuario BENSOL sin acceso; después aplica la bajada y comprueba
-- que no queda nada. Usa usuarios existentes (no crea nada en auth.users).
-- Resultado esperado: ERROR «PRUEBA_OK_TODO» (todo deshecho). Cualquier otro error = fallo.
begin;

-- 1) Subida (copia de etapa193_crm_mares.sql)
-- etapa193_crm_mares
-- CRM comercial de Marès Fachadas, iteración I1 (MAR-SIS-MEM-001 R00, aprobado por Arquitectura 7, 21/12/2026).
--  1) Tablas crm_empresas, crm_contactos, crm_oportunidades, crm_actividades, crm_gastos, crm_exclusiones.
--     Todas con marca NOT NULL (por defecto 'MARES') y check de marcas D11.
--  2) RLS: d11_marca RESTRICTIVA + permisivas private.puede('comercial', <acción>, marca) (incluye a Administración
--     de esa marca, private.es_admin_marca). Nada a anon. zz_d11_coherencia y zz_auditar en todas.
--  3) Módulo 'comercial' en usuario_permisos (check).
--  4) Código de oportunidad MAR-OP-AA-NNN con contador por marca y año (private.crm_contador).
--  5) Sellos de tiempo por etapa, presupuesto_limite = visita + 5 días laborables y actividad «cambio_etapa».
--  6) A1: after insert en web_contactos (solo marca MARES) → oportunidad «nuevo» origen web (o actividad si ya hay
--     una abierta con el mismo teléfono/email). Nunca bloquea el alta del formulario (errores → WARNING).
--  7) Vistas v_crm_embudo y v_crm_kpi (security_invoker).
--  8) Alta de Administración (rol admin en BENSOL) también en MARES como admin (usuario_marcas).
-- Vuelta atrás: etapa193_crm_mares_down.sql. Prueba (BEGIN…ROLLBACK): etapa193_crm_mares_prueba.sql.

-- 0) Módulo «comercial» en permisos
alter table public.usuario_permisos drop constraint usuario_permisos_modulo_check;
alter table public.usuario_permisos add constraint usuario_permisos_modulo_check
  check (modulo = any (array['obras','presupuestos','certificaciones','facturas','tesoreria','contabilidad',
                             'personal','planificacion','informes','ajustes','comercial']));

-- 1) Ayudas
create or replace function private.crm_tel_norm(p text)
 returns text language plpgsql immutable set search_path to ''
as $$
declare d text := regexp_replace(coalesce(p, ''), '\D', '', 'g');
begin
  if d like '0034%' then d := substr(d, 5);
  elsif length(d) = 11 and d like '34%' then d := substr(d, 3);
  end if;
  return nullif(d, '');
end $$;
create or replace function private.crm_mas_laborables(p date, n int)
 returns date language plpgsql immutable set search_path to ''
as $$
declare d date := p; k int := 0;
begin
  if p is null then return null; end if;
  while k < n loop
    d := d + 1;
    if extract(isodow from d) < 6 then k := k + 1; end if;
  end loop;
  return d;
end $$;

-- 2) Tablas
create table public.crm_empresas (
  id uuid primary key default gen_random_uuid(),
  marca text not null default 'MARES' constraint crm_empresas_marca_d11_check
    check (marca = any (array['BENSOL','MARES','PIONEROS','VERA'])),
  nombre text not null,
  segmento text not null default 'otro' constraint crm_empresas_segmento_check
    check (segmento in ('administrador','gestora','inmueble','tecnico','otro')),
  telefono text,
  telefono_norm text generated always as (private.crm_tel_norm(telefono)) stored,
  email text,
  email_norm text generated always as (nullif(lower(btrim(email)), '')) stored,
  web text,
  direccion text,
  municipio text,
  n_comunidades int,
  prioridad text constraint crm_empresas_prioridad_check check (prioridad in ('alta','media','baja')),
  estado text not null default 'sin_contactar' constraint crm_empresas_estado_check
    check (estado in ('sin_contactar','contactado','interesado','colaborador','descartado')),
  proximo_seguimiento date,
  origen text,
  fuente_url text,
  notas text,
  ref_import text,
  creado_por uuid default auth.uid(),
  creado_en timestamptz not null default now(),
  actualizado_en timestamptz not null default now()
);
create unique index crm_empresas_ref_import_uk on public.crm_empresas (marca, ref_import) where ref_import is not null;
create index crm_empresas_marca_estado_idx on public.crm_empresas (marca, estado, proximo_seguimiento);

create table public.crm_contactos (
  id uuid primary key default gen_random_uuid(),
  marca text not null default 'MARES' constraint crm_contactos_marca_d11_check
    check (marca = any (array['BENSOL','MARES','PIONEROS','VERA'])),
  empresa_id uuid references public.crm_empresas(id) on delete set null,
  nombre text,
  cargo text,
  telefono text,
  telefono_norm text generated always as (private.crm_tel_norm(telefono)) stored,
  email text,
  email_norm text generated always as (nullif(lower(btrim(email)), '')) stored,
  consentimiento boolean not null default false,
  consentimiento_en timestamptz,
  base_legal text,
  baja_at timestamptz,
  ref_import text,
  creado_por uuid default auth.uid(),
  creado_en timestamptz not null default now(),
  actualizado_en timestamptz not null default now()
);
create index crm_contactos_empresa_idx on public.crm_contactos (empresa_id);
create index crm_contactos_tel_idx on public.crm_contactos (marca, telefono_norm) where telefono_norm is not null;
create index crm_contactos_email_idx on public.crm_contactos (marca, email_norm) where email_norm is not null;
create unique index crm_contactos_ref_import_uk on public.crm_contactos (marca, ref_import) where ref_import is not null;

create table private.crm_contador (
  marca text not null, anio int not null, n int not null default 0,
  primary key (marca, anio)
);
revoke all on private.crm_contador from public, anon, authenticated;

create table public.crm_oportunidades (
  id uuid primary key default gen_random_uuid(),
  marca text not null default 'MARES' constraint crm_oportunidades_marca_d11_check
    check (marca = any (array['BENSOL','MARES','PIONEROS','VERA'])),
  codigo text not null,
  titulo text,
  cliente_id uuid references public.clientes_cache(id) on delete set null,
  empresa_id uuid references public.crm_empresas(id) on delete set null,
  contacto_id uuid references public.crm_contactos(id) on delete set null,
  web_contacto_id uuid references public.web_contactos(id) on delete set null,
  direccion text,
  municipio text,
  etapa text not null default 'nuevo' constraint crm_oportunidades_etapa_check
    check (etapa in ('nuevo','contactado','visita_agendada','visitado','presupuesto_enviado','ganado','perdido')),
  motivo_perdida text,
  origen text not null default 'otro' constraint crm_oportunidades_origen_check
    check (origen in ('web','email','llamada_ia','instagram','carta','crm','referido','otro')),
  utm_source text, utm_medium text, utm_campaign text, utm_term text, utm_content text,
  gclid text, fbclid text, msclkid text,
  campana text,
  importe_estimado numeric(12,2),
  importe_presupuesto numeric(12,2),
  visita_at timestamptz,
  visita_id uuid references public.visitas(id) on delete set null,
  presupuesto_id uuid references public.presupuestos(id) on delete set null,
  presupuesto_limite date,
  obra_id uuid references public.obras(id) on delete set null,
  responsable_id uuid references public.empleados(id) on delete set null,
  proxima_accion text,
  proxima_fecha date,
  contactado_at timestamptz, visita_agendada_at timestamptz, visitado_at timestamptz,
  presupuesto_enviado_at timestamptz, ganado_at timestamptz, perdido_at timestamptz,
  ref_import text,
  creado_por uuid default auth.uid(),
  creado_en timestamptz not null default now(),
  actualizado_en timestamptz not null default now(),
  constraint crm_oportunidades_codigo_uk unique (codigo)
);
create index crm_oportunidades_marca_etapa_idx on public.crm_oportunidades (marca, etapa);
create index crm_oportunidades_empresa_idx on public.crm_oportunidades (empresa_id) where empresa_id is not null;
create index crm_oportunidades_contacto_idx on public.crm_oportunidades (contacto_id) where contacto_id is not null;
create index crm_oportunidades_cliente_idx on public.crm_oportunidades (cliente_id) where cliente_id is not null;
create index crm_oportunidades_web_idx on public.crm_oportunidades (web_contacto_id) where web_contacto_id is not null;
create index crm_oportunidades_visita_idx on public.crm_oportunidades (visita_id) where visita_id is not null;
create index crm_oportunidades_presupuesto_idx on public.crm_oportunidades (presupuesto_id) where presupuesto_id is not null;
create index crm_oportunidades_obra_idx on public.crm_oportunidades (obra_id) where obra_id is not null;
create index crm_oportunidades_responsable_idx on public.crm_oportunidades (responsable_id) where responsable_id is not null;
create unique index crm_oportunidades_ref_import_uk on public.crm_oportunidades (marca, ref_import) where ref_import is not null;

create table public.crm_actividades (
  id uuid primary key default gen_random_uuid(),
  marca text not null default 'MARES' constraint crm_actividades_marca_d11_check
    check (marca = any (array['BENSOL','MARES','PIONEROS','VERA'])),
  oportunidad_id uuid references public.crm_oportunidades(id) on delete cascade,
  empresa_id uuid references public.crm_empresas(id) on delete cascade,
  tipo text not null constraint crm_actividades_tipo_check
    check (tipo in ('llamada','email','whatsapp','visita','nota','cambio_etapa','sistema')),
  texto text,
  at timestamptz not null default now(),
  por uuid default auth.uid(),
  externo_id text,
  creado_en timestamptz not null default now(),
  constraint crm_actividades_destino_check check (oportunidad_id is not null or empresa_id is not null)
);
create index crm_actividades_oportunidad_idx on public.crm_actividades (oportunidad_id, at desc) where oportunidad_id is not null;
create index crm_actividades_empresa_idx on public.crm_actividades (empresa_id, at desc) where empresa_id is not null;
create unique index crm_actividades_externo_uk on public.crm_actividades (marca, externo_id) where externo_id is not null;

create table public.crm_gastos (
  id uuid primary key default gen_random_uuid(),
  marca text not null default 'MARES' constraint crm_gastos_marca_d11_check
    check (marca = any (array['BENSOL','MARES','PIONEROS','VERA'])),
  fecha date not null default current_date,
  canal text not null,
  campana text,
  importe numeric(12,2) not null constraint crm_gastos_importe_check check (importe >= 0),
  notas text,
  ref_import text,
  creado_por uuid default auth.uid(),
  creado_en timestamptz not null default now()
);
create index crm_gastos_marca_fecha_idx on public.crm_gastos (marca, fecha);
create unique index crm_gastos_ref_import_uk on public.crm_gastos (marca, ref_import) where ref_import is not null;

create table public.crm_exclusiones (
  id uuid primary key default gen_random_uuid(),
  marca text not null default 'MARES' constraint crm_exclusiones_marca_d11_check
    check (marca = any (array['BENSOL','MARES','PIONEROS','VERA'])),
  email_norm text,
  telefono_norm text,
  empresa text,
  motivo text not null constraint crm_exclusiones_motivo_check check (motivo in ('baja','queja','rebote')),
  canal text,
  at timestamptz not null default now(),
  por uuid default auth.uid(),
  ref_import text,
  constraint crm_exclusiones_dato_check check (email_norm is not null or telefono_norm is not null)
);
create index crm_exclusiones_email_idx on public.crm_exclusiones (marca, email_norm) where email_norm is not null;
create index crm_exclusiones_tel_idx on public.crm_exclusiones (marca, telefono_norm) where telefono_norm is not null;
create unique index crm_exclusiones_ref_import_uk on public.crm_exclusiones (marca, ref_import) where ref_import is not null;

-- 3) Marca de las filas enlazadas (para zz_d11_coherencia)
create or replace function private.marca_crm_empresa(p uuid)
 returns text language sql stable security definer set search_path to ''
as $$ select e.marca from public.crm_empresas e where e.id = p $$;
create or replace function private.marca_crm_contacto(p uuid)
 returns text language sql stable security definer set search_path to ''
as $$ select c.marca from public.crm_contactos c where c.id = p $$;
create or replace function private.marca_crm_oportunidad(p uuid)
 returns text language sql stable security definer set search_path to ''
as $$ select o.marca from public.crm_oportunidades o where o.id = p $$;
create or replace function private.marca_web_contacto(p uuid)
 returns text language sql stable security definer set search_path to ''
as $$ select w.marca from public.web_contactos w where w.id = p $$;
revoke all on function private.marca_crm_empresa(uuid), private.marca_crm_contacto(uuid),
  private.marca_crm_oportunidad(uuid), private.marca_web_contacto(uuid),
  private.crm_tel_norm(text), private.crm_mas_laborables(date, int) from public, anon;
grant execute on function private.marca_crm_empresa(uuid), private.marca_crm_contacto(uuid),
  private.marca_crm_oportunidad(uuid), private.marca_web_contacto(uuid),
  private.crm_tel_norm(text), private.crm_mas_laborables(date, int) to authenticated, service_role;

-- 4) Oportunidad: código, sellos por etapa, plazo de presupuesto y actividad de cambio de etapa
create or replace function private.crm_oportunidad_antes()
 returns trigger language plpgsql security definer set search_path to ''
as $$
declare v_n int; v_anio int := extract(year from now())::int;
begin
  if tg_op = 'INSERT' then
    if new.codigo is null then
      insert into private.crm_contador (marca, anio, n) values (new.marca, v_anio, 1)
        on conflict (marca, anio) do update set n = private.crm_contador.n + 1
        returning n into v_n;
      new.codigo := case new.marca when 'MARES' then 'MAR' else left(new.marca, 3) end
                    || '-OP-' || lpad((v_anio % 100)::text, 2, '0') || '-' || lpad(v_n::text, 3, '0');
    end if;
  else
    new.codigo := old.codigo;  -- el código no cambia
    new.actualizado_en := now();
  end if;
  if tg_op = 'INSERT' or new.etapa is distinct from old.etapa then
    case new.etapa
      when 'contactado' then new.contactado_at := coalesce(new.contactado_at, now());
      when 'visita_agendada' then new.visita_agendada_at := coalesce(new.visita_agendada_at, now());
      when 'visitado' then new.visitado_at := coalesce(new.visitado_at, now());
      when 'presupuesto_enviado' then new.presupuesto_enviado_at := coalesce(new.presupuesto_enviado_at, now());
      when 'ganado' then new.ganado_at := coalesce(new.ganado_at, now());
      when 'perdido' then new.perdido_at := coalesce(new.perdido_at, now());
      else null;
    end case;
  end if;
  if new.visita_at is not null and (tg_op = 'INSERT' or new.visita_at is distinct from old.visita_at) then
    new.presupuesto_limite := private.crm_mas_laborables((new.visita_at at time zone 'Europe/Madrid')::date, 5);
  end if;
  return new;
end $$;

create or replace function private.crm_oportunidad_despues()
 returns trigger language plpgsql security definer set search_path to ''
as $$
begin
  if new.etapa is distinct from old.etapa then
    insert into public.crm_actividades (marca, oportunidad_id, tipo, texto)
    values (new.marca, new.id, 'cambio_etapa', old.etapa || ' → ' || new.etapa
            || case when new.etapa = 'perdido' and new.motivo_perdida is not null then ' (' || new.motivo_perdida || ')' else '' end);
  end if;
  return null;
end $$;

create or replace function private.crm_tocar_actualizado()
 returns trigger language plpgsql set search_path to ''
as $$ begin new.actualizado_en := now(); return new; end $$;

revoke all on function private.crm_oportunidad_antes(), private.crm_oportunidad_despues(),
  private.crm_tocar_actualizado() from public, anon, authenticated;

create trigger crm_oportunidad_antes before insert or update on public.crm_oportunidades
  for each row execute function private.crm_oportunidad_antes();
create trigger crm_oportunidad_despues after update of etapa on public.crm_oportunidades
  for each row execute function private.crm_oportunidad_despues();
create trigger crm_tocar_actualizado before update on public.crm_empresas
  for each row execute function private.crm_tocar_actualizado();
create trigger crm_tocar_actualizado before update on public.crm_contactos
  for each row execute function private.crm_tocar_actualizado();

-- 5) Permisos, RLS, D11 y auditoría
do $$
declare t text;
begin
  foreach t in array array['crm_empresas','crm_contactos','crm_oportunidades','crm_actividades','crm_gastos','crm_exclusiones'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from public, anon, authenticated', t);
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
    execute format('create policy crm_ver on public.%I for select to authenticated using ((select private.puede(''comercial'', ''ver'', marca)))', t);
    execute format('create policy crm_crear on public.%I for insert to authenticated with check ((select private.puede(''comercial'', ''crear'', marca)))', t);
    execute format('create policy crm_editar on public.%I for update to authenticated using ((select private.puede(''comercial'', ''editar'', marca))) with check ((select private.puede(''comercial'', ''editar'', marca)))', t);
    execute format('create policy crm_borrar on public.%I for delete to authenticated using ((select private.puede(''comercial'', ''borrar'', marca)))', t);
    execute format('create policy d11_marca on public.%I as restrictive for all to authenticated using (marca = any ((select private.marcas_usuario())::text[])) with check (marca = any ((select private.marcas_usuario())::text[]))', t);
    insert into private.d11_rls_cfg (tabla, expr) values (t, 'marca::text') on conflict (tabla) do nothing;
  end loop;
end $$;

create trigger zz_d11_coherencia before insert or update on public.crm_contactos
  for each row execute function private.d11_coherencia('marca', 'empresa_id=marca_crm_empresa');
create trigger zz_d11_coherencia before insert or update on public.crm_oportunidades
  for each row execute function private.d11_coherencia('marca', 'cliente_id=marca_cliente', 'empresa_id=marca_crm_empresa',
    'contacto_id=marca_crm_contacto', 'web_contacto_id=marca_web_contacto', 'presupuesto_id=marca_presupuesto',
    'obra_id=marca_obra');
-- visita_id y responsable_id no se comprueban: visitas no tiene marca propia (sale del cliente o del técnico) y los
-- empleados tienen una sola marca (Benjamín es empleado BENSOL y responsable de Marès).
create trigger zz_d11_coherencia before insert or update on public.crm_actividades
  for each row execute function private.d11_coherencia('marca', 'oportunidad_id=marca_crm_oportunidad', 'empresa_id=marca_crm_empresa');

create trigger zz_auditar after insert or delete or update on public.crm_empresas
  for each row execute function private.auditar('IUD', '', '');
create trigger zz_auditar after insert or delete or update on public.crm_contactos
  for each row execute function private.auditar('IUD', 'telefono,telefono_norm,email,email_norm', '');
create trigger zz_auditar after insert or delete or update on public.crm_oportunidades
  for each row execute function private.auditar('IUD', '', '');
create trigger zz_auditar after delete or update on public.crm_actividades
  for each row execute function private.auditar('UD', '', '');
create trigger zz_auditar after insert or delete or update on public.crm_gastos
  for each row execute function private.auditar('IUD', '', '');
create trigger zz_auditar after insert or delete or update on public.crm_exclusiones
  for each row execute function private.auditar('IUD', 'email_norm,telefono_norm', '');

-- 6) A1: entrada web → oportunidad (solo Marès)
create or replace function private.crm_desde_web()
 returns trigger language plpgsql security definer set search_path to ''
as $$
declare
  r jsonb := to_jsonb(new);
  v_tel text := private.crm_tel_norm(coalesce(nullif(new.telefono_norm, ''), new.telefono));
  v_mail text := nullif(lower(btrim(new.email)), '');
  v_op uuid; v_cod text; v_con uuid;
begin
  begin
    select o.id, o.codigo into v_op, v_cod
      from public.crm_oportunidades o
      join public.crm_contactos c on c.id = o.contacto_id
     where o.marca = new.marca and o.etapa not in ('ganado', 'perdido')
       and ((v_tel is not null and c.telefono_norm = v_tel) or (v_mail is not null and c.email_norm = v_mail))
     order by o.creado_en desc limit 1;

    if v_op is not null then
      insert into public.crm_actividades (marca, oportunidad_id, tipo, texto, externo_id)
      values (new.marca, v_op, 'sistema',
              'Nueva entrada web del mismo contacto' || coalesce(': ' || nullif(new.detalle, ''), ''),
              'web:' || new.id::text);
      return null;
    end if;

    insert into public.crm_contactos (marca, nombre, telefono, email, consentimiento, consentimiento_en, base_legal)
    values (new.marca, new.nombre, coalesce(nullif(new.telefono, ''), new.telefono_norm), new.email,
            coalesce(new.consentimiento, false), new.consentimiento_en,
            case when new.consentimiento then 'consentimiento (formulario web)' else 'solicitud del interesado (formulario web)' end)
    returning id into v_con;

    insert into public.crm_oportunidades (marca, titulo, contacto_id, web_contacto_id, direccion, municipio, etapa, origen,
      utm_source, utm_medium, utm_campaign, utm_term, utm_content, gclid, fbclid, msclkid, campana)
    values (new.marca, coalesce(nullif(new.direccion, ''), new.nombre), v_con, new.id, new.direccion, new.municipio,
      'nuevo', 'web', new.utm_source, new.utm_medium, new.utm_campaign, new.utm_term, new.utm_content,
      new.gclid, r ->> 'fbclid', new.msclkid, new.utm_campaign)
    returning id, codigo into v_op, v_cod;

    insert into public.crm_actividades (marca, oportunidad_id, tipo, texto, externo_id)
    values (new.marca, v_op, 'sistema',
            'Alta desde el formulario web' || coalesce(' (' || nullif(new.servicio, '') || ')', '')
            || coalesce(': ' || nullif(new.detalle, ''), ''),
            'web:' || new.id::text);
  exception when others then
    raise warning 'crm_desde_web: no se creó la oportunidad para web_contactos % (%)', new.id, sqlerrm;
  end;
  return null;
end $$;
revoke all on function private.crm_desde_web() from public, anon, authenticated;

create trigger zz_crm_desde_web after insert on public.web_contactos
  for each row when (new.marca = 'MARES') execute function private.crm_desde_web();

-- 7) Vistas
create view public.v_crm_embudo with (security_invoker = true) as
select o.marca, o.origen,
       count(*) as entradas,
       count(*) filter (where o.etapa = 'nuevo') as nuevo,
       count(*) filter (where o.etapa = 'contactado') as contactado,
       count(*) filter (where o.etapa = 'visita_agendada') as visita_agendada,
       count(*) filter (where o.etapa = 'visitado') as visitado,
       count(*) filter (where o.etapa = 'presupuesto_enviado') as presupuesto_enviado,
       count(*) filter (where o.etapa = 'ganado') as ganado,
       count(*) filter (where o.etapa = 'perdido') as perdido,
       count(*) filter (where o.visitado_at is not null) as con_visita,
       count(*) filter (where o.presupuesto_enviado_at is not null) as con_presupuesto
  from public.crm_oportunidades o
 group by o.marca, o.origen;

create view public.v_crm_kpi with (security_invoker = true) as
with m as (
  select marca from public.crm_oportunidades union select marca from public.crm_gastos
), o as (
  select marca, count(*) as entradas,
         count(*) filter (where etapa not in ('ganado', 'perdido')) as abiertas,
         count(*) filter (where visitado_at is not null) as visitas,
         count(*) filter (where presupuesto_enviado_at is not null) as presupuestos,
         count(*) filter (where etapa = 'ganado') as ganadas,
         count(*) filter (where etapa = 'nuevo' and creado_en < now() - interval '24 hours') as sin_contactar_24h,
         count(*) filter (where etapa in ('visita_agendada', 'visitado') and presupuesto_limite < current_date) as presupuesto_vencido,
         round(avg(extract(epoch from presupuesto_enviado_at - visitado_at) / 86400)
               filter (where presupuesto_enviado_at is not null and visitado_at is not null)::numeric, 1) as dias_medios_a_presupuesto
    from public.crm_oportunidades group by marca
), g as (
  select marca, sum(importe) as gasto from public.crm_gastos group by marca
)
select m.marca,
       coalesce(o.entradas, 0) as entradas, coalesce(o.abiertas, 0) as abiertas,
       coalesce(o.visitas, 0) as visitas, coalesce(o.presupuestos, 0) as presupuestos,
       coalesce(o.ganadas, 0) as ganadas,
       coalesce(o.sin_contactar_24h, 0) as sin_contactar_24h,
       coalesce(o.presupuesto_vencido, 0) as presupuesto_vencido,
       o.dias_medios_a_presupuesto,
       coalesce(g.gasto, 0) as gasto_acumulado,
       case when m.marca = 'MARES' then 1500::numeric end as presupuesto_campana,
       case when m.marca = 'MARES' then round(coalesce(g.gasto, 0) * 100 / 1500, 1) end as pct_presupuesto,
       round(coalesce(g.gasto, 0) / nullif(o.visitas, 0), 2) as coste_por_visita,
       round(coalesce(g.gasto, 0) / nullif(o.ganadas, 0), 2) as coste_por_obra_ganada
  from m left join o on o.marca = m.marca left join g on g.marca = m.marca;

revoke all on public.v_crm_embudo, public.v_crm_kpi from public, anon, authenticated;
grant select on public.v_crm_embudo, public.v_crm_kpi to authenticated;
comment on view public.v_crm_embudo is 'CRM: entradas por origen y oportunidades por etapa (etapa193).';
comment on view public.v_crm_kpi is 'CRM: gasto acumulado vs 1.500 € (Marès), coste por visita y por obra ganada (etapa193).';

-- 8) Administración también en Marès (mismo usuario admin de BENSOL). usuario_marcas admite varias marcas por
--    usuario; el disparador zz_d11_empleado_marca solo hace upsert de la marca del empleado y no borra esta fila.
insert into public.usuario_marcas (user_id, marca, rol)
select um.user_id, 'MARES', 'admin'
  from public.usuario_marcas um join public.empleados e on e.user_id = um.user_id
 where um.marca = 'BENSOL' and um.rol = 'admin' and e.rol = 'admin' and e.activo is not false
on conflict (user_id, marca) do update set rol = 'admin';

comment on table public.crm_oportunidades is 'CRM: unidad del embudo (edificio/obra potencial). Código MAR-OP-AA-NNN (etapa193).';
comment on table public.crm_empresas is 'CRM: despachos de administradores, gestoras, técnicos IEE e inmuebles (etapa193).';

-- 2) Comprobaciones
do $$
declare
  v_op uuid; v_cod text; v_n int; v_ok boolean; v_cli uuid; v_admin uuid; v_jefe uuid; r record; v_marca_antes text;
begin
  -- 2.1 A1: alta web Marès crea contacto + oportunidad + actividad
  insert into public.web_contactos (nombre, telefono, email, direccion, municipio, utm_source, utm_campaign, gclid, consentimiento, consentimiento_en, detalle, marca)
  values ('Prueba CRM', '+34 600 11 22 33', 'Prueba@Ejemplo.es', 'C/ Prueba 1', 'Palma', 'google', 'fachadas', 'g-1', true, now(), 'Grietas en fachada', 'MARES');
  select count(*) into v_n from public.crm_oportunidades;
  if v_n <> 1 then raise exception 'FALLO 1: % oportunidades tras el alta web (esperada 1)', v_n; end if;
  select o.* into r from public.crm_oportunidades o;
  if r.codigo !~ '^MAR-OP-\d{2}-001$' or r.origen <> 'web' or r.etapa <> 'nuevo' or r.marca <> 'MARES'
     or r.gclid <> 'g-1' or r.utm_source <> 'google' or r.municipio <> 'Palma' or r.direccion <> 'C/ Prueba 1' or r.web_contacto_id is null then
    raise exception 'FALLO 1: oportunidad mal copiada (% % % %)', r.codigo, r.origen, r.gclid, r.municipio;
  end if;
  v_op := r.id; v_cod := r.codigo;
  if not exists (select 1 from public.crm_contactos c where c.id = r.contacto_id and c.telefono_norm = '600112233'
                 and c.email_norm = 'prueba@ejemplo.es' and c.consentimiento) then
    raise exception 'FALLO 1: contacto sin normalizar';
  end if;
  if (select count(*) from public.crm_actividades where oportunidad_id = v_op and tipo = 'sistema') <> 1 then
    raise exception 'FALLO 1: sin actividad de sistema';
  end if;
  raise notice 'OK 1 · alta web → % con contacto y actividad', v_cod;

  -- 2.2 Dedupe: mismo teléfono con otro formato y mismo email sin teléfono → actividad, no oportunidad nueva
  insert into public.web_contactos (nombre, telefono, marca) values ('Prueba CRM', '600 112 233', 'MARES');
  insert into public.web_contactos (nombre, telefono, email, marca) values ('Prueba CRM', '699 000 000', ' prueba@ejemplo.ES ', 'MARES');  -- otro teléfono, mismo email
  select count(*) into v_n from public.crm_oportunidades;
  if v_n <> 1 then raise exception 'FALLO 2: dedupe no funciona (% oportunidades)', v_n; end if;
  if (select count(*) from public.crm_actividades where oportunidad_id = v_op) <> 3 then
    raise exception 'FALLO 2: faltan actividades de entradas repetidas';
  end if;
  raise notice 'OK 2 · dedupe por teléfono y email';

  -- 2.3 Entrada web BENSOL no entra en el CRM de Marès
  insert into public.web_contactos (nombre, telefono, marca) values ('Prueba BENSOL', '611000000', 'BENSOL');
  if (select count(*) from public.crm_oportunidades) <> 1 then raise exception 'FALLO 3: entrada BENSOL creó oportunidad'; end if;
  raise notice 'OK 3 · entradas BENSOL fuera';

  -- 2.4 Etapas: sello, actividad, código fijo y plazo de presupuesto (jue 24/12 + 5 laborables = jue 31/12)
  update public.crm_oportunidades set etapa = 'visita_agendada', visita_at = '2026-12-24 10:00+01', codigo = 'X' where id = v_op;
  select * into r from public.crm_oportunidades where id = v_op;
  if r.visita_agendada_at is null or r.codigo <> v_cod or r.presupuesto_limite <> date '2026-12-31' then
    raise exception 'FALLO 4: sello % código % límite %', r.visita_agendada_at, r.codigo, r.presupuesto_limite;
  end if;
  if not exists (select 1 from public.crm_actividades where oportunidad_id = v_op and tipo = 'cambio_etapa' and texto = 'nuevo → visita_agendada') then
    raise exception 'FALLO 4: sin actividad de cambio de etapa';
  end if;
  update public.crm_oportunidades set etapa = 'visitado' where id = v_op;
  raise notice 'OK 4 · etapas, código fijo y plazo de 5 laborables';

  -- 2.5 Código correlativo
  insert into public.crm_oportunidades (origen) values ('crm') returning codigo into v_cod;
  if v_cod !~ '-002$' then raise exception 'FALLO 5: código % (esperado …-002)', v_cod; end if;
  raise notice 'OK 5 · código correlativo %', v_cod;

  -- 2.6 D11: oportunidad Marès con cliente BENSOL → rechazo
  select id into v_cli from public.clientes_cache where marca = 'BENSOL' limit 1;
  if v_cli is not null then
    v_ok := false;
    begin
      insert into public.crm_oportunidades (marca, cliente_id, origen) values ('MARES', v_cli, 'otro');
    exception when check_violation then v_ok := true;
    end;
    if not v_ok then raise exception 'FALLO 6: D11 deja mezclar marcas'; end if;
    raise notice 'OK 6 · D11 rechaza mezclar BENSOL y Marès';
  end if;
  v_ok := false;
  begin insert into public.crm_oportunidades (marca, origen) values ('OTRA', 'otro');
  exception when check_violation then v_ok := true; end;
  if not v_ok then raise exception 'FALLO 6: marca libre aceptada'; end if;

  -- 2.7 Auditoría
  if not exists (select 1 from public.auditoria where tabla = 'crm_oportunidades' and marca = 'MARES') then
    raise exception 'FALLO 7: sin auditoría';
  end if;
  raise notice 'OK 7 · auditoría';

  -- 2.8 anon sin acceso
  v_ok := false;
  begin set local role anon; perform count(*) from public.crm_oportunidades;
  exception when insufficient_privilege then v_ok := true; end;
  reset role;
  if not v_ok then raise exception 'FALLO 8: anon lee crm_oportunidades'; end if;
  v_ok := false;
  begin set local role anon; perform count(*) from public.v_crm_kpi;
  exception when insufficient_privilege then v_ok := true; end;
  reset role;
  if not v_ok then raise exception 'FALLO 8: anon lee v_crm_kpi'; end if;
  raise notice 'OK 8 · anon sin acceso';

  -- 2.9 Administración (dada de alta en MARES por la etapa) ve y escribe; KPI con gasto
  select um.user_id into v_admin from public.usuario_marcas um
    join public.empleados e on e.user_id = um.user_id and e.rol = 'admin' and e.activo is not false
   where um.marca = 'MARES' and um.rol = 'admin' limit 1;
  if v_admin is null then raise exception 'FALLO 9: Administración no está en MARES'; end if;
  select marca into v_marca_antes from public.empleados where user_id = v_admin;
  perform set_config('request.jwt.claims', json_build_object('sub', v_admin, 'role', 'authenticated')::text, true);
  set local role authenticated;
  select count(*) into v_n from public.crm_oportunidades;
  insert into public.crm_gastos (fecha, canal, importe) values (current_date, 'google', 300);
  select * into r from public.v_crm_kpi where marca = 'MARES';
  reset role;
  if v_n <> 2 then raise exception 'FALLO 9: Administración ve % oportunidades (esperadas 2)', v_n; end if;
  if r.gasto_acumulado <> 300 or r.pct_presupuesto <> 20.0 or r.visitas <> 1 or r.coste_por_visita <> 300 or r.entradas <> 2 then
    raise exception 'FALLO 9: KPI % % % %', r.gasto_acumulado, r.pct_presupuesto, r.visitas, r.coste_por_visita;
  end if;
  if (select sum(entradas) from public.v_crm_embudo where marca = 'MARES') <> 2 then raise exception 'FALLO 9: embudo'; end if;
  -- el disparador d11 de empleados no quita la fila MARES al tocar al empleado
  update public.empleados set rol = rol where user_id = v_admin;
  if not exists (select 1 from public.usuario_marcas where user_id = v_admin and marca = 'MARES' and rol = 'admin') then
    raise exception 'FALLO 9: el disparador de empleados quita MARES';
  end if;
  raise notice 'OK 9 · Administración ve 2, KPI 300 € = 20 %%, coste/visita 300; empleado sigue en % y MARES', v_marca_antes;

  -- 2.10 Un jefe de BENSOL no ve ni escribe en el CRM de Marès
  select um.user_id into v_jefe from public.usuario_marcas um
   where um.marca = 'BENSOL' and um.rol <> 'admin'
     and not exists (select 1 from public.usuario_marcas m where m.user_id = um.user_id and m.marca = 'MARES') limit 1;
  perform set_config('request.jwt.claims', json_build_object('sub', v_jefe, 'role', 'authenticated')::text, true);
  set local role authenticated;
  select count(*) into v_n from public.crm_oportunidades;
  v_ok := false;
  begin insert into public.crm_empresas (nombre) values ('X');
  exception when insufficient_privilege then v_ok := true; end;
  v_n := v_n + (select count(*) from public.v_crm_kpi) + (select count(*) from public.crm_actividades)
             + (select count(*) from public.crm_contactos) + (select count(*) from public.crm_gastos);
  reset role;
  if not v_ok then raise exception 'FALLO 10: usuario BENSOL escribe en el CRM de Marès'; end if;
  if v_n <> 0 then raise exception 'FALLO 10: usuario BENSOL ve datos del CRM'; end if;
  raise notice 'OK 10 · usuario BENSOL sin acceso';

  -- 2.11 Permiso del módulo comercial
  insert into public.usuario_permisos (user_id, marca, modulo, accion) values (v_admin, 'MARES', 'comercial', 'ver');
  raise notice 'OK 11 · módulo comercial admitido';
end $$;

-- 3) Bajada (copia de etapa193_crm_mares_down.sql) y comprobación
-- etapa193_crm_mares_down
-- Vuelta atrás de etapa193_crm_mares.sql: quita el disparador A1 de web_contactos, vistas, tablas CRM (con sus datos,
-- políticas y disparadores), funciones, contador, filas de private.d11_rls_cfg, permisos 'comercial' y el módulo
-- del check, y el alta de Administración en MARES. No toca web_contactos (las entradas web se conservan).
-- La auditoría se conserva (es inmutable).
drop trigger if exists zz_crm_desde_web on public.web_contactos;
drop function if exists private.crm_desde_web();
drop view if exists public.v_crm_kpi;
drop view if exists public.v_crm_embudo;
drop table if exists public.crm_actividades;
drop table if exists public.crm_oportunidades;
drop table if exists public.crm_contactos;
drop table if exists public.crm_empresas;
drop table if exists public.crm_gastos;
drop table if exists public.crm_exclusiones;
drop table if exists private.crm_contador;
drop function if exists private.crm_oportunidad_antes();
drop function if exists private.crm_oportunidad_despues();
drop function if exists private.crm_tocar_actualizado();
drop function if exists private.marca_crm_empresa(uuid);
drop function if exists private.marca_crm_contacto(uuid);
drop function if exists private.marca_crm_oportunidad(uuid);
drop function if exists private.marca_web_contacto(uuid);
drop function if exists private.crm_tel_norm(text);
drop function if exists private.crm_mas_laborables(date, int);
delete from private.d11_rls_cfg
 where tabla in ('crm_empresas','crm_contactos','crm_oportunidades','crm_actividades','crm_gastos','crm_exclusiones');

delete from public.usuario_permisos where modulo = 'comercial';
alter table public.usuario_permisos drop constraint usuario_permisos_modulo_check;
alter table public.usuario_permisos add constraint usuario_permisos_modulo_check
  check (modulo = any (array['obras','presupuestos','certificaciones','facturas','tesoreria','contabilidad',
                             'personal','planificacion','informes','ajustes']));

-- Alta de Administración en MARES (solo si su empleado es de BENSOL: no quita a nadie dado de alta como empleado de Marès)
delete from public.usuario_marcas um
 using public.empleados e
 where e.user_id = um.user_id and um.marca = 'MARES' and um.rol = 'admin' and e.marca = 'BENSOL' and e.rol = 'admin';

do $$
begin
  if to_regclass('public.crm_oportunidades') is not null or to_regclass('public.v_crm_kpi') is not null
     or exists (select 1 from pg_trigger where tgname = 'zz_crm_desde_web')
     or exists (select 1 from public.usuario_marcas where marca = 'MARES')
     or exists (select 1 from private.d11_rls_cfg where tabla like 'crm\_%') then
    raise exception 'FALLO bajada: queda algo';
  end if;
  raise exception 'PRUEBA_OK_TODO';
end $$;
rollback;
