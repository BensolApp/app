-- etapa204 · deshacer: políticas como estaban (es_admin() sin envolver).
alter policy teso_conciliacion_select on public.teso_conciliacion using (public.es_admin());
alter policy teso_conciliacion_escribir on public.teso_conciliacion
  using (public.es_admin() and not public.teso_cuenta_ajena((select m.cuenta_id from public.teso_movimientos m where m.id = teso_conciliacion.movimiento_id)))
  with check (public.es_admin() and not public.teso_cuenta_ajena((select m.cuenta_id from public.teso_movimientos m where m.id = teso_conciliacion.movimiento_id)));
alter policy teso_cuentas_select on public.teso_cuentas using (public.es_admin());
alter policy teso_gastos_admin on public.teso_gastos using (public.es_admin()) with check (public.es_admin());
alter policy teso_movimientos_select on public.teso_movimientos
  using (public.es_admin() and ((not public.teso_cuenta_ajena(cuenta_id)) or (estado = 'clasificado' and tipo is distinct from 'personal')));
alter policy teso_movimientos_escribir on public.teso_movimientos
  using (public.es_admin() and not public.teso_cuenta_ajena(cuenta_id))
  with check (public.es_admin() and not public.teso_cuenta_ajena(cuenta_id));
alter policy teso_terceros_admin on public.teso_terceros using (public.es_admin()) with check (public.es_admin());
