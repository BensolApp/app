-- etapa197_crm_entrada_ajustes_down
-- Vuelta atrás de etapa197_crm_entrada_ajustes.sql: quita el disparador crm_contacto_excluido y deja private.crm_entrada
-- como en etapa196. No toca datos (las bajas y exclusiones normalizadas se quedan).
drop trigger if exists crm_contacto_excluido on public.crm_contactos;
drop function if exists private.crm_contacto_excluido();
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
  if v_tel is not null and length(v_tel) < 6 then v_tel := null; v_telefono := null; end if;
  if v_email !~ '^[^[:space:]@<>]+@[^[:space:]@<>]+\.[^[:space:]@<>]+$' then v_email := null; end if;
  if v_tel is null and v_email is null and v_texto is null then
    raise exception 'crm_entrada: sin teléfono, correo ni texto' using errcode = '22023';
  end if;

  -- Una sola entrada a la vez por externo_id y por contacto (evita duplicados con reintentos simultáneos)
  perform pg_advisory_xact_lock(hashtext('crm_entrada:' || v_ext));
  perform pg_advisory_xact_lock(hashtext('crm_entrada_contacto:' || coalesce(v_tel, v_email, v_ext)));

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
end $$;
