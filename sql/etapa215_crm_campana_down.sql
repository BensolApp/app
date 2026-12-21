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
