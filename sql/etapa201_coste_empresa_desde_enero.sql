-- etapa201_coste_empresa_desde_enero (APLICADA 21/12/2026)
-- Decisión de Benjamín (21/12): el coste por defecto de empresa (20,10 €/h, MEM-016) vale desde 01/01/2026,
-- para que las horas fichadas antes del 01/12 (desde el 26/11) también tengan coste.
update public.empleado_costes
   set desde = date '2026-01-01',
       nota = coalesce(nota, '') || ' · desde 01/01/2026 por decisión de Benjamín (21/12)'
 where ambito = 'empresa' and marca = 'BENSOL' and coste_hora = 20.10 and desde = date '2026-12-01';
