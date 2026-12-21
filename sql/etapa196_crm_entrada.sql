-- etapa196_crm_entrada
-- CRM de Marès (MAR-SIS-MEM-001 §3 A2, A3, A6, A7; iteración I4).
--  1) private.crm_entrada(jsonb): alta de una entrada externa (Famulor → origen 'llamada_ia'; correo de info@ →
--     origen 'email'). Siempre marca MARES. Idempotente por externo_id ('famulor:<call_id>' / 'email:<message_id>',
--     único en crm_actividades). Si el teléfono o el correo está en crm_exclusiones: solo una actividad «entrada de
--     contacto excluido» (sin guardar el contenido) en su oportunidad o administrador, si existe; nunca crea
--     oportunidad ni contacto. Si hay una oportunidad abierta del mismo teléfono/correo: actividad. Si no: contacto +
--     oportunidad 'nuevo' + actividad. Lo usa la Edge crm-entrada (service role) por el envoltorio
--     public.crm_entrada(jsonb), que solo puede ejecutar service_role. A1 (disparador de web_contactos) no se toca.
--  2) A7: crm_exclusiones normaliza teléfono/correo al guardar (mismo criterio que crm_contactos) y marca baja_at en
--     los contactos MARES con ese teléfono o correo.
--  3) A6: public.crm_crear_presupuesto(oportunidad): crea un presupuesto marca MARES (sin cliente: cliente_id es
--     opcional y así no aparece ningún cliente Marès en el tablero de la app BENSOL), con ajustes
--     {precios_provisionales: true}, lo enlaza en la oportunidad y deja actividad. Idempotente (si ya tiene
--     presupuesto, lo devuelve). Exige permiso comercial crear+editar en MARES.
-- Vuelta atrás: etapa196_crm_entrada_down.sql. Prueba (BEGIN…ROLLBACK): etapa196_crm_entrada_prueba.sql.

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
revoke all on function private.crm_entrada(jsonb) from public, anon, authenticated;
grant execute on function private.crm_entrada(jsonb) to service_role;

create or replace function public.crm_entrada(p jsonb)
 returns jsonb language sql security definer set search_path to ''
as $$ select private.crm_entrada(p) $$;
revoke all on function public.crm_entrada(jsonb) from public, anon, authenticated;
grant execute on function public.crm_entrada(jsonb) to service_role;

-- 2) A7: exclusiones normalizadas y baja en los contactos
create or replace function private.crm_exclusion_antes()
 returns trigger language plpgsql set search_path to ''
as $$
begin
  new.email_norm := nullif(lower(btrim(new.email_norm)), '');
  new.telefono_norm := private.crm_tel_norm(new.telefono_norm);
  return new;
end $$;
create or replace function private.crm_exclusion_despues()
 returns trigger language plpgsql security definer set search_path to ''
as $$
begin
  update public.crm_contactos c set baja_at = now()
   where c.marca = new.marca and c.baja_at is null
     and ((new.email_norm is not null and c.email_norm = new.email_norm)
       or (new.telefono_norm is not null and c.telefono_norm = new.telefono_norm));
  return null;
end $$;
revoke all on function private.crm_exclusion_antes(), private.crm_exclusion_despues() from public, anon, authenticated;
create trigger crm_exclusion_antes before insert or update of email_norm, telefono_norm on public.crm_exclusiones
  for each row execute function private.crm_exclusion_antes();
create trigger crm_exclusion_despues after insert or update of email_norm, telefono_norm on public.crm_exclusiones
  for each row execute function private.crm_exclusion_despues();

-- 3) A6: presupuesto Marès desde la oportunidad (precios provisionales)
create or replace function public.crm_crear_presupuesto(p_oportunidad uuid)
 returns jsonb language plpgsql security definer set search_path to ''
as $$
declare o record; v_pre uuid;
begin
  if not (private.puede('comercial', 'crear', 'MARES') and private.puede('comercial', 'editar', 'MARES')) then
    raise exception 'Sin permiso para crear presupuestos de Marès.' using errcode = '42501';
  end if;
  select op.id, op.codigo, op.titulo, op.direccion, op.presupuesto_id into o
    from public.crm_oportunidades op where op.id = p_oportunidad and op.marca = 'MARES' for update;
  if not found then raise exception 'La oportunidad no existe.' using errcode = 'P0002'; end if;
  if o.presupuesto_id is not null then return jsonb_build_object('presupuesto_id', o.presupuesto_id, 'nuevo', false); end if;
  insert into public.presupuestos (marca, categoria, titulo, estado, ajustes)
  values ('MARES', 'fachada', left(o.codigo || ' · ' || coalesce(o.titulo, o.direccion, 'Fachada'), 200), 'revisar',
          jsonb_build_object('origen', 'crm', 'oportunidad', o.codigo, 'precios_provisionales', true))
  returning id into v_pre;
  update public.crm_oportunidades set presupuesto_id = v_pre where id = o.id;
  insert into public.crm_actividades (marca, oportunidad_id, tipo, texto)
  values ('MARES', o.id, 'sistema', 'Presupuesto Marès creado (precios provisionales).');
  return jsonb_build_object('presupuesto_id', v_pre, 'nuevo', true);
end $$;
revoke all on function public.crm_crear_presupuesto(uuid) from public, anon;
grant execute on function public.crm_crear_presupuesto(uuid) to authenticated, service_role;
