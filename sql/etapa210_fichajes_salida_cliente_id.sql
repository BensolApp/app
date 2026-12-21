-- etapa210_fichajes_salida_cliente_id (S8 · cola local de fichajes, MEM-021)
-- Qué hace: añade a public.fichajes la columna salida_cliente_id (uuid que genera el móvil
--   al tocar «Fichar salida») con índice único. La cola del móvil reintenta la salida hasta
--   tener confirmación del servidor; si un intento llegó pero no su respuesta, el siguiente
--   encuentra la fila por ese id y no cierra otra ni duplica.
--   La entrada ya era idempotente: el móvil manda su propio id (clave primaria).
-- RLS y permisos: sin cambios (las políticas de fichajes, incluida d11_marca, cubren la
--   columna nueva; anon sigue sin acceso). Triggers: no la tocan.
-- Bajada: etapa210_fichajes_salida_cliente_id_down.sql
alter table public.fichajes add column if not exists salida_cliente_id uuid;
create unique index if not exists fichajes_salida_cliente_id_uk
  on public.fichajes (salida_cliente_id) where salida_cliente_id is not null;
comment on column public.fichajes.salida_cliente_id is
  'Id generado por el móvil al fichar la salida (cola local, etapa210): hace idempotente el reintento.';
