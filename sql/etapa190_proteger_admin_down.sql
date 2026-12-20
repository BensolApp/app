-- etapa190_proteger_admin_down: vuelta atrás de etapa190. Quita el disparador y su función; no toca
-- datos ni otros disparadores de empleados (escalada, d11, auditoría).
drop trigger if exists trg_empleados_proteger_admin on public.empleados;
drop function if exists private.empleados_proteger_admin();
