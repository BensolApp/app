-- etapa199_coste_hora_operarios
-- Coste empresa por hora de los operarios de BENSOL (dato de Benjamín vía director, 21/12/2026):
-- salario 15 €/h (incluye vacaciones, pagas extra y despido prorrateados) + 900 €/mes de cargas sociales / 176 h
-- = 15 + 5,1136 = 20,11 €/h. Vigente desde 01/12/2026. Sustituye los 21 €/h puestos a mano en márgenes.
-- Una fila por operario activo de BENSOL que aún no tenga coste en esa fecha (idempotente).
-- Vuelta atrás: etapa199_coste_hora_operarios_down.sql.
insert into public.empleado_costes (empleado_id, coste_hora, desde, nota)
select e.id, 20.11, date '2026-12-01', 'estimación de Benjamín; pendiente de nóminas BSA (15 €/h + 900 €/mes cargas / 176 h)'
  from public.empleados e
 where e.marca = 'BENSOL' and e.rol = 'operario' and e.activo is not false and e.fecha_baja is null
   and not exists (select 1 from public.empleado_costes c where c.empleado_id = e.id
                     and c.desde <= date '2026-12-01' and (c.hasta is null or c.hasta >= date '2026-12-01'));
