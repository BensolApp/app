-- etapa199_coste_hora_operarios_down: quita solo las filas que creó etapa199.
delete from public.empleado_costes
 where desde = date '2026-12-01' and coste_hora = 20.11
   and nota = 'estimación de Benjamín; pendiente de nóminas BSA (15 €/h + 900 €/mes cargas / 176 h)';
