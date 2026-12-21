-- etapa216_presupuesto_mares_down · vuelta atrás de etapa216_presupuesto_mares (MAR-SIS-MEM-002).
-- Borra las tres tablas (con sus líneas: solo existen para el editor de Marès), las funciones y las políticas nuevas de
-- presupuestos, y deja crm_crear_presupuesto como en etapa196.
drop function if exists public.presupuesto_fachada_emitir(uuid, boolean);
drop function if exists public.presupuesto_fachada_totales(uuid);
drop function if exists private.rpu(numeric);
drop policy if exists presupuestos_comercial_mares_ver on public.presupuestos;
drop policy if exists presupuestos_comercial_mares_edicion on public.presupuestos;
drop table if exists public.presupuesto_lineas_fachada;
drop table if exists public.presupuesto_catalogo;
drop table if exists public.presupuesto_parametros;
drop function if exists private.presupuesto_fachada_sello();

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

