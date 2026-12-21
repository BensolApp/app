-- etapa197_crm_entrada_ajustes_prueba
-- Prueba de etapa197 en una transacción que nunca se confirma: aplica la subida (copia literal), comprueba que un
-- teléfono no normalizable no se guarda, que un contacto nuevo o editado con dato excluido queda con baja_at y que la
-- entrada sigue funcionando; aplica la bajada. Datos ficticios. Resultado esperado: ERROR «PRUEBA_OK_TODO».
begin;

-- 1) Subida (copia de etapa197_crm_entrada_ajustes.sql)
-- etapa197_crm_entrada_ajustes
-- CRM de Marès (MAR-SIS-MEM-001, I4): ajustes de la revisión de etapa196.
--  1) private.crm_entrada: un teléfono que no se normaliza (p. ej. «anonymous») no se guarda en el contacto; bloqueo
--     por teléfono y por correo por separado y en orden fijo (dos entradas simultáneas de la misma persona por canales
--     distintos ya no crean dos oportunidades).
--  2) crm_contactos: al crear un contacto (o cambiarle teléfono/correo) que está en crm_exclusiones, queda con baja_at
--     (p. ej. el que crea el formulario web, A1, que no se toca). Así baja_at siempre refleja la exclusión.
--  3) Normaliza las exclusiones anteriores a etapa196 (hoy 0 filas; por si acaso) y marca sus contactos.
-- Vuelta atrás: etapa197_crm_entrada_ajustes_down.sql. Prueba (BEGIN…ROLLBACK): etapa197_crm_entrada_ajustes_prueba.sql.

-- 1) Entrada externa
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
end $$;

-- 2) Contacto nuevo o con datos cambiados que ya está excluido → baja_at
create or replace function private.crm_contacto_excluido()
 returns trigger language plpgsql security definer set search_path to ''
as $$
begin
  -- En un BEFORE las columnas generadas (email_norm, telefono_norm) aún no están calculadas: se calculan aquí igual
  if new.baja_at is null and exists (select 1 from public.crm_exclusiones x where x.marca = new.marca
       and ((x.email_norm = nullif(lower(btrim(new.email)), '')) or (x.telefono_norm = private.crm_tel_norm(new.telefono)))) then
    new.baja_at := now();
  end if;
  return new;
end $$;
revoke all on function private.crm_contacto_excluido() from public, anon, authenticated;
create trigger crm_contacto_excluido before insert or update of telefono, email on public.crm_contactos
  for each row execute function private.crm_contacto_excluido();

-- 3) Exclusiones anteriores (el disparador de etapa196 normaliza y marca los contactos)
update public.crm_exclusiones set email_norm = email_norm, telefono_norm = telefono_norm
 where email_norm is distinct from nullif(lower(btrim(email_norm)), '') or telefono_norm is distinct from private.crm_tel_norm(telefono_norm);

-- 2) Pruebas
do $$
declare r jsonb; v_c uuid;
begin
  set local role service_role;
  r := public.crm_entrada('{"fuente":"famulor","externo_id":"P197-1","telefono":"anonymous","email":"p197@example.com","texto":"oculto"}');
  if r ->> 'estado' <> 'nueva' or exists (select 1 from public.crm_contactos where email_norm = 'p197@example.com' and telefono is not null) then raise exception 'FALLO 1: %', r; end if;
  r := public.crm_entrada('{"fuente":"email","externo_id":"<p197-b@example.com>","email":"P197@example.com","texto":"segundo"}');
  if r ->> 'estado' <> 'actividad' then raise exception 'FALLO 1b: %', r; end if;
  reset role;
  raise notice 'OK 1 · teléfono no válido no se guarda; dedupe intacto';
  insert into public.crm_exclusiones (marca, telefono_norm, email_norm, motivo, canal) values ('MARES', '699 197 002', null, 'baja', 'prueba'), ('MARES', null, 'Otro197@Example.com', 'baja', 'prueba');
  insert into public.crm_contactos (marca, nombre, telefono) values ('MARES', 'P197 web', '+34699197002') returning id into v_c;
  if (select baja_at from public.crm_contactos where id = v_c) is null then raise exception 'FALLO 2: contacto nuevo excluido sin baja'; end if;
  insert into public.crm_contactos (marca, nombre, telefono) values ('MARES', 'P197 libre', '699197003') returning id into v_c;
  if (select baja_at from public.crm_contactos where id = v_c) is not null then raise exception 'FALLO 3: baja indebida'; end if;
  update public.crm_contactos set email = 'otro197@example.com' where id = v_c;
  if (select baja_at from public.crm_contactos where id = v_c) is null then raise exception 'FALLO 4: cambio a correo excluido sin baja'; end if;
  raise notice 'OK 2-4 · baja automática al crear o editar';
end $$;

-- 3) Bajada (copia de etapa197_crm_entrada_ajustes_down.sql)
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

do $$
begin
  if exists (select 1 from pg_trigger where tgname = 'crm_contacto_excluido') or exists (select 1 from pg_proc where proname = 'crm_contacto_excluido')
     or position('crm_entrada_contacto:' in pg_get_functiondef('private.crm_entrada(jsonb)'::regprocedure)) = 0 then raise exception 'FALLO 5: bajada incompleta'; end if;
  raise exception 'PRUEBA_OK_TODO';
end $$;
rollback;
