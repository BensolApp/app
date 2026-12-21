-- etapa191_garantias_obra_down
-- Vuelta atrás de etapa191_garantias_obra.sql: quita la vista, la tabla (con sus apuntes, políticas y
-- disparadores) y su fila de private.d11_rls_cfg. No toca facturas ni certificaciones.
-- La auditoría de los apuntes se conserva (es inmutable).
drop view if exists public.v_obra_garantia;
drop table if exists public.obra_garantias;
delete from private.d11_rls_cfg where tabla = 'obra_garantias';
