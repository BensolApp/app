-- etapa192_permisos_modulo
-- P1 (BEN-SIS-MEM-015, «Diseño P1 · Permisos por módulo efectivos»). Lectura por módulo para quien no es
-- administrador: una política SELECT PERMISIVA más por tabla, con private.puede('<módulo>','ver', <marca de la fila>).
-- * No toca ninguna política existente: las de Administración siguen igual y las RESTRICTIVAS d11_marca siguen
--   aplicando (una fila de Marès nunca sale a quien no tiene Marès, y puede() exige el permiso EN ESA marca).
-- * Solo lectura: crear, editar y borrar siguen solo para Administración (P2, módulo a módulo).
-- * Costes: lo marcado [COSTE] exige además private.puede('<módulo>','ver_costes', marca).
-- * Datos personales: ninguna política nueva en documentos_laborales, nóminas ni datos sensibles; los apuntes de
--   banco y gastos de personal (nóminas, adelantos, socios, trabajadores) y las cuentas de socio quedan fuera.
-- * usuario_permisos y empleados.rol: sin cambios (solo Administración escribe; cada usuario ya lee sus permisos
--   con permisos_select: user_id = auth.uid()).
-- * Hoy usuario_permisos tiene 0 filas: al aplicar, nadie ve nada nuevo hasta que Administración conceda un permiso.
-- Vuelta atrás: etapa192_permisos_modulo_down.sql. Prueba (BEGIN…ROLLBACK): etapa192_permisos_modulo_prueba.sql.
--
-- INVENTARIO (pantallas del ERP admin/src/*.jsx → tablas, vistas y RPC que leen)
-- Módulo «obras» (Obras, ficha de obra):
--   obras ............................ NUEVA p1_ver (solo «ver obras»; Planificación exige además «ver obras»)
--   obra_capitulos, obra_fases, obra_partidas: heredan (su SELECT es EXISTS(obras)); precio y coste_objetivo de
--     obra_partidas siguen sin permiso de columna para authenticated (etapa116) [COSTE, no se abre]
--   obra_partidas_precios, obra_documentos_importes: vistas definer con ve_costes() (rol) [COSTE, sin cambios]
--   obra_empleados ................... NUEVA p1_ver (equipo de la obra)
--   obra_documentos .................. NUEVA p1_ver; los de tipo factura, albarán o recibo [COSTE] exigen ver_costes
--                                      (importe sin permiso de columna, etapa116)
--   obra_presupuesto_versiones ....... NUEVA p1_ver [COSTE: total_coste] → exige ver_costes
--   teso_gasto_lineas (gastos por obra) NUEVA p1_ver [COSTE] → obras ver+ver_costes, o facturas ver+ver_costes;
--     fuera las de gastos de terceros de personal
--   v_obra_margen, v_obra_economia ... invoker pero WHERE es_admin(): vacías para no administradores (sin cambios)
--   obra_venta(), margen_obra_partidas(), coste_hora_de(): definer con ve_costes() (rol): sin cambios [COSTE]
--   v_obra_mo_prevista_real (invoker) [COSTE: coste_previsto/real salen de coste_hora_de → null sin ve_costes()]
--   auditoria (historial): solo Administración (sin cambios)
--   RPC de escritura (certificacion_emitir/facturar, partida_aprobar, partida_coste_objetivo,
--     obra_presupuesto_congelar, obra_fijar_linea_base): exigen es_admin() (sin cambios)
-- Módulo «certificaciones»: certificaciones, certificacion_lineas, obra_garantias (v_obra_garantia hereda) — NUEVAS
-- Módulo «facturas» (Facturación emitidas/vencidos/retenciones; Compras):
--   facturas_emitidas ................ NUEVA (facturas o contabilidad)
--   teso_cobros_emitidas ............. NUEVA (v_emitida_cobro hereda)
--   facturas_recibidas ............... NUEVA [COSTE] → ver+ver_costes (facturas o contabilidad)
--   teso_gastos ...................... NUEVA [COSTE] → facturas ver+ver_costes, u obras ver+ver_costes si el gasto
--                                      tiene alguna línea en una obra; fuera terceros de personal
--   teso_terceros .................... NUEVA (facturas, tesoreria o contabilidad); fuera trabajadores y socios [PERSONAL]
--   v_factura_pago, v_facturas_sin_gasto, v_libro_emitidas_aeat: invoker, heredan
--   teso_conciliacion: sin cambios (solo Administración) → Tesorería › Conciliación vacía
-- Módulo «contabilidad» (Facturación › Impuestos): facturas_emitidas, facturas_recibidas (+ver_costes);
--   v_borrador_303/111/115 heredan. En el front, Impuestos sigue solo para Administración (cifras incompletas).
-- Módulo «tesoreria» (Tesorería y bancos):
--   teso_cuentas ..................... NUEVA, solo cuentas de empresa (las de socio son [PERSONAL])
--   teso_movimientos ................. NUEVA [COSTE] → tesoreria ver+ver_costes; solo cuentas de empresa
--                                      (private.p1_cuenta_empresa) y sin tipos de personal
--                                      (nomina, personal, adelanto, prestamo_a_socio, devolucion_socio, sin tipo)
--   teso_previsiones ................. NUEVA [COSTE] → tesoreria ver+ver_costes; fuera las de nóminas, personal y
--                                      socios (por concepto). En el front, Previsión sigue solo para Administración.
--   v_inicio_caja, v_prevision_tesoreria: invoker, heredan (teso_saldos_terceros sigue solo Administración)
--   teso_reglas, teso_importaciones, teso_pgc_*: configuración, solo Administración (sin cambios)
-- Módulo «planificacion» (Semana, Gantt, Carga, Mano de obra):
--   planificacion .................... NUEVA; la tabla obras NO se abre por Planificación (el módulo exige además
--                                      «ver obras» en el front); obra_fases hereda; v_gantt_fases y
--   v_carga_persona heredan; planificacion_copiar_semana/obra_fijar_linea_base: es_admin() (sin cambios)
-- Módulo «personal» (Personal y RRHH):
--   fichajes [PERSONAL: lat/lng, lugar, distancias GPS]: SIN política nueva → «Fichajes por revisar» y
--     «Registro de jornada» (v_fichajes_revision, v_registro_jornada) siguen solo para Administración
--   epi_entregas ..................... NUEVA (v_epi_reponer hereda); epi_catalogo ya era legible
--   empleados: SIN CAMBIOS — empleados_select ya es «true» para todo authenticated de la marca (anterior a P1)
--   documentos_laborales [PERSONAL]: NINGUNA política nueva (sigue es_admin() o el propio trabajador)
--   validar_fichaje, epi_registrar_entrega: es_admin() (sin cambios)
-- Módulo «informes»: informes_programados, informe_destinatarios: solo Administración (sin cambios);
--   los listados enlazan a pantallas de otros módulos y heredan sus permisos.
-- Módulos «presupuestos» y «ajustes»: sin pantalla de lectura en el ERP para no administradores (sin cambios).
-- Panel (v_inicio_*), Bandeja (v_inicio_bandeja) y Documentos: solo Administración en el front.
-- Storage, bucket obra-docs: obra_docs_select, obra_docs_insert y obra_docs_delete se basaban en EXISTS(obras) con
--   la RLS del usuario: al abrir obras con p1_ver_obras, un encargado con «ver obras» leería, subiría o borraría en
--   todas las obras. Se rehacen igual pero con private.p1_obra_de_antes(), que comprueba el acceso de antes de P1
--   (ve_obra + marca del usuario) sin pasar por la RLS. La lectura con «ver obras» va aparte (p1_ver_obra_docs) y
--   los archivos de factura, albarán o recibo exigen además ver_costes. No hay política UPDATE en obra-docs.
-- Otras políticas antiguas que leen tablas abiertas en P1 (revisadas en pg_policies, 21/12):
--   obra_capitulos_select, obra_fases_select, obra_partidas_select: EXISTS(obras) → heredan la lectura (buscado);
--     sus INSERT/UPDATE/DELETE no usan obras. teso_conciliacion_escribir y teso_cobros_emitidas_insert/update/delete
--     leen teso_movimientos pero van tras es_admin(): no heredan nada. Ninguna otra usa estas tablas.

-- Ayudas (security definer, solo lectura): ¿el tercero / gasto es de personal (trabajador o socio)?
create or replace function private.p1_tercero_personal(p uuid)
 returns boolean language sql stable security definer set search_path to ''
as $$ select exists (select 1 from public.teso_terceros t
                      where t.id = p and (t.empleado_id is not null or t.tipo in ('trabajador', 'socio'))) $$;
create or replace function private.p1_gasto_personal(p uuid)
 returns boolean language sql stable security definer set search_path to ''
as $$ select exists (select 1 from public.teso_gastos g where g.id = p and private.p1_tercero_personal(g.tercero_id)) $$;
revoke all on function private.p1_tercero_personal(uuid), private.p1_gasto_personal(uuid) from public, anon;
grant execute on function private.p1_tercero_personal(uuid), private.p1_gasto_personal(uuid) to authenticated;
-- ¿La cuenta es de empresa? ¿El gasto tiene alguna línea en una obra? ¿El archivo de obra-docs es un documento sin
-- costes (tipo «otro»)? ¿Acceso a la obra como antes de P1? ¿Marca de la obra de una carpeta de obra-docs?
create or replace function private.p1_cuenta_empresa(p uuid)
 returns boolean language sql stable security definer set search_path to ''
as $$ select exists (select 1 from public.teso_cuentas c where c.id = p and c.tipo = 'empresa') $$;
create or replace function private.p1_gasto_con_obra(p uuid)
 returns boolean language sql stable security definer set search_path to ''
as $$ select exists (select 1 from public.teso_gasto_lineas l where l.gasto_id = p and l.obra_id is not null) $$;
create or replace function private.p1_doc_sin_costes(p text)
 returns boolean language sql stable security definer set search_path to ''
as $$ select exists (select 1 from public.obra_documentos d where d.ruta = p and d.tipo = 'otro') $$;
create or replace function private.p1_marca_obra_txt(p text)
 returns text language sql stable security definer set search_path to ''
as $$ select o.marca::text from public.obras o where o.id::text = p $$;
create or replace function private.p1_obra_de_antes(p text)
 returns boolean language sql stable security definer set search_path to ''
as $$ select exists (select 1 from public.obras o
                      where o.id::text = p and public.ve_obra(o.id)
                        and o.marca::text = any (private.marcas_usuario())) $$;
revoke all on function private.p1_cuenta_empresa(uuid), private.p1_gasto_con_obra(uuid), private.p1_doc_sin_costes(text),
  private.p1_marca_obra_txt(text), private.p1_obra_de_antes(text) from public, anon;
grant execute on function private.p1_cuenta_empresa(uuid), private.p1_gasto_con_obra(uuid), private.p1_doc_sin_costes(text),
  private.p1_marca_obra_txt(text), private.p1_obra_de_antes(text) to authenticated;

-- obras
create policy p1_ver_obras on public.obras as permissive for select to authenticated
  using ((select private.puede('obras', 'ver', marca::text)));
create policy p1_ver_obra_empleados on public.obra_empleados as permissive for select to authenticated
  using ((select private.puede('obras', 'ver', private.marca_obra(obra_id))));
create policy p1_ver_obra_documentos on public.obra_documentos as permissive for select to authenticated
  using ((select private.puede('obras', 'ver', private.marca_obra(obra_id)))
     and (tipo = 'otro' or (select private.puede('obras', 'ver_costes', private.marca_obra(obra_id)))));
create policy p1_ver_obra_presupuesto_versiones on public.obra_presupuesto_versiones as permissive for select to authenticated
  using ((select private.puede('obras', 'ver', private.marca_obra(obra_id)))
     and (select private.puede('obras', 'ver_costes', private.marca_obra(obra_id))));
create policy p1_ver_teso_gasto_lineas on public.teso_gasto_lineas as permissive for select to authenticated
  using (not (select private.p1_gasto_personal(gasto_id))
     and (((select private.puede('obras', 'ver', private.marca_teso_gasto(gasto_id)))
           and (select private.puede('obras', 'ver_costes', private.marca_teso_gasto(gasto_id))) and obra_id is not null)
       or ((select private.puede('facturas', 'ver', private.marca_teso_gasto(gasto_id)))
           and (select private.puede('facturas', 'ver_costes', private.marca_teso_gasto(gasto_id))))));

-- certificaciones
create policy p1_ver_certificaciones on public.certificaciones as permissive for select to authenticated
  using ((select private.puede('certificaciones', 'ver', marca::text)));
create policy p1_ver_certificacion_lineas on public.certificacion_lineas as permissive for select to authenticated
  using ((select private.puede('certificaciones', 'ver', private.marca_certificacion(certificacion_id))));
create policy p1_ver_obra_garantias on public.obra_garantias as permissive for select to authenticated
  using ((select private.puede('certificaciones', 'ver', marca::text)) or (select private.puede('facturas', 'ver', marca::text)));

-- facturas y contabilidad
create policy p1_ver_facturas_emitidas on public.facturas_emitidas as permissive for select to authenticated
  using ((select private.puede('facturas', 'ver', marca::text)) or (select private.puede('contabilidad', 'ver', marca::text)));
create policy p1_ver_teso_cobros_emitidas on public.teso_cobros_emitidas as permissive for select to authenticated
  using ((select private.puede('facturas', 'ver', marca::text)));
create policy p1_ver_facturas_recibidas on public.facturas_recibidas as permissive for select to authenticated
  using (((select private.puede('facturas', 'ver', marca::text)) and (select private.puede('facturas', 'ver_costes', marca::text)))
      or ((select private.puede('contabilidad', 'ver', marca::text)) and (select private.puede('contabilidad', 'ver_costes', marca::text))));
create policy p1_ver_teso_gastos on public.teso_gastos as permissive for select to authenticated
  using (not (select private.p1_tercero_personal(tercero_id))
     and (((select private.puede('facturas', 'ver', marca::text)) and (select private.puede('facturas', 'ver_costes', marca::text)))
       or ((select private.puede('obras', 'ver', marca::text)) and (select private.puede('obras', 'ver_costes', marca::text))
           and (select private.p1_gasto_con_obra(id)))));
create policy p1_ver_teso_terceros on public.teso_terceros as permissive for select to authenticated
  using (empleado_id is null and tipo not in ('trabajador', 'socio')
     and ((select private.puede('facturas', 'ver', marca::text)) or (select private.puede('tesoreria', 'ver', marca::text))
       or (select private.puede('contabilidad', 'ver', marca::text))));

-- tesorería
create policy p1_ver_teso_cuentas on public.teso_cuentas as permissive for select to authenticated
  using (tipo = 'empresa' and (select private.puede('tesoreria', 'ver', marca::text)));
create policy p1_ver_teso_movimientos on public.teso_movimientos as permissive for select to authenticated
  using ((select private.p1_cuenta_empresa(cuenta_id))
     and tipo is not null and tipo not in ('nomina', 'personal', 'adelanto', 'prestamo_a_socio', 'devolucion_socio')
     and (tercero_id is null or not (select private.p1_tercero_personal(tercero_id)))
     and (select private.puede('tesoreria', 'ver', private.marca_teso_cuenta(cuenta_id)))
     and (select private.puede('tesoreria', 'ver_costes', private.marca_teso_cuenta(cuenta_id))));
create policy p1_ver_teso_previsiones on public.teso_previsiones as permissive for select to authenticated
  using (coalesce(concepto, '') !~* '(n[oó]mina|personal|socio|salario|sueldo|seguridad social|seguros sociales|finiquito|adelanto)'
     and (select private.puede('tesoreria', 'ver', marca::text)) and (select private.puede('tesoreria', 'ver_costes', marca::text)));

-- planificación
create policy p1_ver_planificacion on public.planificacion as permissive for select to authenticated
  using ((select private.puede('planificacion', 'ver', private.marca_obra(obra_id))));

-- personal (sin datos personales: documentos_laborales y fichajes con GPS no se tocan)
create policy p1_ver_epi_entregas on public.epi_entregas as permissive for select to authenticated
  using ((select private.puede('personal', 'ver', private.marca_empleado(empleado_id))));

-- storage obra-docs: leer con «ver obras» (factura, albarán y recibo con ver_costes); select, subir y borrar de antes
create policy p1_ver_obra_docs on storage.objects as permissive for select to authenticated
  using (bucket_id = 'obra-docs'
     and (select private.puede('obras', 'ver', private.p1_marca_obra_txt((storage.foldername(name))[1])))
     and ((select private.p1_doc_sin_costes(name))
       or (select private.puede('obras', 'ver_costes', private.p1_marca_obra_txt((storage.foldername(name))[1])))));

drop policy obra_docs_select on storage.objects;
create policy obra_docs_select on storage.objects as permissive for select to authenticated
  using ((bucket_id = 'obra-docs'::text) and (public.es_jefe() or public.es_presupuestos())
         and private.p1_obra_de_antes((storage.foldername(name))[1]));
drop policy obra_docs_insert on storage.objects;
create policy obra_docs_insert on storage.objects as permissive for insert to authenticated
  with check ((bucket_id = 'obra-docs'::text) and (public.es_jefe() or public.es_presupuestos())
              and private.p1_obra_de_antes((storage.foldername(name))[1]));
drop policy obra_docs_delete on storage.objects;
create policy obra_docs_delete on storage.objects as permissive for delete to authenticated
  using ((bucket_id = 'obra-docs'::text) and (public.es_jefe() or public.es_presupuestos())
         and private.p1_obra_de_antes((storage.foldername(name))[1]));
