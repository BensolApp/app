-- etapa201_coste_empresa_desde_enero_down
update public.empleado_costes
   set desde = date '2026-12-01',
       nota = replace(nota, ' · desde 01/01/2026 por decisión de Benjamín (21/12)', '')
 where ambito = 'empresa' and marca = 'BENSOL' and coste_hora = 20.10 and desde = date '2026-01-01';
