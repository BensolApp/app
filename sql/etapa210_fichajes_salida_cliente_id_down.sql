-- Bajada de etapa210: quita el índice y la columna. La app sigue fichando: si la columna
-- no existe, colaFicharSalida cierra el fichaje abierto sin ella (pierde solo la garantía
-- de no repetir una salida cuya respuesta se perdió).
drop index if exists public.fichajes_salida_cliente_id_uk;
alter table public.fichajes drop column if exists salida_cliente_id;
