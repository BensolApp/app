-- etapa196_crm_entrada_prueba
-- Prueba de etapa196 en una transacción que nunca se confirma: aplica la subida (copia literal), prueba la entrada
-- externa como service_role (alta, idempotencia, dedupe, correo, exclusión con y sin ficha, errores), que anon y
-- authenticated no pueden llamarla, la baja automática de contactos al excluir, crm_crear_presupuesto (admin MARES sí,
-- usuario solo BENSOL no, idempotente) y aplica la bajada. Datos ficticios (teléfonos 69919600x, @example.com).
-- Resultado esperado: ERROR «PRUEBA_OK_TODO» (todo deshecho). Cualquier otro error = fallo.
begin;

-- 1) Subida (copia de etapa196_crm_entrada.sql)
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

-- 2) Pruebas
do $$
declare r jsonb; r2 jsonb; v_op uuid; v_n int; v_ok boolean; v_admin uuid; v_bensol uuid; v_pre uuid;
begin
  set local role service_role;
  -- 2.1 Alta por llamada IA
  r := public.crm_entrada('{"fuente":"famulor","externo_id":"P196-1","nombre":"Prueba 196","telefono":"+34 699 196 001","direccion":"C/ Prueba 196, 1","municipio":"Palma","titulo":"Fisuras en fachada","texto":"Resumen de la llamada"}');
  if r ->> 'estado' <> 'nueva' then raise exception 'FALLO 1: %', r; end if;
  v_op := (r ->> 'oportunidad_id')::uuid;
  if not exists (select 1 from public.crm_oportunidades where id = v_op and marca = 'MARES' and etapa = 'nuevo' and origen = 'llamada_ia' and codigo like 'MAR-OP-%') then raise exception 'FALLO 1b'; end if;
  if (select count(*) from public.crm_actividades where oportunidad_id = v_op and tipo = 'llamada' and externo_id = 'famulor:P196-1') <> 1 then raise exception 'FALLO 1c'; end if;
  raise notice 'OK 1 · alta llamada IA %', r ->> 'codigo';
  -- 2.2 Idempotencia
  r2 := public.crm_entrada('{"fuente":"famulor","externo_id":"P196-1","telefono":"699196001","texto":"otra vez"}');
  if r2 ->> 'estado' <> 'repetida' or (r2 ->> 'oportunidad_id')::uuid <> v_op then raise exception 'FALLO 2: %', r2; end if;
  raise notice 'OK 2 · repetida';
  -- 2.3 Dedupe por teléfono (otra llamada) y por correo (otro formato de teléfono)
  r2 := public.crm_entrada('{"fuente":"famulor","externo_id":"P196-2","telefono":"0034699196001","texto":"segunda llamada"}');
  if r2 ->> 'estado' <> 'actividad' or (r2 ->> 'oportunidad_id')::uuid <> v_op then raise exception 'FALLO 3: %', r2; end if;
  if (select count(*) from public.crm_oportunidades o join public.crm_contactos c on c.id = o.contacto_id where c.telefono_norm = '699196001') <> 1 then raise exception 'FALLO 3b'; end if;
  raise notice 'OK 3 · dedupe por teléfono';
  -- 2.4 Correo nuevo y dedupe por correo
  r2 := public.crm_entrada('{"fuente":"email","externo_id":"<p196-a@example.com>","nombre":"Correo 196","email":"Prueba196@Example.com","titulo":"Presupuesto fachada","texto":"Hola, quiero presupuesto"}');
  if r2 ->> 'estado' <> 'nueva' or not exists (select 1 from public.crm_oportunidades where id = (r2 ->> 'oportunidad_id')::uuid and origen = 'email' and titulo = 'Presupuesto fachada') then raise exception 'FALLO 4: %', r2; end if;
  r := public.crm_entrada('{"fuente":"email","externo_id":"<p196-b@example.com>","email":"prueba196@example.com","texto":"Segundo correo"}');
  if r ->> 'estado' <> 'actividad' or r ->> 'oportunidad_id' <> r2 ->> 'oportunidad_id' then raise exception 'FALLO 4b: %', r; end if;
  raise notice 'OK 4 · correo y dedupe por correo';
  -- 2.5 Errores de entrada
  v_n := 0;
  begin perform public.crm_entrada('{"fuente":"otra","externo_id":"x","telefono":"699196009"}'); exception when invalid_parameter_value then v_n := v_n + 1; end;
  begin perform public.crm_entrada('{"fuente":"famulor","telefono":"699196009"}'); exception when invalid_parameter_value then v_n := v_n + 1; end;
  begin perform public.crm_entrada('{"fuente":"famulor","externo_id":"x"}'); exception when invalid_parameter_value then v_n := v_n + 1; end;
  begin perform public.crm_entrada('[1]'); exception when invalid_parameter_value then v_n := v_n + 1; end;
  if v_n <> 4 then raise exception 'FALLO 5: % de 4 errores', v_n; end if;
  raise notice 'OK 5 · entradas no válidas rechazadas';
  reset role;

  -- 2.6 Exclusión: normaliza, da de baja al contacto y la siguiente entrada solo deja constancia
  insert into public.crm_exclusiones (marca, telefono_norm, motivo, canal) values ('MARES', '+34 699 196 001', 'baja', 'prueba');
  if not exists (select 1 from public.crm_exclusiones where telefono_norm = '699196001' and canal = 'prueba') then raise exception 'FALLO 6: sin normalizar'; end if;
  if exists (select 1 from public.crm_contactos where telefono_norm = '699196001' and baja_at is null) then raise exception 'FALLO 6b: contacto sin baja'; end if;
  set local role service_role;
  r := public.crm_entrada('{"fuente":"famulor","externo_id":"P196-3","telefono":"699196001","texto":"CONTENIDO_SECRETO"}');
  if r ->> 'estado' <> 'excluido' or (r ->> 'oportunidad_id')::uuid <> v_op then raise exception 'FALLO 6c: %', r; end if;
  if exists (select 1 from public.crm_actividades where texto like '%CONTENIDO_SECRETO%') then raise exception 'FALLO 6d: guardó contenido'; end if;
  reset role;
  insert into public.crm_exclusiones (marca, email_norm, motivo, canal) values ('MARES', ' Nadie196@Example.com ', 'baja', 'prueba');
  set local role service_role;
  select count(*) into v_n from public.crm_oportunidades;
  r := public.crm_entrada('{"fuente":"email","externo_id":"<p196-c@example.com>","email":"nadie196@example.com","texto":"x"}');
  if r ->> 'estado' <> 'excluido_sin_ficha' or (select count(*) from public.crm_oportunidades) <> v_n
     or exists (select 1 from public.crm_contactos where email_norm = 'nadie196@example.com') then raise exception 'FALLO 6e: %', r; end if;
  reset role;
  raise notice 'OK 6 · exclusión';

  -- 2.7 anon y authenticated no pueden llamar a la entrada
  v_n := 0;
  set local role anon;
  begin perform public.crm_entrada('{"fuente":"famulor","externo_id":"P196-9","telefono":"699196009"}'); exception when insufficient_privilege then v_n := v_n + 1; end;
  reset role; set local role authenticated;
  begin perform public.crm_entrada('{"fuente":"famulor","externo_id":"P196-9","telefono":"699196009"}'); exception when insufficient_privilege then v_n := v_n + 1; end;
  begin perform private.crm_entrada('{"fuente":"famulor","externo_id":"P196-9","telefono":"699196009"}'); exception when insufficient_privilege then v_n := v_n + 1; end;
  reset role;
  if v_n <> 3 then raise exception 'FALLO 7: % de 3 bloqueos', v_n; end if;
  raise notice 'OK 7 · sin acceso anon/authenticated';

  -- 2.8 Presupuesto Marès desde la oportunidad
  select um.user_id into v_admin from public.usuario_marcas um where um.marca = 'MARES' and um.rol = 'admin' limit 1;
  select um.user_id into v_bensol from public.usuario_marcas um where um.marca = 'BENSOL' and um.rol <> 'admin'
     and not exists (select 1 from public.usuario_marcas m where m.user_id = um.user_id and m.marca = 'MARES') limit 1;
  perform set_config('request.jwt.claims', json_build_object('sub', v_bensol, 'role', 'authenticated')::text, true);
  set local role authenticated;
  v_ok := false;
  begin perform public.crm_crear_presupuesto(v_op); exception when insufficient_privilege then v_ok := true; end;
  if not v_ok then raise exception 'FALLO 8: usuario solo BENSOL creó presupuesto Marès'; end if;
  reset role;
  perform set_config('request.jwt.claims', json_build_object('sub', v_admin, 'role', 'authenticated')::text, true);
  set local role authenticated;
  r := public.crm_crear_presupuesto(v_op);
  v_pre := (r ->> 'presupuesto_id')::uuid;
  if not (r ->> 'nuevo')::boolean then raise exception 'FALLO 8b: %', r; end if;
  r2 := public.crm_crear_presupuesto(v_op);
  if (r2 ->> 'nuevo')::boolean or (r2 ->> 'presupuesto_id')::uuid <> v_pre then raise exception 'FALLO 8c: %', r2; end if;
  if not exists (select 1 from public.presupuestos where id = v_pre and marca = 'MARES' and cliente_id is null and (ajustes ->> 'precios_provisionales')::boolean)
     or not exists (select 1 from public.crm_oportunidades where id = v_op and presupuesto_id = v_pre) then raise exception 'FALLO 8d'; end if;
  reset role;
  raise notice 'OK 8 · presupuesto Marès';
end $$;

-- 3) Bajada (copia de etapa196_crm_entrada_down.sql)
-- etapa196_crm_entrada_down
-- Vuelta atrás de etapa196_crm_entrada.sql: quita la entrada externa (public/private.crm_entrada), los disparadores de
-- crm_exclusiones y public.crm_crear_presupuesto. No borra datos: las oportunidades, actividades, presupuestos y bajas
-- ya creados se conservan. Antes, quitar la Edge crm-entrada (o dejará de funcionar con error 500).
drop function if exists public.crm_crear_presupuesto(uuid);
drop trigger if exists crm_exclusion_despues on public.crm_exclusiones;
drop trigger if exists crm_exclusion_antes on public.crm_exclusiones;
drop function if exists private.crm_exclusion_despues();
drop function if exists private.crm_exclusion_antes();
drop function if exists public.crm_entrada(jsonb);
drop function if exists private.crm_entrada(jsonb);

do $$
begin
  if exists (select 1 from pg_proc where proname in ('crm_entrada', 'crm_crear_presupuesto', 'crm_exclusion_antes', 'crm_exclusion_despues'))
     or exists (select 1 from pg_trigger where tgname like 'crm_exclusion_%') then raise exception 'FALLO 9: la bajada dejó restos'; end if;
  raise exception 'PRUEBA_OK_TODO';
end $$;
rollback;
