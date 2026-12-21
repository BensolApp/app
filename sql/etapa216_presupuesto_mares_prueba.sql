-- etapa216_presupuesto_mares_prueba
-- Prueba de etapa216 en una transacción que nunca se confirma: aplica la subida (copia literal), comprueba catálogo
-- (77/42), el presupuesto de ejemplo del motor (MOTOR.md §7: 44.924,97 € con IVA 10 %), el bloqueo del PDF definitivo
-- (interruptor y partidas sin precio), el mínimo de obra, que un usuario solo BENSOL no ve ni toca nada y que anon no
-- tiene acceso; aplica la bajada. Datos ficticios. Resultado esperado: ERROR «PRUEBA_OK_TODO».
begin;

-- etapa216 · Presupuesto Marès editable con PDF de su marca (MAR-SIS-MEM-002; A6 de MAR-SIS-MEM-001).
-- Tablas propias del motor de fachadas (regla 6: motor de presupuestos de cada marca por separado):
--   presupuesto_catalogo        catálogo por marca (77 partidas MARES de mares-app/datos/partidas_mares.csv; precio nulo = sin precio)
--   presupuesto_lineas_fachada  líneas del presupuesto (medición, precio de venta unitario, coeficiente, capítulo)
--   presupuesto_parametros      una fila por marca: interruptor «precios provisionales», SS, IVA por defecto, mínimo, K pem/coste, validez
-- Funciones: presupuesto_fachada_totales(p) (fórmula del motor, invoker) y presupuesto_fachada_emitir(p, definitivo) (definer).
-- Valores MARES = los actuales del motor (docs/MOTOR.md §6), NO decididos: todo sale «PRECIOS PROVISIONALES».
-- RLS: d11_marca restrictiva + private.puede('comercial', …, marca); catálogo y parámetros los cambia solo la administración de la marca.
-- Down: etapa216_presupuesto_mares_down.sql · Prueba: etapa216_presupuesto_mares_prueba.sql

-- 1) Parámetros por marca
create table public.presupuesto_parametros (
  marca text primary key check (marca = any (array['BENSOL', 'MARES', 'PIONEROS', 'VERA'])),
  precios_provisionales boolean not null default true,
  ss_pct numeric(5,2) not null default 3 check (ss_pct between 0 and 20),
  iva_pct numeric(4,1) not null default 21 check (iva_pct in (0, 10, 21)),
  minimo_obra numeric(12,2) check (minimo_obra is null or minimo_obra >= 0),
  k_pem numeric(6,4) not null default 1.19 check (k_pem > 0),
  k_coste numeric(6,4) not null default 1.30 check (k_coste > 0),
  validez_dias integer not null default 15 check (validez_dias between 1 and 365),
  notas text,
  updated_at timestamptz not null default now(),
  updated_by uuid default auth.uid()
);
comment on table public.presupuesto_parametros is 'MAR-SIS-MEM-002: parámetros del presupuesto por marca. precios_provisionales = banda en pantalla y PDF y PDF definitivo bloqueado.';
insert into public.presupuesto_parametros (marca, precios_provisionales, ss_pct, iva_pct, minimo_obra, k_pem, k_coste, validez_dias, notas)
values ('MARES', true, 3, 10, null, 1.19, 1.30, 15,
        'Valores actuales del motor (mares-app/docs/MOTOR.md §6), pendientes de Benjamín: precios, coeficientes, IVA por tipo de edificio y mínimo de obra.');

-- 2) Catálogo por marca
create table public.presupuesto_catalogo (
  id uuid primary key default gen_random_uuid(),
  marca text not null check (marca = any (array['BENSOL', 'MARES', 'PIONEROS', 'VERA'])),
  codigo text not null,
  capitulo text not null,
  descripcion text not null,
  unidad text not null,
  precio numeric(12,4) check (precio is null or precio >= 0),
  tipo_precio text check (tipo_precio in ('venta', 'pem', 'coste', 'estimado', 'tasa', 'criterio')),
  fuente text, fecha_precio text, coeficientes text, medicion_desde text, notas text,
  orden integer not null default 0,
  activo boolean not null default true,
  updated_at timestamptz not null default now(),
  unique (marca, codigo),
  check (precio is null or tipo_precio is not null)
);
comment on table public.presupuesto_catalogo is 'MAR-SIS-MEM-002: partidas de presupuesto por marca (MARES: motor de fachadas). precio nulo = sin precio («A valorar»).';

-- 3) Líneas del presupuesto de fachada
create table public.presupuesto_lineas_fachada (
  id uuid primary key default gen_random_uuid(),
  presupuesto_id uuid not null references public.presupuestos(id) on delete cascade,
  orden integer not null default 0,
  capitulo text not null,
  codigo text,
  descripcion text not null check (length(btrim(descripcion)) > 0),
  unidad text not null default 'ud',
  medicion numeric(14,3) not null default 0 check (medicion >= 0),
  precio numeric(14,6) check (precio is null or precio >= 0),
  coef numeric(8,4) not null default 1 check (coef > 0),
  tipo_precio text,
  precio_catalogo numeric(12,4),
  notas text,
  updated_at timestamptz not null default now()
);
create index presupuesto_lineas_fachada_presu on public.presupuesto_lineas_fachada (presupuesto_id, orden);
comment on table public.presupuesto_lineas_fachada is 'MAR-SIS-MEM-002: líneas del presupuesto de fachada. precio = venta unitaria antes del coeficiente (nulo = «A valorar», no suma).';

-- 4) RLS
alter table public.presupuesto_parametros enable row level security;
alter table public.presupuesto_catalogo enable row level security;
alter table public.presupuesto_lineas_fachada enable row level security;
revoke all on public.presupuesto_parametros, public.presupuesto_catalogo, public.presupuesto_lineas_fachada from anon;

create policy d11_marca on public.presupuesto_parametros as restrictive for all to authenticated
  using ((marca)::text = any ((select private.marcas_usuario())::text[])) with check ((marca)::text = any ((select private.marcas_usuario())::text[]));
create policy parametros_ver on public.presupuesto_parametros for select to authenticated
  using (private.puede('comercial', 'ver', marca) or private.puede('presupuestos', 'ver', marca));
create policy parametros_admin on public.presupuesto_parametros for update to authenticated
  using (private.es_admin_marca(marca)) with check (private.es_admin_marca(marca));

create policy d11_marca on public.presupuesto_catalogo as restrictive for all to authenticated
  using ((marca)::text = any ((select private.marcas_usuario())::text[])) with check ((marca)::text = any ((select private.marcas_usuario())::text[]));
create policy catalogo_ver on public.presupuesto_catalogo for select to authenticated
  using (private.puede('comercial', 'ver', marca) or private.puede('presupuestos', 'ver', marca));
create policy catalogo_admin on public.presupuesto_catalogo for all to authenticated
  using (private.es_admin_marca(marca)) with check (private.es_admin_marca(marca));

create policy d11_marca on public.presupuesto_lineas_fachada as restrictive for all to authenticated
  using (private.marca_presupuesto(presupuesto_id) = any ((select private.marcas_usuario())::text[]))
  with check (private.marca_presupuesto(presupuesto_id) = any ((select private.marcas_usuario())::text[]));
create policy lineas_fachada_ver on public.presupuesto_lineas_fachada for select to authenticated
  using (private.puede('comercial', 'ver', private.marca_presupuesto(presupuesto_id)));
create policy lineas_fachada_alta on public.presupuesto_lineas_fachada for insert to authenticated
  with check (private.puede('comercial', 'editar', private.marca_presupuesto(presupuesto_id)));
create policy lineas_fachada_edicion on public.presupuesto_lineas_fachada for update to authenticated
  using (private.puede('comercial', 'editar', private.marca_presupuesto(presupuesto_id)))
  with check (private.puede('comercial', 'editar', private.marca_presupuesto(presupuesto_id)));
create policy lineas_fachada_baja on public.presupuesto_lineas_fachada for delete to authenticated
  using (private.puede('comercial', 'editar', private.marca_presupuesto(presupuesto_id)));

-- presupuestos de Marès: hoy solo los ve el rol de presupuestos/admin (presupuestos_motor). Comercial de Marès los ve y
-- cambia (IVA, título) solo en marca MARES; d11_marca sigue mandando.
create policy presupuestos_comercial_mares_ver on public.presupuestos for select to authenticated
  using (marca = 'MARES' and private.puede('comercial', 'ver', 'MARES'));
create policy presupuestos_comercial_mares_edicion on public.presupuestos for update to authenticated
  using (marca = 'MARES' and private.puede('comercial', 'editar', 'MARES'))
  with check (marca = 'MARES' and private.puede('comercial', 'editar', 'MARES'));

grant select, update on public.presupuesto_parametros to authenticated;
grant select, insert, update, delete on public.presupuesto_catalogo, public.presupuesto_lineas_fachada to authenticated;

-- Auditoría y sello de cambio (como el resto de tablas del ERP)
create trigger zz_auditar after insert or delete or update on public.presupuesto_parametros for each row execute function private.auditar('IUD', '', '');
create trigger zz_auditar after insert or delete or update on public.presupuesto_catalogo for each row execute function private.auditar('IUD', '', '');
create trigger zz_auditar after insert or delete or update on public.presupuesto_lineas_fachada for each row execute function private.auditar('IUD', '', '');
create or replace function private.presupuesto_fachada_sello() returns trigger language plpgsql set search_path to '' as $$
begin new.updated_at := now(); if tg_table_name = 'presupuesto_parametros' then new.updated_by := auth.uid(); end if; return new; end $$;
create trigger presupuesto_parametros_sello before update on public.presupuesto_parametros for each row execute function private.presupuesto_fachada_sello();
create trigger presupuesto_catalogo_sello before update on public.presupuesto_catalogo for each row execute function private.presupuesto_fachada_sello();
create trigger presupuesto_lineas_fachada_sello before update on public.presupuesto_lineas_fachada for each row execute function private.presupuesto_fachada_sello();

-- 5) Catálogo MARES (77 partidas; MF18.01 «%» inactiva: la seguridad y salud la calcula el resumen)
insert into public.presupuesto_catalogo (marca, codigo, capitulo, descripcion, unidad, precio, tipo_precio, fuente, fecha_precio, coeficientes, medicion_desde, notas, orden, activo) values
  ('MARES', 'MF01.01', '01 Diagnosis e inspección', 'Inspección visual de fachada con informe fotográfico y propuesta de actuación', 'ud', null, null, null, null, 'isla', '1 por visita', 'pendiente lista de Benjamín', 10, true),
  ('MARES', 'MF01.02', '01 Diagnosis e inspección', 'Test de golpeo y mapa de daños de fachada (desde medios auxiliares)', 'm2', null, null, null, null, 'altura|acceso|isla', 'fa_superficie_m2', 'pendiente lista de Benjamín; obligatorio si fa_dano=grave o fa_riesgo=si', 20, true),
  ('MARES', 'MF01.03', '01 Diagnosis e inspección', 'Cata en revestimiento o canto de forjado con reposición', 'ud', null, null, null, null, 'altura|acceso', '2-4 según fachada', 'pendiente lista de Benjamín; obligatorio si catalogado/BIC', 30, true),
  ('MARES', 'MF01.04', '01 Diagnosis e inspección', 'Informe de Evaluación del Edificio (IEE/ITE)', 'ud', null, null, null, null, 'isla', '1', 'pendiente lista de Benjamín', 40, true),
  ('MARES', 'MF02.01', '02 Medios auxiliares', 'Andamio tubular homologado: montaje y desmontaje', 'm2', 13.00, 'coste', 'Propio · oferta Hard Skill Andamios para HM Tropical (7.700 m²)', '2025-26', 'altura|isla', 'superficie de andamio = longitud × (altura + 1 m)', 'coste de proveedor (no venta): aplicar coeficiente de venta. COAATMCA: 17,06 €/m² PEM', 50, true),
  ('MARES', 'MF02.02', '02 Medios auxiliares', 'Alquiler de andamio tubular', 'm2·día', 0.033, 'coste', 'Propio · oferta Hard Skill Andamios (≈0,98 €/m²·mes)', '2025-26', 'isla', 'superficie de andamio × días de obra', 'coste de proveedor; días calculados por el motor', 60, true),
  ('MARES', 'MF02.03', '02 Medios auxiliares', 'Transporte de andamio (ida y vuelta)', 'm2', 3.27, 'pem', 'COAATMCA Palma48 2026', '2026', 'isla', 'superficie de andamio', 'PEM: ×1,19 a venta; Menorca con recargo logístico', 70, true),
  ('MARES', 'MF02.04', '02 Medios auxiliares', 'Malla o lona de protección en andamio', 'm2', 5.14, 'pem', 'COAATMCA Palma48 2026', '2026', null, 'superficie de andamio', 'PEM: ×1,19 a venta', 80, true),
  ('MARES', 'MF02.05', '02 Medios auxiliares', 'Plataforma elevadora de tijera con operario', 'día', 240.00, 'estimado', 'Est. Mallorca 200–280 €/día', 'abr-26', 'isla', 'días de plataforma', 'estimación (falta precio real)', 90, true),
  ('MARES', 'MF02.06', '02 Medios auxiliares', 'Plataforma elevadora de brazo articulado (PEMP) con operario', 'día', 400.00, 'estimado', 'Est. Mallorca 350–450 €/día', 'abr-26', 'isla', 'días de plataforma', 'estimación (falta precio real); comprobar acceso y carga del suelo', 100, true),
  ('MARES', 'MF02.07', '02 Medios auxiliares', 'Trabajos verticales: jornada de equipo de 2 técnicos con equipos y seguro', 'jornada', null, null, null, null, 'altura|acceso|isla', 'jornadas = Σ(cantidad/rendimiento)/2', 'pendiente lista de Benjamín', 110, true),
  ('MARES', 'MF02.08', '02 Medios auxiliares', 'Trabajos verticales: instalación y retirada de cabeceras y líneas de vida', 'ud', null, null, null, null, 'acceso', '1 por paño de fachada', 'pendiente lista de Benjamín', 120, true),
  ('MARES', 'MF02.09', '02 Medios auxiliares', 'Protección peatonal: vallado y visera o marquesina en planta baja', 'ml', null, null, null, null, 'ocupacion', 'fa_longitud_ml', 'pendiente lista de Benjamín; obligatoria si fa_riesgo=si o hay paso de peatones', 130, true),
  ('MARES', 'MF02.10', '02 Medios auxiliares', 'Protección de carpinterías y elementos (film y cartón)', 'm2', null, null, null, null, 'ocupacion', 'huecos de fachada', 'pendiente lista de Benjamín', 140, true),
  ('MARES', 'MF02.11', '02 Medios auxiliares', 'Licencia de ocupación de vía pública y tasas municipales (a justificar)', 'PA', null, null, null, null, null, '1 si fa_ocupa_via=si', 'pendiente lista de Benjamín; tasa según ordenanza de cada ayuntamiento: se justifica con la liquidación', 150, true),
  ('MARES', 'MF02.12', '02 Medios auxiliares', 'Tramitación de licencia o comunicación previa de obra', 'PA', null, null, null, null, 'patrimonio', '1', 'pendiente lista de Benjamín; en catalogado/BIC incluye informe de patrimonio', 160, true),
  ('MARES', 'MF02.13', '02 Medios auxiliares', 'Medios auxiliares de cantos y balcones en partida alzada aparte', 'PA', null, null, 'Regla BG · HM Gran Fiesta (D1207.32 = 45.000 €)', 'oct-26', null, '1', 'regla: el andamio de los cantos va en PA aparte para que no se pierda si baja la medición', 170, true),
  ('MARES', 'MF03.01', '03 Picado y saneado', 'Picado de revestimiento de mortero en fachada con retirada a contenedor', 'm2', 16.00, 'venta', 'BG · local en Palma (picado de mortero en muros)', 'sep-26', 'altura|acceso|estado|ocupacion|isla', 'fa_picado_m2 o superficie × % daño', 'precio de interior: revisar para fachada en altura', 180, true),
  ('MARES', 'MF03.02', '03 Picado y saneado', 'Saneado de zonas sueltas y desprendimientos con retirada de cascotes', 'm2', null, null, null, null, 'altura|acceso|estado', 'fa_picado_m2', 'pendiente lista de Benjamín', 190, true),
  ('MARES', 'MF04.01', '04 Reparación de hormigón y armaduras', 'Saneado de hormigón deteriorado hasta soporte sano', 'ml', 38.00, 'venta', 'Propio · HM Gran Fiesta (desglose canto)', 'oct-26', 'estado|altura', 'fa_cantos_ml', 'sin medios auxiliares', 200, true),
  ('MARES', 'MF04.02', '04 Reparación de hormigón y armaduras', 'Limpieza de armaduras (cepillado o chorro)', 'ml', 16.00, 'venta', 'Propio · HM Gran Fiesta', 'oct-26', 'estado', 'fa_cantos_ml', 'sin medios auxiliares', 210, true),
  ('MARES', 'MF04.03', '04 Reparación de hormigón y armaduras', 'Pasivación de armaduras', 'ml', 14.00, 'venta', 'Propio · HM Gran Fiesta', 'oct-26', null, 'fa_cantos_ml', null, 220, true),
  ('MARES', 'MF04.04', '04 Reparación de hormigón y armaduras', 'Suplemento de armaduras con anclaje químico', 'kg', 9.00, 'venta', 'Propio · HM Gran Fiesta (AnchorFix)', 'oct-26', null, 'estimado: 1–2 kg/ml en daño grave', null, 230, true),
  ('MARES', 'MF04.05', '04 Reparación de hormigón y armaduras', 'Reconstrucción con mortero de reparación estructural R4', 'ml', 72.00, 'venta', 'Propio · HM Gran Fiesta', 'oct-26', 'estado', 'fa_cantos_ml', null, 240, true),
  ('MARES', 'MF04.06', '04 Reparación de hormigón y armaduras', 'Reconstrucción con mortero de reparación no estructural R3', 'm2', null, null, null, null, 'estado|altura', 'fa_hormigon_m2', 'pendiente lista de Benjamín', 250, true),
  ('MARES', 'MF04.07', '04 Reparación de hormigón y armaduras', 'Regularización con mortero fino', 'ml', 28.00, 'venta', 'Propio · HM Gran Fiesta', 'oct-26', null, 'fa_cantos_ml', null, 260, true),
  ('MARES', 'MF04.08', '04 Reparación de hormigón y armaduras', 'Inhibidor de corrosión por impregnación', 'ml', 20.00, 'venta', 'Propio · HM Gran Fiesta', 'oct-26', null, 'fa_cantos_ml', null, 270, true),
  ('MARES', 'MF04.09', '04 Reparación de hormigón y armaduras', 'Revestimiento anticarbonatación', 'ml', 26.00, 'venta', 'Propio · HM Gran Fiesta', 'oct-26', null, 'fa_cantos_ml', null, 280, true),
  ('MARES', 'MF04.10', '04 Reparación de hormigón y armaduras', 'Reparación de superficies de hormigón (sistema Sika) en techos y frentes', 'm2', 95.00, 'venta', 'Propio · HM Gran Fiesta (D1207.47)', 'oct-26', 'estado|altura', 'fa_hormigon_m2', null, 290, true),
  ('MARES', 'MF04.11', '04 Reparación de hormigón y armaduras', 'Cosido y sellado de grietas en elementos de hormigón armado', 'ml', 438.00, 'venta', 'Propio · HM Gran Fiesta 2025 (propuesta 300 €)', 'oct-26', 'estado', 'medición en visita', 'precio alto: confirmar con Benjamín', 300, true),
  ('MARES', 'MF05.01', '05 Cantos de forjado', 'Reparación completa de canto de forjado con trabajos verticales incluidos (picado; pasivado; mortero reparador y fino)', 'ml', 220.00, 'venta', 'BG · HM Tropical', 'nov-26', 'altura|acceso|estado|isla', 'fa_cantos_ml', 'usar cuando el medio elegido es trabajos verticales (medios incluidos)', 310, true),
  ('MARES', 'MF05.02', '05 Cantos de forjado', 'Reparación completa de canto de forjado sin medios auxiliares (suma MF04.01–MF04.09 + sellado)', 'ml', 230.00, 'venta', 'Propio · HM Gran Fiesta (38+16+14+72+28+20+26+16)', 'oct-26', 'estado|isla', 'fa_cantos_ml', 'usar con andamio o plataforma en partida aparte; mercado 150–200 €/ml (BG lo rechazó)', 320, true),
  ('MARES', 'MF05.03', '05 Cantos de forjado', 'Sellado de junta en canto de forjado', 'ml', 16.00, 'venta', 'Propio · HM Gran Fiesta', 'oct-26', null, 'fa_cantos_ml', null, 330, true),
  ('MARES', 'MF06.01', '06 Balcones', 'Reparación y pintura de desconchones en balcón frontal con trabajos verticales', 'ud', 572.50, 'venta', 'BG · HM Tropical (40 ud)', 'nov-26', 'altura|acceso|estado|isla', 'fa_balcones_ud', 'daño leve/medio; medios incluidos', 340, true),
  ('MARES', 'MF06.02', '06 Balcones', 'Reparación integral de balcón (canto; frente; intradós; goterón e impermeabilización del vuelo)', 'ud', null, null, null, null, 'altura|acceso|estado|isla', 'fa_balcones_ud', 'pendiente lista de Benjamín; daño grave', 350, true),
  ('MARES', 'MF07.01', '07 Cornisas e impostas', 'Reparación de cornisa o imposta (saneado; armaduras; reconstrucción y goterón)', 'ml', null, null, null, null, 'altura|acceso|estado|patrimonio|isla', 'fa_cornisas_ml', 'pendiente lista de Benjamín', 360, true),
  ('MARES', 'MF07.02', '07 Cornisas e impostas', 'Impermeabilización de coronación de cornisa con remate', 'ml', null, null, null, null, 'altura|acceso', 'fa_cornisas_ml', 'pendiente lista de Benjamín', 370, true),
  ('MARES', 'MF08.01', '08 Revocos y enfoscados', 'Enfoscado maestreado exterior con andamio incluido', 'm2', 43.00, 'venta', 'BG · Hotel Balmes (54 € − 20 %)', 'nov-26', 'altura|estado|isla', 'fa_revoco_m2', 'medios incluidos', 380, true),
  ('MARES', 'MF08.02', '08 Revocos y enfoscados', 'Enfoscado de mortero de cemento sobre soporte saneado (sin medios)', 'm2', 29.80, 'venta', 'BG · Llimonada PC25', 'nov-26', 'estado|isla', 'fa_revoco_m2', 'interior; Gran Fiesta 2025 29–30 €/m²', 390, true),
  ('MARES', 'MF08.03', '08 Revocos y enfoscados', 'Revoco de mortero de cal transpirable (acabado fino)', 'm2', 33.23, 'venta', 'Propio · Valldemossa Rev. 2', 'jun-26', 'estado|patrimonio|isla', 'fa_revoco_m2 si fa_revoco_tipo=mortero_cal', 'obligatorio en marès y edificios catalogados', 400, true),
  ('MARES', 'MF08.04', '08 Revocos y enfoscados', 'Puente de unión para revoco', 'm2', 10.10, 'venta', 'Propio · Valldemossa Rev. 2', 'jun-26', null, 'fa_revoco_m2', null, 410, true),
  ('MARES', 'MF08.05', '08 Revocos y enfoscados', 'Malla de fibra de vidrio embebida en revoco (zonas fisuradas)', 'm2', null, null, null, null, null, 'fa_revoco_m2 × 30 %', 'pendiente lista de Benjamín', 420, true),
  ('MARES', 'MF09.01', '09 Pintura de fachada', 'Pintura plástica/acrílica en fachada (2 manos con fondo)', 'm2', 14.50, 'venta', 'Propio · presupuestos BENSOL (conocimiento/presupuestos.md)', '2026', 'altura|acceso|isla', 'fa_pintura_m2 o superficie − huecos', 'web Marès orienta ~20 €/m² solo pintura; COAATMCA exterior 12,79 PEM', 430, true),
  ('MARES', 'MF09.02', '09 Pintura de fachada', 'Pintura al silicato en fachada', 'm2', null, null, null, null, 'altura|acceso|patrimonio|isla', 'fa_pintura_m2 si fa_pintura_tipo=silicato', 'pendiente lista de Benjamín', 440, true),
  ('MARES', 'MF09.03', '09 Pintura de fachada', 'Pintura pliolite en fachada', 'm2', null, null, null, null, 'altura|acceso|isla', 'fa_pintura_m2 si fa_pintura_tipo=pliolite', 'pendiente lista de Benjamín', 450, true),
  ('MARES', 'MF09.04', '09 Pintura de fachada', 'Pintura a la cal (limewash) a brocha', 'm2', 14.00, 'estimado', 'Est. · local en Palma (limewash a brocha en X: 35 €/m² Est. HM Tropical)', 'sep-26', 'altura|acceso|patrimonio|isla', 'fa_pintura_m2 si fa_pintura_tipo=cal', 'estimación; confirmar', 460, true),
  ('MARES', 'MF09.05', '09 Pintura de fachada', 'Pintura de carpintería metálica y barandillas', 'ml', null, null, null, null, 'altura', 'medición en visita', 'pendiente lista de Benjamín', 470, true),
  ('MARES', 'MF10.01', '10 Marès y piedra', 'Limpieza de fachada de marès (agua a baja presión y cepillado)', 'm2', null, null, null, null, 'altura|acceso|patrimonio|isla', 'fa_mares_m2', 'pendiente lista de Benjamín', 480, true),
  ('MARES', 'MF10.02', '10 Marès y piedra', 'Rejuntado de fábrica de marès con mortero de cal', 'm2', null, null, null, null, 'altura|acceso|estado|patrimonio|isla', 'fa_mares_m2', 'pendiente lista de Benjamín', 490, true),
  ('MARES', 'MF10.03', '10 Marès y piedra', 'Sustitución de piezas de marès deterioradas (desmontaje; pieza nueva y recibido)', 'm2', null, null, null, null, 'altura|acceso|estado|patrimonio|isla', 'fa_mares_m2 × % daño', 'pendiente lista de Benjamín; COAATMCA fábrica de marès FFP041–044: 90–159 €/m² PEM según espesor', 500, true),
  ('MARES', 'MF10.04', '10 Marès y piedra', 'Consolidante de piedra (silicato de etilo)', 'm2', null, null, null, null, 'patrimonio', 'fa_mares_m2', 'pendiente lista de Benjamín', 510, true),
  ('MARES', 'MF10.05', '10 Marès y piedra', 'Hidrofugante transpirable', 'm2', null, null, null, null, null, 'fa_mares_m2', 'pendiente lista de Benjamín', 520, true),
  ('MARES', 'MF10.06', '10 Marès y piedra', 'Restauración de fachada de marès completa (precio de referencia web)', 'm2', 45.00, 'estimado', 'Web Marès (orientativo publicado)', 'nov-26', 'altura|acceso|estado|patrimonio|isla', 'fa_mares_m2', 'solo para precio orientativo; IVA por confirmar', 530, true),
  ('MARES', 'MF11.01', '11 Sellados y juntas', 'Sellado de juntas de fachada con masilla de poliuretano y fondo de junta', 'ml', null, null, null, null, 'altura|acceso', 'fa_sellados_ml', 'pendiente lista de Benjamín', 540, true),
  ('MARES', 'MF11.02', '11 Sellados y juntas', 'Sellado perimetral de carpintería exterior', 'ml', null, null, null, null, 'altura|acceso', 'fa_sellados_ml', 'pendiente lista de Benjamín', 550, true),
  ('MARES', 'MF11.03', '11 Sellados y juntas', 'Umbrales y vierteaguas (reposición o sellado)', 'ml', 32.50, 'venta', 'BG · Hotel Balmes', 'nov-26', 'altura', 'medición en visita', null, 560, true),
  ('MARES', 'MF11.04', '11 Sellados y juntas', 'Impermeabilización del encuentro con paramentos verticales', 'ml', 29.60, 'venta', 'BG · Hotel Balmes', 'nov-26', null, 'medición en visita', null, 570, true),
  ('MARES', 'MF12.01', '12 Impermeabilización', 'Impermeabilización de cubierta o terraza (sistema completo)', 'm2', 38.00, 'estimado', 'Est. CYPE + 8 % · Hotel Balmes', 'nov-26', 'acceso|isla', 'fa_imper_m2', 'estimación', 580, true),
  ('MARES', 'MF12.02', '12 Impermeabilización', 'Lámina LBM(SBS)-48 monocapa adherida con banda perimetral y geotextil', 'm2', 27.42, 'venta', 'Propio · HM Gran Fiesta (mercado 20–26 €; bicapa 34–40 €)', 'oct-26', 'acceso|isla', 'fa_imper_m2', null, 590, true),
  ('MARES', 'MF12.03', '12 Impermeabilización', 'Impermeabilización líquida de poliuretano/poliurea en terraza o cornisa', 'm2', null, null, null, null, 'acceso|isla', 'fa_imper_m2', 'pendiente lista de Benjamín', 600, true),
  ('MARES', 'MF13.01', '13 Bajantes y pluviales', 'Desmontaje de bajante existente con retirada', 'ml', null, null, null, null, 'altura|acceso', 'fa_bajantes_ml', 'pendiente lista de Benjamín', 610, true),
  ('MARES', 'MF13.02', '13 Bajantes y pluviales', 'Bajante de PVC Ø90–110 con abrazaderas', 'ml', null, null, null, null, 'altura|acceso|isla', 'fa_bajantes_ml si fa_bajantes_tipo=pvc', 'pendiente lista de Benjamín', 620, true),
  ('MARES', 'MF13.03', '13 Bajantes y pluviales', 'Bajante de zinc Ø80–100 con abrazaderas', 'ml', null, null, null, null, 'altura|acceso|patrimonio|isla', 'fa_bajantes_ml si fa_bajantes_tipo=zinc', 'pendiente lista de Benjamín', 630, true),
  ('MARES', 'MF14.01', '14 SATE', 'SATE con EPS y acabado acrílico (sistema completo)', 'm2', 115.46, 'pem', 'COAATMCA NAS002', '2026', 'altura|isla', 'fa_sate_m2', 'PEM: ×1,19 a venta; falta precio propio', 640, true),
  ('MARES', 'MF14.02', '14 SATE', 'SATE con lana mineral y acabado mineral', 'm2', null, null, null, null, 'altura|isla', 'fa_sate_m2', 'pendiente lista de Benjamín', 650, true),
  ('MARES', 'MF14.03', '14 SATE', 'Cerramiento Aquapanel Outdoor completo (Tyvek y acabado pétreo)', 'm2', 120.00, 'venta', 'Propio · HM Gran Fiesta', 'oct-26', 'altura|isla', 'medición en visita', 'alternativa a SATE en zonas de servicio', 660, true),
  ('MARES', 'MF15.01', '15 Carpinterías de aluminio', 'Desmontaje de carpintería de 3–6 m² con retirada', 'ud', 285.00, 'venta', 'Propio · HM Gran Fiesta 2025 (propuesta 150 €)', 'oct-26', 'altura|ocupacion', 'fa_carpinterias_ud', 'precio alto: confirmar', 670, true),
  ('MARES', 'MF15.02', '15 Carpinterías de aluminio', 'Desmontaje de carpintería de más de 6 m² con retirada', 'ud', 425.00, 'venta', 'Propio · HM Gran Fiesta 2025 (propuesta 250 €)', 'oct-26', 'altura|ocupacion', 'fa_carpinterias_ud', 'precio alto: confirmar', 680, true),
  ('MARES', 'MF15.03', '15 Carpinterías de aluminio', 'Carpintería de aluminio con RPT (Cortizo COR 70 / 4700) con vidrio', 'm2', 480.00, 'venta', 'BG · Hotel Balmes', 'nov-26', 'isla', 'fa_carpinterias_m2', 'COAATMCA 452–608 €/m² sin vidrio', 690, true),
  ('MARES', 'MF15.04', '15 Carpinterías de aluminio', 'Recibido de premarco o marco hasta 3 m²', 'ud', 64.22, 'pem', 'COAATMCA', 'nov-26', null, 'fa_carpinterias_ud', 'PEM: ×1,19 a venta', 700, true),
  ('MARES', 'MF15.05', '15 Carpinterías de aluminio', 'Recibido de premarco o marco de 3 a 5 m²', 'ud', 128.43, 'pem', 'COAATMCA', 'nov-26', null, 'fa_carpinterias_ud', 'PEM: ×1,19 a venta', 710, true),
  ('MARES', 'MF16.01', '16 Gestión de residuos', 'Tasa de vertido en planta insular (MAC Mallorca 2026)', 't', 33.57, 'tasa', 'Prensa · tasa MAC Insular 2026 (2025: 42,23 €/t)', 'oct-26', null, 't = m³ picado × 1,8', 'solo Mallorca; Menorca: tasa propia pendiente', 720, true),
  ('MARES', 'MF16.02', '16 Gestión de residuos', 'Carga y transporte de escombros a planta autorizada', 'm3', 81.27, 'pem', 'COAATMCA · Hotel Balmes', 'nov-26', 'isla', 'm³ = m² picado × espesor × 1,3 (esponjamiento)', 'PEM: ×1,19 a venta', 730, true),
  ('MARES', 'MF16.03', '16 Gestión de residuos', 'Contenedor de escombros (alquiler; colocación y retirada)', 'ud', null, null, null, null, 'ocupacion', '1 cada 5 m³', 'pendiente lista de Benjamín; si no hay sitio: sacas', 740, true),
  ('MARES', 'MF16.04', '16 Gestión de residuos', 'Bajada de escombros por cuerda o tubo hasta contenedor', 'm3', null, null, null, null, 'altura|acceso', 'm³ de residuos', 'pendiente lista de Benjamín; solo con trabajos verticales', 750, true),
  ('MARES', 'MF17.01', '17 Limpieza final', 'Limpieza final de obra (fachada; carpinterías; acera y zonas comunes)', 'm2', null, null, null, null, 'ocupacion', 'fa_superficie_m2', 'pendiente lista de Benjamín', 760, true),
  ('MARES', 'MF18.01', '18 Seguridad y salud', 'Seguridad y salud (porcentaje sobre ejecución)', '%', 3, 'criterio', 'Criterio BENSOL (3 % SS + 1 % residuos; Sencelles 2,5 %)', '2026', null, '% sobre subtotal de obra', 'si los residuos van medidos (MF16) no sumar el 1 % adicional', 770, false)
on conflict (marca, codigo) do nothing;


-- 6) Fórmula (motor_fachada.py): pu = redondeo(precio × coef) a 2 decimales (4 si < 1 €); importe = redondeo(medición × pu);
--    capítulos = Σ importes; SS = ss_pct % de la suma; base = suma + SS; si hay mínimo y base < mínimo, ajuste hasta el mínimo;
--    IVA = iva_pct % de la base; total = base + IVA. Sin precio: «A valorar», no suma. Redondeo mitad hacia arriba (round numeric).
create or replace function private.rpu(x numeric) returns numeric language sql immutable set search_path to '' as
$$ select case when abs(x) < 1 then round(x, 4) else round(x, 2) end $$;

create or replace function public.presupuesto_fachada_totales(p_presupuesto uuid)
 returns jsonb language plpgsql stable security invoker set search_path to ''
as $$
declare
  v_pre record; v_par record; v_caps jsonb; v_suma numeric := 0; v_ss numeric; v_base numeric; v_ajuste numeric := 0;
  v_iva numeric; v_sin int; v_n int;
begin
  select p.id, p.marca, p.iva_pct into v_pre from public.presupuestos p where p.id = p_presupuesto;
  if not found then raise exception 'El presupuesto no existe.' using errcode = 'P0002'; end if;
  select * into v_par from public.presupuesto_parametros where marca = v_pre.marca;
  with l as (
    select capitulo, round(medicion * private.rpu(precio * coef), 2) importe, precio
      from public.presupuesto_lineas_fachada where presupuesto_id = p_presupuesto
  ), c as (
    select capitulo, round(coalesce(sum(importe), 0), 2) importe, count(*) filter (where precio is null) sin_precio
      from l group by capitulo
  )
  select coalesce(jsonb_agg(jsonb_build_object('capitulo', capitulo, 'importe', importe, 'sin_precio', sin_precio) order by capitulo), '[]'::jsonb),
         round(coalesce(sum(importe), 0), 2)
    into v_caps, v_suma from c;
  select count(*) filter (where precio is null), count(*) into v_sin, v_n from public.presupuesto_lineas_fachada where presupuesto_id = p_presupuesto;
  v_ss := round(v_suma * coalesce(v_par.ss_pct, 0) / 100, 2);
  v_base := round(v_suma + v_ss, 2);
  if v_par.minimo_obra is not null and v_n > 0 and v_base < v_par.minimo_obra then
    v_ajuste := round(v_par.minimo_obra - v_base, 2); v_base := v_par.minimo_obra;
  end if;
  v_iva := round(v_base * v_pre.iva_pct / 100, 2);
  return jsonb_build_object('capitulos', v_caps, 'suma', v_suma, 'ss_pct', coalesce(v_par.ss_pct, 0), 'ss', v_ss,
    'minimo_obra', v_par.minimo_obra, 'ajuste_minimo', v_ajuste, 'base', v_base, 'iva_pct', v_pre.iva_pct, 'iva', v_iva,
    'total', round(v_base + v_iva, 2), 'lineas', v_n, 'sin_precio', v_sin,
    'precios_provisionales', coalesce(v_par.precios_provisionales, true));
end $$;
revoke all on function public.presupuesto_fachada_totales(uuid) from public, anon;
grant execute on function public.presupuesto_fachada_totales(uuid) to authenticated, service_role;

-- Registrar el PDF generado: recalcula y guarda total_venta y la traza en ajustes. El PDF definitivo (sin banda) se
-- rechaza mientras la marca tenga precios provisionales o el presupuesto tenga líneas sin precio.
create or replace function public.presupuesto_fachada_emitir(p_presupuesto uuid, p_definitivo boolean default false)
 returns jsonb language plpgsql security definer set search_path to ''
as $$
declare v_marca text; t jsonb;
begin
  select marca into v_marca from public.presupuestos where id = p_presupuesto for update;
  if not found or not (v_marca = any (private.marcas_usuario()::text[])) then raise exception 'El presupuesto no existe.' using errcode = 'P0002'; end if;
  if not private.puede('comercial', 'editar', v_marca) then
    raise exception 'Sin permiso para emitir presupuestos de esta marca.' using errcode = '42501';
  end if;
  t := public.presupuesto_fachada_totales(p_presupuesto);
  if (t ->> 'lineas')::int = 0 then raise exception 'El presupuesto no tiene líneas.' using errcode = '22023'; end if;
  if p_definitivo and (t ->> 'precios_provisionales')::boolean then
    raise exception 'PDF definitivo bloqueado: los precios de % siguen marcados como provisionales.', v_marca using errcode = '22023';
  end if;
  if p_definitivo and (t ->> 'sin_precio')::int > 0 then
    raise exception 'PDF definitivo bloqueado: % partida(s) sin precio.', t ->> 'sin_precio' using errcode = '22023';
  end if;
  update public.presupuestos
     set total_venta = (t ->> 'total')::numeric, updated_at = now(),
         ajustes = ajustes || jsonb_build_object('precios_provisionales', not p_definitivo,
           'ultimo_pdf', jsonb_build_object('at', now(), 'por', auth.uid(), 'definitivo', p_definitivo, 'base', t -> 'base', 'total', t -> 'total'))
   where id = p_presupuesto;
  return t;
end $$;
revoke all on function public.presupuesto_fachada_emitir(uuid, boolean) from public, anon;
grant execute on function public.presupuesto_fachada_emitir(uuid, boolean) to authenticated, service_role;

-- 7) A6: el presupuesto nuevo de Marès nace con el IVA por defecto de la marca (resto igual que etapa196).
create or replace function public.crm_crear_presupuesto(p_oportunidad uuid)
 returns jsonb language plpgsql security definer set search_path to ''
as $$
declare o record; v_pre uuid;
begin
  if not (private.puede('comercial', 'crear', 'MARES') and private.puede('comercial', 'editar', 'MARES')) then
    raise exception 'Sin permiso para crear presupuestos de Marès.' using errcode = '42501';
  end if;
  select op.id, op.codigo, op.titulo, op.direccion, op.presupuesto_id into o
    from public.crm_oportunidades op where op.id = p_oportunidad and op.marca = 'MARES' for update;
  if not found then raise exception 'La oportunidad no existe.' using errcode = 'P0002'; end if;
  if o.presupuesto_id is not null then return jsonb_build_object('presupuesto_id', o.presupuesto_id, 'nuevo', false); end if;
  insert into public.presupuestos (marca, categoria, titulo, estado, ajustes, iva_pct, validez_dias)
  values ('MARES', 'fachada', left(o.codigo || ' · ' || coalesce(o.titulo, o.direccion, 'Fachada'), 200), 'revisar',
          jsonb_build_object('origen', 'crm', 'oportunidad', o.codigo, 'precios_provisionales', true),
          coalesce((select iva_pct from public.presupuesto_parametros where marca = 'MARES'), 21),
          coalesce((select validez_dias from public.presupuesto_parametros where marca = 'MARES'), 15))
  returning id into v_pre;
  update public.crm_oportunidades set presupuesto_id = v_pre where id = o.id;
  insert into public.crm_actividades (marca, oportunidad_id, tipo, texto)
  values ('MARES', o.id, 'sistema', 'Presupuesto Marès creado (precios provisionales).');
  return jsonb_build_object('presupuesto_id', v_pre, 'nuevo', true);
end $$;
revoke all on function public.crm_crear_presupuesto(uuid) from public, anon;
grant execute on function public.crm_crear_presupuesto(uuid) to authenticated, service_role;

-- ===== Pruebas =====
do $$
declare
  v_admin uuid; v_bensol uuid; v_op uuid; v_pre uuid; t jsonb; v_n int; v_ok boolean;
begin
  select um.user_id into v_admin from public.usuario_marcas um where um.marca = 'MARES' and um.rol = 'admin' limit 1;
  select um.user_id into v_bensol from public.usuario_marcas um where um.marca = 'BENSOL'
     and not exists (select 1 from public.usuario_marcas m where m.user_id = um.user_id and m.marca = 'MARES') limit 1;
  if v_admin is null or v_bensol is null then raise exception 'FALLO 0: faltan usuarios de prueba'; end if;

  -- 1) Catálogo: 77 partidas MARES, 42 con precio, MF18.01 inactiva; parámetros MARES provisionales
  select count(*) into v_n from public.presupuesto_catalogo where marca = 'MARES';
  if v_n <> 77 then raise exception 'FALLO 1a: % partidas', v_n; end if;
  select count(*) into v_n from public.presupuesto_catalogo where marca = 'MARES' and precio is not null;
  if v_n <> 42 then raise exception 'FALLO 1b: % con precio', v_n; end if;
  if (select activo from public.presupuesto_catalogo where marca = 'MARES' and codigo = 'MF18.01') then raise exception 'FALLO 1c'; end if;
  if not (select precios_provisionales from public.presupuesto_parametros where marca = 'MARES') then raise exception 'FALLO 1d'; end if;
  raise notice 'OK 1 · catálogo 77/42 y parámetros provisionales';

  -- 2) Oportunidad ficticia y presupuesto desde A6 (como el admin MARES): IVA 10 de la marca
  insert into public.crm_oportunidades (marca, titulo, direccion, municipio, origen) values ('MARES', 'PRUEBA MEM-002', 'C/ Ejemplo 1', 'Palma', 'crm') returning id into v_op;
  perform set_config('request.jwt.claims', json_build_object('sub', v_admin, 'role', 'authenticated')::text, true);
  set local role authenticated;
  v_pre := (public.crm_crear_presupuesto(v_op) ->> 'presupuesto_id')::uuid;
  if (select iva_pct from public.presupuestos where id = v_pre) <> 10 then raise exception 'FALLO 2'; end if;
  raise notice 'OK 2 · presupuesto Marès con IVA 10 por defecto';

  -- 3) Líneas del ejemplo del motor (MOTOR.md §7) desde el catálogo, como haría el editor: precio = catálogo × K (pem 1,19, coste 1,30)
  insert into public.presupuesto_lineas_fachada (presupuesto_id, orden, capitulo, codigo, descripcion, unidad, medicion, precio, coef, tipo_precio, precio_catalogo)
  select v_pre, x.o, c.capitulo, c.codigo, c.descripcion, c.unidad, x.q,
         c.precio * case c.tipo_precio when 'pem' then p.k_pem when 'coste' then p.k_coste else 1 end, x.k, c.tipo_precio, c.precio
    from (values (1, 'MF02.01', 340, 1), (2, 'MF02.02', 10200, 1), (3, 'MF02.03', 340, 1), (4, 'MF02.04', 340, 1),
                 (5, 'MF03.01', 51.2, 1.071), (6, 'MF05.02', 80, 1), (7, 'MF06.01', 8, 1.02), (8, 'MF08.04', 51.2, 1),
                 (9, 'MF08.02', 51.2, 1), (10, 'MF09.01', 256, 1.02), (11, 'MF16.02', 2, 1), (12, 'MF16.01', 2.76, 1),
                 (13, 'MF02.11', 1, 1)) x(o, cod, q, k)
    join public.presupuesto_catalogo c on c.marca = 'MARES' and c.codigo = x.cod
    join public.presupuesto_parametros p on p.marca = 'MARES';
  get diagnostics v_n = row_count;
  if v_n <> 13 then raise exception 'FALLO 3a: % líneas', v_n; end if;
  t := public.presupuesto_fachada_totales(v_pre);
  if (t ->> 'suma')::numeric <> 39651.34 or (t ->> 'ss')::numeric <> 1189.54 or (t ->> 'base')::numeric <> 40840.88
     or (t ->> 'iva')::numeric <> 4084.09 or (t ->> 'total')::numeric <> 44924.97 or (t ->> 'sin_precio')::int <> 1 then
    raise exception 'FALLO 3b: %', t;
  end if;
  raise notice 'OK 3 · totales iguales al motor (44.924,97 €), 1 partida «A valorar»';

  -- 4) Emitir: provisional sí; definitivo bloqueado por el interruptor y luego por la partida sin precio
  v_ok := false; begin perform public.presupuesto_fachada_emitir(v_pre, true); exception when invalid_parameter_value then v_ok := true; end;
  if not v_ok then raise exception 'FALLO 4a'; end if;
  perform public.presupuesto_fachada_emitir(v_pre, false);
  if (select total_venta from public.presupuestos where id = v_pre) <> 44924.97
     or not (select (ajustes ->> 'precios_provisionales')::boolean from public.presupuestos where id = v_pre) then raise exception 'FALLO 4b'; end if;
  update public.presupuesto_parametros set precios_provisionales = false where marca = 'MARES';
  v_ok := false; begin perform public.presupuesto_fachada_emitir(v_pre, true); exception when invalid_parameter_value then v_ok := true; end;
  if not v_ok then raise exception 'FALLO 4c'; end if;
  delete from public.presupuesto_lineas_fachada where presupuesto_id = v_pre and precio is null;
  t := public.presupuesto_fachada_emitir(v_pre, true);
  if (t ->> 'total')::numeric <> 44924.97 then raise exception 'FALLO 4d: %', t; end if;
  raise notice 'OK 4 · PDF provisional siempre; definitivo solo sin provisionales y sin partidas sin precio';

  -- 5) Mínimo de obra: 50.000 € → ajuste hasta el mínimo
  update public.presupuesto_parametros set minimo_obra = 50000 where marca = 'MARES';
  t := public.presupuesto_fachada_totales(v_pre);
  if (t ->> 'base')::numeric <> 50000 or (t ->> 'ajuste_minimo')::numeric <> 9159.12 or (t ->> 'total')::numeric <> 55000 then raise exception 'FALLO 5: %', t; end if;
  raise notice 'OK 5 · mínimo de obra';
  reset role;

  -- 6) Usuario solo BENSOL: no ve ni toca nada de Marès
  perform set_config('request.jwt.claims', json_build_object('sub', v_bensol, 'role', 'authenticated')::text, true);
  set local role authenticated;
  select (select count(*) from public.presupuesto_catalogo where marca = 'MARES') + (select count(*) from public.presupuesto_parametros where marca = 'MARES')
       + (select count(*) from public.presupuesto_lineas_fachada) + (select count(*) from public.presupuestos where id = v_pre) into v_n;
  if v_n <> 0 then raise exception 'FALLO 6a: ve %', v_n; end if;
  v_ok := false;
  begin insert into public.presupuesto_lineas_fachada (presupuesto_id, capitulo, descripcion) values (v_pre, '99', 'x'); exception when insufficient_privilege then v_ok := true; end;
  if not v_ok then raise exception 'FALLO 6b'; end if;
  v_ok := false; begin perform public.presupuesto_fachada_emitir(v_pre, false); exception when no_data_found then v_ok := true; end;
  if not v_ok then raise exception 'FALLO 6c'; end if;
  update public.presupuesto_parametros set precios_provisionales = true where marca = 'MARES';
  get diagnostics v_n = row_count;
  if v_n <> 0 then raise exception 'FALLO 6d'; end if;
  reset role;
  raise notice 'OK 6 · usuario solo BENSOL: 0 filas y sin escritura';

  -- 7) anon sin acceso
  if has_table_privilege('anon', 'public.presupuesto_lineas_fachada', 'select') or has_table_privilege('anon', 'public.presupuesto_catalogo', 'select')
     or has_function_privilege('anon', 'public.presupuesto_fachada_emitir(uuid,boolean)', 'execute') then raise exception 'FALLO 7'; end if;
  raise notice 'OK 7 · anon sin acceso';
end $$;

-- ===== Bajada =====
-- etapa216_presupuesto_mares_down · vuelta atrás de etapa216_presupuesto_mares (MAR-SIS-MEM-002).
-- Borra las tres tablas (con sus líneas: solo existen para el editor de Marès), las funciones y las políticas nuevas de
-- presupuestos, y deja crm_crear_presupuesto como en etapa196.
drop function if exists public.presupuesto_fachada_emitir(uuid, boolean);
drop function if exists public.presupuesto_fachada_totales(uuid);
drop function if exists private.rpu(numeric);
drop policy if exists presupuestos_comercial_mares_ver on public.presupuestos;
drop policy if exists presupuestos_comercial_mares_edicion on public.presupuestos;
drop table if exists public.presupuesto_lineas_fachada;
drop table if exists public.presupuesto_catalogo;
drop table if exists public.presupuesto_parametros;
drop function if exists private.presupuesto_fachada_sello();

create or replace function public.crm_crear_presupuesto(p_oportunidad uuid)
 returns jsonb language plpgsql security definer set search_path to ''
as $$
declare o record; v_pre uuid;
begin
  if not (private.puede('comercial', 'crear', 'MARES') and private.puede('comercial', 'editar', 'MARES')) then
    raise exception 'Sin permiso para crear presupuestos de Marès.' using errcode = '42501';
  end if;
  select op.id, op.codigo, op.titulo, op.direccion, op.presupuesto_id into o
    from public.crm_oportunidades op where op.id = p_oportunidad and op.marca = 'MARES' for update;
  if not found then raise exception 'La oportunidad no existe.' using errcode = 'P0002'; end if;
  if o.presupuesto_id is not null then return jsonb_build_object('presupuesto_id', o.presupuesto_id, 'nuevo', false); end if;
  insert into public.presupuestos (marca, categoria, titulo, estado, ajustes)
  values ('MARES', 'fachada', left(o.codigo || ' · ' || coalesce(o.titulo, o.direccion, 'Fachada'), 200), 'revisar',
          jsonb_build_object('origen', 'crm', 'oportunidad', o.codigo, 'precios_provisionales', true))
  returning id into v_pre;
  update public.crm_oportunidades set presupuesto_id = v_pre where id = o.id;
  insert into public.crm_actividades (marca, oportunidad_id, tipo, texto)
  values ('MARES', o.id, 'sistema', 'Presupuesto Marès creado (precios provisionales).');
  return jsonb_build_object('presupuesto_id', v_pre, 'nuevo', true);
end $$;
revoke all on function public.crm_crear_presupuesto(uuid) from public, anon;
grant execute on function public.crm_crear_presupuesto(uuid) to authenticated, service_role;


do $$
begin
  if to_regclass('public.presupuesto_lineas_fachada') is not null or to_regclass('public.presupuesto_catalogo') is not null
     or to_regclass('public.presupuesto_parametros') is not null or to_regprocedure('public.presupuesto_fachada_totales(uuid)') is not null
     or exists (select 1 from pg_policies where tablename = 'presupuestos' and policyname like 'presupuestos_comercial_mares%')
     or position('iva_pct' in pg_get_functiondef('public.crm_crear_presupuesto(uuid)'::regprocedure)) > 0 then
    raise exception 'FALLO bajada';
  end if;
  raise exception 'PRUEBA_OK_TODO';
end $$;
rollback;
