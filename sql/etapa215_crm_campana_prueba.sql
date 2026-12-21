-- etapa215_crm_campana_prueba
-- Prueba de etapa215 en una transacción que nunca se confirma: aplica la subida (copia literal), comprueba dos
-- edificios del mismo administrador, «respuesta nueva», enlace al despacho, baja RGPD que vuelve a pedir (web, llamada
-- IA), repetida e ip_huella; aplica la bajada. Datos ficticios. Resultado esperado: ERROR «PRUEBA_OK_TODO».
begin;

-- etapa215_crm_campana
-- CRM de Marès antes de la campaña (MAR-SIS-MEM-001 §7 «S10»; INF-007 D07, D08, bajas RGPD, B-09).
--  1) private.crm_dir_norm: dirección comparable (sin tildes, sin «calle/c/carrer/avda…», hasta el primer número de
--     portal: sin piso, puerta ni código postal; solo letras y números).
--  2) crm_oportunidades.novedad_at: entrada nueva sobre una oportunidad abierta («Respuesta nueva» en la Bandeja);
--     se borra al cambiar de etapa o con «Atendida» en el ERP.
--  3) Web, llamada IA y correo con la misma regla: misma persona y misma dirección (o sin dirección) → historial de
--     esa oportunidad; dirección o municipio distintos, o dirección nueva frente a una oportunidad sin dirección →
--     oportunidad nueva (se prefiere duplicar a perder un edificio). El contacto se reutiliza solo si teléfono y correo
--     coinciden con lo recibido; si no, contacto nuevo. Alta nueva enlazada al despacho (crm_empresas) por teléfono/correo.
--  4) Bajas RGPD, regla única: la baja impide comunicaciones comerciales, no atender lo que pide la propia persona.
--     Entrada de un excluido → flujo normal + actividad «ha vuelto a pedir» + novedad_at (el contacto sigue de baja).
--  5) web_contactos.ip_huella: huella HMAC de la IP (nunca la IP) para el límite por IP de la Edge web-contacto.
-- Vuelta atrás: etapa215_crm_campana_down.sql. Prueba (BEGIN…ROLLBACK): etapa215_crm_campana_prueba.sql.

-- 1) Dirección normalizada
create or replace function private.crm_dir_norm(p text)
 returns text language sql immutable set search_path to ''
as $$
  with x as (
    select regexp_replace(translate(lower(coalesce(p, '')), 'áàäâéèëêíìïîóòöôúùüûñçºª', 'aaaaeeeeiiiioooouuuunc  '),
             '\m(calle|c|cl|carrer|avenida|avda|av|avinguda|plaza|placa|pl|pza|paseo|passeig|pg|camino|cami|n|no|num|numero)\M', ' ', 'g') as t)
  -- calle y número de portal (lo que sigue, piso, puerta o código postal, no cuenta)
  select nullif(regexp_replace(coalesce(substring(t from '^[^0-9]*[a-z][^0-9]*[0-9]+'), t), '[^a-z0-9]', '', 'g'), '') from x
$$;

-- 2) Novedad
alter table public.crm_oportunidades add column if not exists novedad_at timestamptz;
create index if not exists crm_oportunidades_novedad on public.crm_oportunidades (marca) where novedad_at is not null;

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
    new.codigo := old.codigo;
    new.actualizado_en := now();
    if new.etapa is distinct from old.etapa then new.novedad_at := null; end if;   -- cambiar de etapa = atendida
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

-- 3) Búsquedas comunes (teléfono y correo ya normalizados)
-- Oportunidad abierta de esa persona en ese edificio: entrada sin dirección → la más reciente; con dirección → la de
-- la misma dirección (y mismo municipio si los dos lo tienen). Una oportunidad sin dirección no absorbe otra con dirección.
drop function if exists private.crm_abierta(text, text, text, text);
create or replace function private.crm_abierta(p_marca text, p_tel text, p_mail text, p_dir text, p_mun text)
 returns uuid language sql stable security definer set search_path to ''
as $$
  select o.id
    from public.crm_oportunidades o join public.crm_contactos c on c.id = o.contacto_id
   where o.marca = p_marca and o.etapa not in ('ganado', 'perdido')
     and ((p_tel is not null and c.telefono_norm = p_tel) or (p_mail is not null and c.email_norm = p_mail))
     and (private.crm_dir_norm(p_dir) is null
          or (private.crm_dir_norm(o.direccion) = private.crm_dir_norm(p_dir)
              and (private.crm_dir_norm(p_mun) is null or private.crm_dir_norm(o.municipio) is null
                   or private.crm_dir_norm(o.municipio) = private.crm_dir_norm(p_mun))))
   order by o.creado_en desc, o.codigo desc
   limit 1
$$;
-- Contacto ya conocido: solo si lo recibido (teléfono y correo) coincide; si trae un dato distinto, contacto nuevo
create or replace function private.crm_contacto_de(p_marca text, p_tel text, p_mail text)
 returns uuid language sql stable security definer set search_path to ''
as $$
  select c.id from public.crm_contactos c
   where c.marca = p_marca and (p_tel is not null or p_mail is not null)
     and (p_tel is null or c.telefono_norm = p_tel) and (p_mail is null or c.email_norm = p_mail)
   order by c.creado_en desc limit 1
$$;
create or replace function private.crm_empresa_de(p_marca text, p_tel text, p_mail text)
 returns uuid language sql stable security definer set search_path to ''
as $$
  select e.id from public.crm_empresas e
   where e.marca = p_marca and ((p_tel is not null and e.telefono_norm = p_tel) or (p_mail is not null and e.email_norm = p_mail))
   order by e.creado_en limit 1
$$;
create or replace function private.crm_excluido(p_marca text, p_tel text, p_mail text)
 returns boolean language sql stable security definer set search_path to ''
as $$
  select exists (select 1 from public.crm_exclusiones x where x.marca = p_marca
                  and ((p_tel is not null and x.telefono_norm = p_tel) or (p_mail is not null and x.email_norm = p_mail)))
$$;
revoke all on function private.crm_dir_norm(text), private.crm_abierta(text, text, text, text, text), private.crm_contacto_de(text, text, text),
  private.crm_empresa_de(text, text, text), private.crm_excluido(text, text, text) from public, anon, authenticated;

-- Alta desde el formulario web (disparador de web_contactos, solo MARES)
create or replace function private.crm_desde_web()
 returns trigger language plpgsql security definer set search_path to ''
as $$
declare
  r jsonb := to_jsonb(new);
  v_tel text := private.crm_tel_norm(coalesce(nullif(new.telefono_norm, ''), new.telefono));
  v_mail text := nullif(lower(btrim(new.email)), '');
  v_dir text := nullif(btrim(new.direccion), '');
  v_mun text := nullif(btrim(new.municipio), '');
  v_excl boolean; v_op uuid; v_cod text; v_con uuid; v_emp uuid; v_aviso text;
begin
  begin
    if v_tel is not null then perform pg_advisory_xact_lock(hashtext('crm_entrada_tel:' || v_tel)); end if;
    if v_mail is not null then perform pg_advisory_xact_lock(hashtext('crm_entrada_mail:' || v_mail)); end if;
    v_excl := private.crm_excluido(new.marca, v_tel, v_mail);
    v_aviso := case when v_excl then 'Ha vuelto a pedir un contacto con baja RGPD: atender solo esta solicitud, sin comunicaciones comerciales. ' else '' end;
    v_op := private.crm_abierta(new.marca, v_tel, v_mail, v_dir, v_mun);

    if v_op is not null then
      insert into public.crm_actividades (marca, oportunidad_id, tipo, texto, externo_id)
      values (new.marca, v_op, 'sistema',
              v_aviso || 'Nueva entrada web del mismo contacto' || coalesce(': ' || nullif(new.detalle, ''), ''),
              'web:' || new.id::text);
      update public.crm_oportunidades
         set novedad_at = now(), direccion = coalesce(direccion, v_dir), municipio = coalesce(municipio, v_mun)
       where id = v_op;
      return null;
    end if;

    v_con := private.crm_contacto_de(new.marca, v_tel, v_mail);
    if v_con is null then
      v_emp := private.crm_empresa_de(new.marca, v_tel, v_mail);
      insert into public.crm_contactos (marca, empresa_id, nombre, telefono, email, consentimiento, consentimiento_en, base_legal)
      values (new.marca, v_emp, new.nombre, coalesce(nullif(new.telefono, ''), new.telefono_norm), new.email,
              coalesce(new.consentimiento, false), new.consentimiento_en,
              case when new.consentimiento then 'consentimiento (formulario web)' else 'solicitud del interesado (formulario web)' end)
      returning id into v_con;
    else
      select c.empresa_id into v_emp from public.crm_contactos c where c.id = v_con;
      v_emp := coalesce(v_emp, private.crm_empresa_de(new.marca, v_tel, v_mail));
      v_aviso := v_aviso || 'Contacto ya conocido (otro edificio u oportunidad cerrada). ';
    end if;

    insert into public.crm_oportunidades (marca, titulo, empresa_id, contacto_id, web_contacto_id, direccion, municipio, etapa, origen,
      utm_source, utm_medium, utm_campaign, utm_term, utm_content, gclid, fbclid, msclkid, campana)
    values (new.marca, coalesce(v_dir, new.nombre), v_emp, v_con, new.id, v_dir, v_mun,
      'nuevo', 'web', new.utm_source, new.utm_medium, new.utm_campaign, new.utm_term, new.utm_content,
      new.gclid, r ->> 'fbclid', new.msclkid, new.utm_campaign)
    returning id, codigo into v_op, v_cod;

    insert into public.crm_actividades (marca, oportunidad_id, tipo, texto, externo_id)
    values (new.marca, v_op, 'sistema',
            v_aviso || 'Alta desde el formulario web' || coalesce(' (' || nullif(new.servicio, '') || ')', '')
            || coalesce(': ' || nullif(new.detalle, ''), ''),
            'web:' || new.id::text);
  exception when others then
    raise warning 'crm_desde_web: no se creó la oportunidad para web_contactos % (%)', new.id, sqlerrm;
  end;
  return null;
end $$;

-- Entrada externa (Edge crm-entrada: Famulor e info@)
create or replace function private.crm_entrada(p jsonb)
 returns jsonb language plpgsql security definer set search_path to ''
as $$
declare
  v_marca constant text := 'MARES';
  v_fuente text := p ->> 'fuente';
  v_origen text; v_tipo text; v_canal text; v_ext text;
  v_nombre text := left(nullif(btrim(p ->> 'nombre'), ''), 200);
  v_telefono text := left(nullif(btrim(p ->> 'telefono'), ''), 40);
  v_email text := left(nullif(lower(btrim(p ->> 'email')), ''), 254);
  v_dir text := left(nullif(btrim(p ->> 'direccion'), ''), 300);
  v_mun text := left(nullif(btrim(p ->> 'municipio'), ''), 120);
  v_titulo text := left(nullif(btrim(p ->> 'titulo'), ''), 200);
  v_texto text := left(nullif(btrim(p ->> 'texto'), ''), 4000);
  v_tel text; v_op uuid; v_cod text; v_con uuid; v_emp uuid; v_excl boolean; v_aviso text;
begin
  if jsonb_typeof(p) is distinct from 'object' then raise exception 'crm_entrada: cuerpo no válido' using errcode = '22023'; end if;
  if v_fuente = 'famulor' then v_origen := 'llamada_ia'; v_tipo := 'llamada'; v_canal := 'llamada IA';
  elsif v_fuente = 'email' then v_origen := 'email'; v_tipo := 'email'; v_canal := 'correo';
  else raise exception 'crm_entrada: fuente no válida' using errcode = '22023';
  end if;
  v_ext := left(nullif(btrim(p ->> 'externo_id'), ''), 200);
  if v_ext is null then raise exception 'crm_entrada: falta externo_id' using errcode = '22023'; end if;
  v_ext := v_fuente || ':' || v_ext;
  v_tel := private.crm_tel_norm(v_telefono);
  if v_tel is null or length(v_tel) < 6 then v_tel := null; v_telefono := null; end if;
  if v_email !~ '^[^[:space:]@<>]+@[^[:space:]@<>]+\.[^[:space:]@<>]+$' then v_email := null; end if;
  if v_tel is null and v_email is null and v_texto is null then
    raise exception 'crm_entrada: sin teléfono, correo ni texto' using errcode = '22023';
  end if;

  -- Una sola entrada a la vez por externo_id y por contacto (orden fijo: externo, teléfono, correo)
  perform pg_advisory_xact_lock(hashtext('crm_entrada:' || v_ext));
  if v_tel is not null then perform pg_advisory_xact_lock(hashtext('crm_entrada_tel:' || v_tel)); end if;
  if v_email is not null then perform pg_advisory_xact_lock(hashtext('crm_entrada_mail:' || v_email)); end if;

  select a.oportunidad_id into v_op from public.crm_actividades a where a.marca = v_marca and a.externo_id = v_ext;
  if found then return jsonb_build_object('estado', 'repetida', 'oportunidad_id', v_op); end if;

  -- Baja RGPD: se atiende lo que pide la propia persona (sin comunicaciones comerciales), con aviso
  v_excl := private.crm_excluido(v_marca, v_tel, v_email);
  v_aviso := case when v_excl then 'Ha vuelto a pedir un contacto con baja RGPD: atender solo esta solicitud, sin comunicaciones comerciales. ' else '' end;

  -- Misma persona y mismo edificio (o sin dirección) con una oportunidad abierta: historial + novedad
  if v_tel is not null or v_email is not null then v_op := private.crm_abierta(v_marca, v_tel, v_email, v_dir, v_mun); end if;
  if v_op is not null then
    insert into public.crm_actividades (marca, oportunidad_id, tipo, texto, externo_id)
    values (v_marca, v_op, v_tipo, left(v_aviso || 'Nueva entrada por ' || v_canal || ' del mismo contacto'
            || coalesce(' · ' || v_titulo, '') || coalesce(': ' || v_texto, ''), 4400), v_ext);
    update public.crm_oportunidades
       set novedad_at = now(), direccion = coalesce(direccion, v_dir), municipio = coalesce(municipio, v_mun)
     where id = v_op
    returning codigo into v_cod;
    return jsonb_build_object('estado', 'actividad', 'oportunidad_id', v_op, 'codigo', v_cod, 'excluido', v_excl);
  end if;

  -- Nueva oportunidad (otro edificio o primera vez); contacto conocido se reutiliza; enlace al despacho
  if v_tel is not null or v_email is not null then v_con := private.crm_contacto_de(v_marca, v_tel, v_email); end if;
  if v_con is null then
    v_emp := private.crm_empresa_de(v_marca, v_tel, v_email);
    insert into public.crm_contactos (marca, empresa_id, nombre, telefono, email, consentimiento, base_legal)
    values (v_marca, v_emp, v_nombre, v_telefono, v_email, false, 'solicitud del interesado (' || v_canal || ')')
    returning id into v_con;
  else
    select c.empresa_id into v_emp from public.crm_contactos c where c.id = v_con;
    v_emp := coalesce(v_emp, private.crm_empresa_de(v_marca, v_tel, v_email));
    v_aviso := v_aviso || 'Contacto ya conocido (otro edificio u oportunidad cerrada). ';
  end if;
  insert into public.crm_oportunidades (marca, titulo, empresa_id, contacto_id, direccion, municipio, etapa, origen)
  values (v_marca, coalesce(v_dir, v_titulo, v_nombre, v_email, v_telefono, 'Entrada por ' || v_canal), v_emp, v_con, v_dir, v_mun, 'nuevo', v_origen)
  returning id, codigo into v_op, v_cod;
  insert into public.crm_actividades (marca, oportunidad_id, tipo, texto, externo_id)
  values (v_marca, v_op, v_tipo, left(v_aviso || 'Alta por ' || v_canal || coalesce(' · ' || v_titulo, '') || coalesce(': ' || v_texto, ''), 4400), v_ext);
  return jsonb_build_object('estado', 'nueva', 'oportunidad_id', v_op, 'codigo', v_cod, 'excluido', v_excl);
end $$;

-- 5) Huella de IP para el límite por IP del formulario (la Edge guarda un HMAC, nunca la IP)
alter table public.web_contactos add column if not exists ip_huella text;
create index if not exists web_contactos_ip_huella on public.web_contactos (ip_huella, created_at) where ip_huella is not null;

do $$
declare n int; v_con uuid; v_op1 uuid; v_op2 uuid; v_emp uuid; r jsonb; t text;
begin
  if exists (select 1 from public.crm_contactos where telefono_norm like '6990001%')
     or exists (select 1 from public.crm_empresas where telefono_norm like '6990001%') or exists (select 1 from public.crm_contactos where email_norm = 's10@ejemplo.invalid') then
    raise exception 'FALLO: teléfonos de prueba ya existen';
  end if;
  -- 1) Dirección normalizada
  if private.crm_dir_norm('C/ Mayor, nº 5') is distinct from 'mayor5' or private.crm_dir_norm('Calle Mayor 5') is distinct from 'mayor5'
     or private.crm_dir_norm('Avda. Jaume III, 10') is distinct from 'jaumeiii10' or private.crm_dir_norm('  calle ') is not null
     or private.crm_dir_norm('Calle Mayor, 5, 3º 2ª, 07001') is distinct from 'mayor5' or private.crm_dir_norm('C/ 31 de Desembre 4') is distinct from '31dedesembre4' then
    raise exception 'FALLO 1 dir_norm: % / %', private.crm_dir_norm('C/ Mayor, nº 5'), private.crm_dir_norm('Avda. Jaume III, 10');
  end if;
  -- 2) Primera entrada web
  insert into public.web_contactos (nombre, telefono, direccion, municipio, detalle, marca) values ('Prueba S10', '699 000 101', 'C/ Mayor, 5', 'Palma', 'uno', 'MARES');
  select o.id, o.contacto_id into v_op1, v_con from public.crm_oportunidades o join public.crm_contactos c on c.id = o.contacto_id where c.telefono_norm = '699000101';
  if v_op1 is null then raise exception 'FALLO 2: no se creó la oportunidad'; end if;
  -- 3) Mismo edificio escrito distinto → misma oportunidad con novedad
  insert into public.web_contactos (nombre, telefono, direccion, municipio, detalle, marca) values ('Prueba S10', '+34 699000101', 'Calle Mayor 5', 'Palma', 'dos', 'MARES');
  select count(*) into n from public.crm_oportunidades o join public.crm_contactos c on c.id = o.contacto_id where c.telefono_norm = '699000101';
  if n <> 1 then raise exception 'FALLO 3: % oportunidades', n; end if;
  if (select novedad_at from public.crm_oportunidades where id = v_op1) is null then raise exception 'FALLO 3: sin novedad'; end if;
  if (select count(*) from public.crm_actividades where oportunidad_id = v_op1) <> 2 then raise exception 'FALLO 3: actividades'; end if;
  -- 4) Segundo edificio → oportunidad nueva con el mismo contacto
  insert into public.web_contactos (nombre, telefono, direccion, municipio, marca) values ('Prueba S10', '699000101', 'Avda. Jaume III, 10', 'Palma', 'MARES');
  select o.id into v_op2 from public.crm_oportunidades o where o.contacto_id = v_con and o.id <> v_op1;
  if v_op2 is null then raise exception 'FALLO 4: el segundo edificio no creó oportunidad'; end if;
  if (select count(*) from public.crm_contactos where telefono_norm = '699000101') <> 1 then raise exception 'FALLO 4: contacto duplicado'; end if;
  if (select texto from public.crm_actividades where oportunidad_id = v_op2) not like 'Contacto ya conocido%' then raise exception 'FALLO 4: texto'; end if;
  -- 5) Llamada IA sin dirección → a la más reciente abierta (op2), con novedad
  r := private.crm_entrada('{"fuente":"famulor","externo_id":"s10-a","telefono":"699000101","texto":"llamo otra vez"}');
  if r ->> 'estado' <> 'actividad' or (r ->> 'oportunidad_id')::uuid <> v_op2 then raise exception 'FALLO 5: %', r; end if;
  -- 6) Llamada IA con tercera dirección → nueva
  r := private.crm_entrada('{"fuente":"famulor","externo_id":"s10-b","telefono":"699000101","direccion":"Plaza España 1","municipio":"Palma"}');
  if r ->> 'estado' <> 'nueva' then raise exception 'FALLO 6: %', r; end if;
  if (select count(*) from public.crm_oportunidades where contacto_id = v_con) <> 3 then raise exception 'FALLO 6: no son 3'; end if;
  -- 6b) Mismo edificio en otro municipio → nueva; misma dirección con piso → la misma
  r := private.crm_entrada('{"fuente":"email","externo_id":"s10-d","telefono":"699000101","direccion":"Plaza España 1","municipio":"Inca"}');
  if r ->> 'estado' <> 'nueva' then raise exception 'FALLO 6b municipio: %', r; end if;
  r := private.crm_entrada('{"fuente":"email","externo_id":"s10-e","telefono":"699000101","direccion":"Pl. España, 1, 2º B","municipio":"Inca"}');
  if r ->> 'estado' <> 'actividad' then raise exception 'FALLO 6b piso: %', r; end if;
  -- 6c) Mismo correo con teléfono distinto → contacto nuevo (no se pierde el teléfono nuevo)
  r := private.crm_entrada('{"fuente":"email","externo_id":"s10-f","telefono":"699000103","email":"s10@ejemplo.invalid"}');
  r := private.crm_entrada('{"fuente":"email","externo_id":"s10-g","telefono":"699000104","email":"s10@ejemplo.invalid","direccion":"C/ Luna 9"}');
  if r ->> 'estado' <> 'nueva' or (select count(*) from public.crm_contactos where email_norm = 's10@ejemplo.invalid') <> 2 then raise exception 'FALLO 6c: %', r; end if;
  -- 6d) Oportunidad sin dirección no absorbe una entrada con dirección
  r := private.crm_entrada('{"fuente":"famulor","externo_id":"s10-h","telefono":"699000105"}');
  r := private.crm_entrada('{"fuente":"famulor","externo_id":"s10-i","telefono":"699000105","direccion":"C/ Sol 7"}');
  if r ->> 'estado' <> 'nueva' then raise exception 'FALLO 6d: %', r; end if;
  -- 7) Repetida
  r := private.crm_entrada('{"fuente":"famulor","externo_id":"s10-b","telefono":"699000101"}');
  if r ->> 'estado' <> 'repetida' then raise exception 'FALLO 7: %', r; end if;
  -- 8) Cambio de etapa borra la novedad
  update public.crm_oportunidades set etapa = 'contactado' where id = v_op1;
  if (select novedad_at from public.crm_oportunidades where id = v_op1) is not null then raise exception 'FALLO 8: novedad sigue'; end if;
  -- 9) Enlace al despacho por teléfono
  insert into public.crm_empresas (marca, nombre, segmento, telefono) values ('MARES', 'Despacho prueba S10', 'administrador', '699000109') returning id into v_emp;
  insert into public.web_contactos (nombre, telefono, direccion, marca) values ('Admin S10', '699000109', 'Carrer Major 2', 'MARES');
  if (select o.empresa_id from public.crm_oportunidades o join public.crm_contactos c on c.id = o.contacto_id where c.telefono_norm = '699000109') is distinct from v_emp
     or (select empresa_id from public.crm_contactos where telefono_norm = '699000109') is distinct from v_emp then raise exception 'FALLO 9: sin despacho'; end if;
  -- 10) Baja RGPD que vuelve a pedir por la web: oportunidad, contacto de baja y aviso
  insert into public.crm_exclusiones (marca, telefono_norm, motivo, canal) values ('MARES', '699000102', 'baja', 'prueba');
  insert into public.web_contactos (nombre, telefono, direccion, marca) values ('Baja S10', '699000102', 'C/ Sol 3', 'MARES');
  select o.id into v_op1 from public.crm_oportunidades o join public.crm_contactos c on c.id = o.contacto_id where c.telefono_norm = '699000102';
  if v_op1 is null then raise exception 'FALLO 10: sin oportunidad'; end if;
  if (select baja_at from public.crm_contactos where telefono_norm = '699000102') is null then raise exception 'FALLO 10: contacto sin baja'; end if;
  select texto into t from public.crm_actividades where oportunidad_id = v_op1;
  if t not like 'Ha vuelto a pedir%' then raise exception 'FALLO 10: texto %', t; end if;
  -- 11) Baja RGPD por llamada IA: historial con contenido, novedad y excluido=true
  r := private.crm_entrada('{"fuente":"famulor","externo_id":"s10-c","telefono":"699000102","texto":"quiero presupuesto"}');
  if r ->> 'estado' <> 'actividad' or (r ->> 'excluido')::boolean is not true or (r ->> 'oportunidad_id')::uuid <> v_op1 then raise exception 'FALLO 11: %', r; end if;
  if (select novedad_at from public.crm_oportunidades where id = v_op1) is null then raise exception 'FALLO 11: sin novedad'; end if;
  -- 12) ip_huella
  insert into public.web_contactos (nombre, telefono, ip_huella, marca) values ('IP S10', '699000108', 'abc', 'MARES');
  -- 13) Ningún dato cruzado de marca
  if exists (select 1 from public.crm_oportunidades where marca <> 'MARES' and contacto_id in (select id from public.crm_contactos where telefono_norm like '6990001%')) then raise exception 'FALLO 13'; end if;
end $$;

-- Bajada (copia de etapa215_crm_campana_down.sql)
-- etapa215_crm_campana_down
-- Vuelta atrás de etapa215: restaura las funciones de etapa193/196/197 tal como estaban y quita lo nuevo.
-- ANTES, volver a desplegar las Edge anteriores, que no usan las columnas que aquí se quitan: web-contacto v11 (usa
-- ip_huella desde v12; copia en central mares/09-sistemas/edge/web-contacto/index_v11.ts) y crm-resumen (usa novedad_at).

CREATE OR REPLACE FUNCTION private.crm_oportunidad_antes()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
    new.codigo := old.codigo;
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
end $function$;

CREATE OR REPLACE FUNCTION private.crm_desde_web()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
end $function$;

CREATE OR REPLACE FUNCTION private.crm_entrada(p jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_marca constant text := 'MARES';
  v_fuente text := p ->> 'fuente';
  v_origen text; v_tipo text; v_canal text; v_ext text;
  v_nombre text := left(nullif(btrim(p ->> 'nombre'), ''), 200);
  v_telefono text := left(nullif(btrim(p ->> 'telefono'), ''), 40);
  v_email text := left(nullif(lower(btrim(p ->> 'email')), ''), 254);
  v_dir text := left(nullif(btrim(p ->> 'direccion'), ''), 300);
  v_mun text := left(nullif(btrim(p ->> 'municipio'), ''), 120);
  v_titulo text := left(nullif(btrim(p ->> 'titulo'), ''), 200);
  v_texto text := left(nullif(btrim(p ->> 'texto'), ''), 4000);
  v_tel text; v_op uuid; v_cod text; v_con uuid; v_emp uuid;
begin
  if jsonb_typeof(p) is distinct from 'object' then raise exception 'crm_entrada: cuerpo no válido' using errcode = '22023'; end if;
  if v_fuente = 'famulor' then v_origen := 'llamada_ia'; v_tipo := 'llamada'; v_canal := 'llamada IA';
  elsif v_fuente = 'email' then v_origen := 'email'; v_tipo := 'email'; v_canal := 'correo';
  else raise exception 'crm_entrada: fuente no válida' using errcode = '22023';
  end if;
  v_ext := left(nullif(btrim(p ->> 'externo_id'), ''), 200);
  if v_ext is null then raise exception 'crm_entrada: falta externo_id' using errcode = '22023'; end if;
  v_ext := v_fuente || ':' || v_ext;
  v_tel := private.crm_tel_norm(v_telefono);
  if v_tel is null or length(v_tel) < 6 then v_tel := null; v_telefono := null; end if;
  if v_email !~ '^[^[:space:]@<>]+@[^[:space:]@<>]+\.[^[:space:]@<>]+$' then v_email := null; end if;
  if v_tel is null and v_email is null and v_texto is null then
    raise exception 'crm_entrada: sin teléfono, correo ni texto' using errcode = '22023';
  end if;

  -- Una sola entrada a la vez por externo_id y por contacto (evita duplicados con reintentos simultáneos)
  perform pg_advisory_xact_lock(hashtext('crm_entrada:' || v_ext));
  -- Un bloqueo por cada dato de contacto, siempre en el mismo orden (teléfono, correo)
  if v_tel is not null then perform pg_advisory_xact_lock(hashtext('crm_entrada_tel:' || v_tel)); end if;
  if v_email is not null then perform pg_advisory_xact_lock(hashtext('crm_entrada_mail:' || v_email)); end if;

  select a.oportunidad_id into v_op from public.crm_actividades a where a.marca = v_marca and a.externo_id = v_ext;
  if found then return jsonb_build_object('estado', 'repetida', 'oportunidad_id', v_op); end if;

  -- Excluido (RGPD): solo deja constancia, sin contenido, donde ya exista ficha
  if exists (select 1 from public.crm_exclusiones x where x.marca = v_marca
              and ((v_tel is not null and x.telefono_norm = v_tel) or (v_email is not null and x.email_norm = v_email))) then
    select o.id into v_op
      from public.crm_oportunidades o join public.crm_contactos c on c.id = o.contacto_id
     where o.marca = v_marca and ((v_tel is not null and c.telefono_norm = v_tel) or (v_email is not null and c.email_norm = v_email))
     order by (o.etapa not in ('ganado', 'perdido')) desc, o.creado_en desc limit 1;
    if v_op is null then
      select e.id into v_emp from public.crm_empresas e
       where e.marca = v_marca and ((v_tel is not null and e.telefono_norm = v_tel) or (v_email is not null and e.email_norm = v_email))
       order by e.creado_en limit 1;
    end if;
    if v_op is null and v_emp is null then return jsonb_build_object('estado', 'excluido_sin_ficha'); end if;
    insert into public.crm_actividades (marca, oportunidad_id, empresa_id, tipo, texto, externo_id)
    values (v_marca, v_op, v_emp, 'sistema',
            'Entrada de contacto excluido (RGPD) por ' || v_canal || ': no se crea oportunidad ni se guarda el contenido.', v_ext);
    return jsonb_build_object('estado', 'excluido', 'oportunidad_id', v_op, 'empresa_id', v_emp);
  end if;

  -- Misma persona con una oportunidad abierta: actividad
  if v_tel is not null or v_email is not null then
    select o.id, o.codigo into v_op, v_cod
      from public.crm_oportunidades o join public.crm_contactos c on c.id = o.contacto_id
     where o.marca = v_marca and o.etapa not in ('ganado', 'perdido')
       and ((v_tel is not null and c.telefono_norm = v_tel) or (v_email is not null and c.email_norm = v_email))
     order by o.creado_en desc limit 1;
  end if;
  if v_op is not null then
    insert into public.crm_actividades (marca, oportunidad_id, tipo, texto, externo_id)
    values (v_marca, v_op, v_tipo, left('Nueva entrada por ' || v_canal || ' del mismo contacto'
            || coalesce(' · ' || v_titulo, '') || coalesce(': ' || v_texto, ''), 4400), v_ext);
    return jsonb_build_object('estado', 'actividad', 'oportunidad_id', v_op, 'codigo', v_cod);
  end if;

  -- Nueva: contacto + oportunidad «nuevo» + actividad
  insert into public.crm_contactos (marca, nombre, telefono, email, consentimiento, base_legal)
  values (v_marca, v_nombre, v_telefono, v_email, false, 'solicitud del interesado (' || v_canal || ')')
  returning id into v_con;
  insert into public.crm_oportunidades (marca, titulo, contacto_id, direccion, municipio, etapa, origen)
  values (v_marca, coalesce(v_dir, v_titulo, v_nombre, v_email, v_telefono, 'Entrada por ' || v_canal), v_con, v_dir, v_mun, 'nuevo', v_origen)
  returning id, codigo into v_op, v_cod;
  insert into public.crm_actividades (marca, oportunidad_id, tipo, texto, externo_id)
  values (v_marca, v_op, v_tipo, left('Alta por ' || v_canal || coalesce(' · ' || v_titulo, '') || coalesce(': ' || v_texto, ''), 4400), v_ext);
  return jsonb_build_object('estado', 'nueva', 'oportunidad_id', v_op, 'codigo', v_cod);
end $function$;

drop function if exists private.crm_abierta(text, text, text, text);
drop function if exists private.crm_abierta(text, text, text, text, text);
drop function if exists private.crm_contacto_de(text, text, text);
drop function if exists private.crm_empresa_de(text, text, text);
drop function if exists private.crm_excluido(text, text, text);
drop function if exists private.crm_dir_norm(text);
drop index if exists public.crm_oportunidades_novedad;
alter table public.crm_oportunidades drop column if exists novedad_at;
drop index if exists public.web_contactos_ip_huella;
alter table public.web_contactos drop column if exists ip_huella;

do $$
begin
  if exists (select 1 from information_schema.columns where table_name = 'crm_oportunidades' and column_name = 'novedad_at')
     or exists (select 1 from information_schema.columns where table_name = 'web_contactos' and column_name = 'ip_huella')
     or to_regprocedure('private.crm_abierta(text,text,text,text)') is not null then
    raise exception 'FALLO bajada';
  end if;
  raise exception 'PRUEBA_OK_TODO';
end $$;
rollback;
