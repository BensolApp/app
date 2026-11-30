-- etapa110_tope_horas_dia
-- SIN APLICAR (rama mejoras-partes). Aplicar con apply_migration tras revisar.
--
-- Qué hace: añade a la fila única de `empresa` el tope de horas de una persona
-- en un día (sumando sus partes). La app lo lee en el paso 1 del parte y no deja
-- seguir si alguien lo pasa. Lo cambia Administración en Ajustes. Sin esta
-- columna la app usa 12 h.
-- RLS: no cambia. `empresa` ya es «todos leen, admin escribe»; no se da nada a anon.
--
-- Revertir: alter table public.empresa drop column if exists tope_horas_dia;

alter table public.empresa
  add column if not exists tope_horas_dia numeric(4,1) not null default 12
  check (tope_horas_dia >= 1 and tope_horas_dia <= 24);

comment on column public.empresa.tope_horas_dia is
  'Tope de horas por persona y día en los partes (por defecto 12).';
