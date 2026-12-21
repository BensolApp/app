-- etapa218_presupuesto_mares_revision_down · vuelve a etapa216 (políticas, emitir con total con IVA) y quita guardar.
drop function if exists public.presupuesto_fachada_guardar(uuid, jsonb, uuid[], numeric, timestamptz);
drop policy if exists lineas_fachada_ver on public.presupuesto_lineas_fachada;
drop policy if exists lineas_fachada_alta on public.presupuesto_lineas_fachada;
drop policy if exists lineas_fachada_edicion on public.presupuesto_lineas_fachada;
drop policy if exists lineas_fachada_baja on public.presupuesto_lineas_fachada;
create policy lineas_fachada_ver on public.presupuesto_lineas_fachada for select to authenticated
  using (private.puede('comercial', 'ver', private.marca_presupuesto(presupuesto_id)));
create policy lineas_fachada_alta on public.presupuesto_lineas_fachada for insert to authenticated
  with check (private.puede('comercial', 'editar', private.marca_presupuesto(presupuesto_id)));
create policy lineas_fachada_edicion on public.presupuesto_lineas_fachada for update to authenticated
  using (private.puede('comercial', 'editar', private.marca_presupuesto(presupuesto_id)))
  with check (private.puede('comercial', 'editar', private.marca_presupuesto(presupuesto_id)));
create policy lineas_fachada_baja on public.presupuesto_lineas_fachada for delete to authenticated
  using (private.puede('comercial', 'editar', private.marca_presupuesto(presupuesto_id)));

create policy presupuestos_comercial_mares_edicion on public.presupuestos for update to authenticated
  using (marca = 'MARES' and private.puede('comercial', 'editar', 'MARES'))
  with check (marca = 'MARES' and private.puede('comercial', 'editar', 'MARES'));

create or replace function public.presupuesto_fachada_emitir(p_presupuesto uuid, p_definitivo boolean default false)
 returns jsonb language plpgsql security definer set search_path to ''
as $$
declare v_marca text; t jsonb;
begin
  select marca into v_marca from public.presupuestos where id = p_presupuesto for update;
  if not found or not (v_marca = any (private.marcas_usuario()::text[])) then raise exception 'El presupuesto no existe.' using errcode = 'P0002'; end if;
  if not private.puede('comercial', 'editar', v_marca) then
    raise exception 'Sin permiso para emitir presupuestos de esta marca.' using errcode = '42501';
  end if;
  t := public.presupuesto_fachada_totales(p_presupuesto);
  if (t ->> 'lineas')::int = 0 then raise exception 'El presupuesto no tiene líneas.' using errcode = '22023'; end if;
  if p_definitivo and (t ->> 'precios_provisionales')::boolean then
    raise exception 'PDF definitivo bloqueado: los precios de % siguen marcados como provisionales.', v_marca using errcode = '22023';
  end if;
  if p_definitivo and (t ->> 'sin_precio')::int > 0 then
    raise exception 'PDF definitivo bloqueado: % partida(s) sin precio.', t ->> 'sin_precio' using errcode = '22023';
  end if;
  update public.presupuestos
     set total_venta = (t ->> 'total')::numeric, updated_at = now(),
         ajustes = ajustes || jsonb_build_object('precios_provisionales', not p_definitivo,
           'ultimo_pdf', jsonb_build_object('at', now(), 'por', auth.uid(), 'definitivo', p_definitivo, 'base', t -> 'base', 'total', t -> 'total'))
   where id = p_presupuesto;
  return t;
end $$;
revoke all on function public.presupuesto_fachada_emitir(uuid, boolean) from public, anon;
grant execute on function public.presupuesto_fachada_emitir(uuid, boolean) to authenticated, service_role;

