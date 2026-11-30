-- =============================================================================
-- etapa116_precios_solo_costes
--
-- QUÉ HACE: los precios, importes y costes solo los leen quienes ven costes
-- (ve_costes(): Administración y presupuestos). Encargados, operarios y
-- colaboradores siguen viendo las filas que necesitan, sin esas columnas.
-- Ya estaban limitados antes de esta etapa: presupuestos y líneas (motor),
-- productos, tarifas, mano_obra, ratios, partidas_items, politica_descuentos,
-- empleado_costes, coste_hora_de / coste_hora_externo y las vistas
-- v_obra_economia*. (Excepción pendiente de decidir: el colaborador sigue
-- leyendo sus propios presupuestos con importes.)
--
--   1. Bases de precios (partida_bases, _capitulos, _conceptos, _descompuestos):
--      lectura solo es_motor() (= ve_costes()). buscar_partidas y
--      descompuesto_partida siguen la RLS (security invoker).
--   2. Columnas de precio fuera del SELECT de authenticated (privilegios por
--      columna; INSERT/UPDATE no cambian):
--        obra_partidas.precio, parte_materiales.importe,
--        material_pedidos.importe, obra_documentos.importe.
--      Para quien ve costes, vistas con el precio por id (filtran ve_costes()):
--        obra_partidas_precios(id, obra_id, codigo, precio),
--        obra_documentos_importes(id, obra_id, importe).
--      Los precios de obra_partidas los fija Administración con
--      fijar_precios_obra(obra, {codigo: precio}) (un upsert que incluya
--      `precio` necesitaría leer esa columna).
--   3. obra_costes: ver, crear, cambiar y borrar solo ve_costes(). Los
--      disparadores que la rellenan (security definer) no cambian.
--   4. listas_compra (heredado): lectura solo ve_costes().
--   anon: sin permisos nuevos.
--
-- CÓMO REVERTIR:
--   -- 1
--   alter policy partida_bases_lectura on public.partida_bases using (es_jefe() or es_motor());
--   (igual en partida_capitulos_lectura, partida_conceptos_lectura, partida_descompuestos_lectura)
--   -- 2
--   grant select on public.obra_partidas, public.parte_materiales,
--     public.material_pedidos, public.obra_documentos to authenticated;
--   drop view if exists public.obra_partidas_precios, public.obra_documentos_importes;
--   drop function if exists public.fijar_precios_obra(uuid, jsonb);
--   -- 3
--   alter policy obra_costes_select on public.obra_costes using (ve_costes() or creado_por = empleado_id_actual());
--   alter policy obra_costes_update on public.obra_costes using (ve_costes() or creado_por = empleado_id_actual()) with check (ve_costes() or creado_por = empleado_id_actual());
--   alter policy obra_costes_delete on public.obra_costes using (ve_costes() or creado_por = empleado_id_actual());
--   alter policy obra_costes_insert on public.obra_costes with check (es_comercial());
--   -- 4
--   alter policy listas_compra_ver on public.listas_compra using (es_comercial());
-- =============================================================================

-- 1. Bases de precios ---------------------------------------------------------
alter policy partida_bases_lectura         on public.partida_bases         using (es_motor());
alter policy partida_capitulos_lectura     on public.partida_capitulos     using (es_motor());
alter policy partida_conceptos_lectura     on public.partida_conceptos     using (es_motor());
alter policy partida_descompuestos_lectura on public.partida_descompuestos using (es_motor());

-- 2. Columnas de precio --------------------------------------------------------
revoke select on public.obra_partidas from authenticated;
grant select (id, obra_id, capitulo_id, codigo, resumen, unidad, medicion, origen, a_mano, orden, created_at)
  on public.obra_partidas to authenticated;

revoke select on public.parte_materiales from authenticated;
grant select (id, parte_id, nombre, cantidad, compra, creado_en)
  on public.parte_materiales to authenticated;

revoke select on public.material_pedidos from authenticated;
grant select (id, texto, tipo, obra_id, urgente, voz, pedido_por, creado_en, lleva_id, hecho_en, hecho_por)
  on public.material_pedidos to authenticated;

revoke select on public.obra_documentos from authenticated;
grant select (id, obra_id, tipo, proveedor, fecha, nota, ruta, nombre, mime, bytes, es_imagen, subido_por, creado_en)
  on public.obra_documentos to authenticated;

create or replace view public.obra_partidas_precios as
  select p.id, p.obra_id, p.codigo, p.precio from public.obra_partidas p where public.ve_costes();
create or replace view public.obra_documentos_importes as
  select d.id, d.obra_id, d.importe from public.obra_documentos d where public.ve_costes();
revoke all on public.obra_partidas_precios, public.obra_documentos_importes from anon, public;
grant select on public.obra_partidas_precios, public.obra_documentos_importes to authenticated;

create or replace function public.fijar_precios_obra(p_obra uuid, p_precios jsonb)
 returns integer language plpgsql security definer set search_path to 'public' as $f$
declare n integer;
begin
  if not public.es_admin() then raise exception 'Solo Administración.' using errcode = '42501'; end if;
  update public.obra_partidas p set precio = (p_precios ->> p.codigo)::numeric
   where p.obra_id = p_obra and p_precios ? p.codigo;
  get diagnostics n = row_count;
  return n;
end $f$;
revoke all on function public.fijar_precios_obra(uuid, jsonb) from public, anon;
grant execute on function public.fijar_precios_obra(uuid, jsonb) to authenticated, service_role;

-- 3. obra_costes ---------------------------------------------------------------
alter policy obra_costes_select on public.obra_costes using (ve_costes());
alter policy obra_costes_update on public.obra_costes using (ve_costes()) with check (ve_costes());
alter policy obra_costes_delete on public.obra_costes using (ve_costes());
alter policy obra_costes_insert on public.obra_costes with check (ve_costes());

-- 4. listas_compra -------------------------------------------------------------
alter policy listas_compra_ver on public.listas_compra using (ve_costes());
