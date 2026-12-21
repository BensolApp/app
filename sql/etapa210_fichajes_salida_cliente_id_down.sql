-- Bajada de etapa210: quita el índice y la columna (la app sigue funcionando: sin la
-- columna, la salida se reintenta como antes, buscando el fichaje abierto).
drop index if exists public.fichajes_salida_cliente_id_uk;
alter table public.fichajes drop column if exists salida_cliente_id;
