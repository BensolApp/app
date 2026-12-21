-- etapa198_marca_visitas_citas_down
-- Vuelta atrás de etapa198_marca_visitas_citas.sql: deja visitas y citas como en etapa171 (marca deducida
-- del cliente o del técnico), restaura disparadores, políticas, funciones y configuración D11, y quita las columnas.
-- Orden: primero lo que lee las columnas (funciones, políticas, disparadores), después las columnas.

-- Coherencia como antes
drop trigger if exists zz_d11_coherencia on public.visitas;
drop trigger if exists zz_d11_coherencia on public.citas;
create trigger zz_d11_coherencia before insert or update on public.citas
  for each row execute function private.d11_coherencia('cliente_id=marca_cliente', 'visita_id=marca_visita');
drop trigger if exists zz_d11_coherencia on public.presupuestos;
create trigger zz_d11_coherencia before insert or update on public.presupuestos
  for each row execute function private.d11_coherencia('marca', 'obra_id=marca_obra', 'cliente_id=marca_cliente', 'conjunto_reglas_id=marca_conjunto');
drop trigger if exists zz_d11_coherencia on public.crm_oportunidades;
create trigger zz_d11_coherencia before insert or update on public.crm_oportunidades
  for each row execute function private.d11_coherencia('marca', 'cliente_id=marca_cliente', 'empresa_id=marca_crm_empresa',
    'contacto_id=marca_crm_contacto', 'web_contacto_id=marca_web_contacto', 'presupuesto_id=marca_presupuesto', 'obra_id=marca_obra');

delete from private.d11_coherencia_cfg where tabla in ('visitas', 'crm_oportunidades');
update private.d11_coherencia_cfg set args = array['cliente_id=marca_cliente','visita_id=marca_visita'] where tabla = 'citas';
update private.d11_coherencia_cfg set args = array['marca','obra_id=marca_obra','cliente_id=marca_cliente','conjunto_reglas_id=marca_conjunto']
 where tabla = 'presupuestos';

-- RLS como antes
drop policy if exists d11_marca on public.visitas;
create policy d11_marca on public.visitas as restrictive for all to authenticated
  using (coalesce(private.marca_cliente(cliente_id), private.marca_empleado_user(tecnico_id)) = any ((select private.marcas_usuario())::text[]))
  with check (coalesce(private.marca_cliente(cliente_id), private.marca_empleado_user(tecnico_id)) = any ((select private.marcas_usuario())::text[]));
drop policy if exists d11_marca on public.citas;
create policy d11_marca on public.citas as restrictive for all to authenticated
  using (private.marca_cliente(cliente_id) = any ((select private.marcas_usuario())::text[]))
  with check (private.marca_cliente(cliente_id) = any ((select private.marcas_usuario())::text[]));

update private.d11_rls_cfg set expr = 'coalesce(private.marca_cliente(cliente_id), private.marca_empleado_user(tecnico_id))' where tabla = 'visitas';
update private.d11_rls_cfg set expr = 'private.marca_cliente(cliente_id)' where tabla = 'citas';

-- Funciones como antes
create or replace function private.marca_visita(p uuid)
 returns text language sql stable security definer set search_path to ''
as $$ select coalesce(c.marca, e.marca)::text from public.visitas v left join public.clientes_cache c on c.id = v.cliente_id left join public.empleados e on e.user_id = v.tecnico_id where v.id = $1 $$;
drop function if exists private.marca_cita(uuid);

-- Columnas (con sus índices y checks)
alter table public.visitas drop column if exists marca;
alter table public.citas drop column if exists marca;
