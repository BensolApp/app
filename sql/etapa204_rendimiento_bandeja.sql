-- etapa204 · Rendimiento de la bandeja (v_inicio_bandeja → v_conciliacion_propuestas).
-- Las políticas de administración de tesorería llamaban a es_admin() fila a fila; con el plan
-- anidado de v_conciliacion_propuestas eran ~37.600 llamadas (12,4 s > límite de 8 s de la API).
-- Se envuelve en (select …) para evaluarla una vez por consulta. Misma lógica: no cambia quién ve qué.
-- Medido como admin: v_inicio_bandeja 12.448 ms → 226 ms; v_conciliacion_propuestas (Tesorería) 12.371 ms → 220 ms.
-- es_admin() no depende de la fila: (select …) la evalúa una vez por consulta (initPlan) en lugar de una por fila.
alter policy teso_conciliacion_select on public.teso_conciliacion using ((select public.es_admin()));
alter policy teso_conciliacion_escribir on public.teso_conciliacion
  using ((select public.es_admin()) and not public.teso_cuenta_ajena((select m.cuenta_id from public.teso_movimientos m where m.id = teso_conciliacion.movimiento_id)))
  with check ((select public.es_admin()) and not public.teso_cuenta_ajena((select m.cuenta_id from public.teso_movimientos m where m.id = teso_conciliacion.movimiento_id)));
alter policy teso_cuentas_select on public.teso_cuentas using ((select public.es_admin()));
alter policy teso_gastos_admin on public.teso_gastos using ((select public.es_admin())) with check ((select public.es_admin()));
alter policy teso_movimientos_select on public.teso_movimientos
  using ((select public.es_admin()) and ((not public.teso_cuenta_ajena(cuenta_id)) or (estado = 'clasificado' and tipo is distinct from 'personal')));
alter policy teso_movimientos_escribir on public.teso_movimientos
  using ((select public.es_admin()) and not public.teso_cuenta_ajena(cuenta_id))
  with check ((select public.es_admin()) and not public.teso_cuenta_ajena(cuenta_id));
alter policy teso_terceros_admin on public.teso_terceros using ((select public.es_admin())) with check ((select public.es_admin()));
