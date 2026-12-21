-- Prueba de etapa210 (no deja rastro: BEGIN … ROLLBACK). Necesita etapa210 aplicada.
-- Simula a un empleado con sesión (rol authenticated + claims) y comprueba:
--   1) entrada con id del móvil; repetir el mismo id choca (23505) y no duplica;
--   2) salida con salida_cliente_id; el mismo id no puede usarse en otra fila;
--   3) la fila guarda el id y sigue habiendo 1 fichaje.
begin;
do $$
declare v_emp uuid; v_uid uuid; v_id uuid := gen_random_uuid(); v_sal uuid := gen_random_uuid(); n int;
begin
  select e.id, e.user_id into v_emp, v_uid from public.empleados e
   where e.user_id is not null and e.activo and coalesce(e.rol,'') not in ('admin')
     and not exists (select 1 from public.fichajes f where f.empleado_id = e.id and f.salida is null)
   limit 1;
  if v_emp is null then raise notice 'sin empleado libre para probar'; return; end if;
  perform set_config('request.jwt.claims', json_build_object('sub', v_uid, 'role', 'authenticated')::text, true);
  set local role authenticated;
  insert into public.fichajes (id, empleado_id, geo_motivo) values (v_id, v_emp, 'sin_gps');
  begin
    insert into public.fichajes (id, empleado_id, geo_motivo) values (v_id, v_emp, 'sin_gps');
    raise exception 'FALLO: el mismo id entró dos veces';
  exception when unique_violation then null;
  end;
  update public.fichajes set salida = now(), salida_cliente_id = v_sal, salida_geo_motivo = 'sin_gps'
   where id = v_id and salida is null;
  select count(*) into n from public.fichajes where salida_cliente_id = v_sal and id = v_id and salida is not null;
  if n <> 1 then raise exception 'FALLO: la salida no guardó salida_cliente_id'; end if;
  begin
    insert into public.fichajes (empleado_id, salida_cliente_id) values (v_emp, v_sal);
    raise exception 'FALLO: salida_cliente_id repetido';
  exception when unique_violation then null;
  end;
  select count(*) into n from public.fichajes where id = v_id;
  if n <> 1 then raise exception 'FALLO: duplicado'; end if;
  reset role;
  raise notice 'etapa210 OK';
end $$;
rollback;
