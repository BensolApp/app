-- etapa192_permisos_modulo_prueba: prueba de etapa192 SIN dejar rastro. Todo en una transacción (BEGIN…ROLLBACK):
-- crea usuarios ficticios «PRUEBA etapa192» (@example.invalid) y una obra ficticia de Marès, cuenta lo que ve cada
-- uno ANTES de la subida, aplica la subida (copia literal de etapa192_permisos_modulo.sql), vuelve a contar y compara.
--   U: operario de BENSOL (con acceso también a Marès) con SOLO «ver obras» en BENSOL.
--   C: operario de BENSOL con «ver obras» y «ver_costes obras» en BENSOL.
--   W: operario de BENSOL sin permisos.   A: el administrador real de BENSOL.
-- Ejecutar entero como postgres (SQL editor o execute_sql). Si algo falla sale «FALLO …»; si todo pasa, acaba con
-- el error PRUEBA_OK_TODO (que también deshace la transacción).
begin;

-- Función temporal (pg_temp, desaparece con la sesión): recuentos de las tablas y vistas del inventario como el usuario dado.
create function pg_temp.p1_contar(p_user uuid) returns jsonb language plpgsql as $f$
declare r text; n bigint; res jsonb := '{}';
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
  set local role authenticated;
  foreach r in array array['obras','obra_empleados','obra_documentos','obra_presupuesto_versiones','obra_capitulos','obra_fases','obra_partidas','teso_gasto_lineas','certificaciones','certificacion_lineas','obra_garantias','facturas_emitidas','teso_cobros_emitidas','facturas_recibidas','teso_gastos','teso_terceros','teso_cuentas','teso_movimientos','teso_previsiones','planificacion','fichajes','epi_entregas','documentos_laborales','empleados','usuario_permisos','auditoria','obra_partidas_precios','obra_documentos_importes','v_obra_margen','v_inicio_caja','v_prevision_tesoreria','v_registro_jornada','v_gantt_fases','v_emitida_cobro','v_factura_pago','teso_conciliacion','teso_saldos_terceros','v_obra_garantia','v_fichajes_revision','v_epi_reponer'] loop
    begin execute format('select count(*) from public.%I', r) into n;
    exception when insufficient_privilege then n := -1; end;
    res := res || jsonb_build_object(r, n);
  end loop;
  -- obras de Marès que ve
  res := res || jsonb_build_object('obras_mares', (select count(*) from public.obras where marca::text = 'MARES'));
  reset role;
  perform set_config('request.jwt.claims', '', true);
  return res;
end $f$;

do $antes$
declare u uuid := gen_random_uuid(); c uuid := gen_random_uuid(); w uuid := gen_random_uuid(); a uuid;
begin
  select e.user_id into a from public.empleados e where e.marca = 'BENSOL' and e.rol = 'admin' and e.activo is not false and e.fecha_baja is null and e.user_id is not null limit 1;
  if a is null then raise exception 'FALLO 0: BENSOL no tiene administrador con usuario'; end if;
  if exists (select 1 from public.usuario_permisos) then raise exception 'FALLO 0: usuario_permisos ya tiene filas; revisar la prueba'; end if;
  insert into auth.users (id, email, aud, role) values
    (u, 'prueba192-u@example.invalid', 'authenticated', 'authenticated'),
    (c, 'prueba192-c@example.invalid', 'authenticated', 'authenticated'),
    (w, 'prueba192-w@example.invalid', 'authenticated', 'authenticated');
  insert into public.empleados (nombre, rol, marca, user_id) values
    ('PRUEBA etapa192 U', 'operario', 'BENSOL', u), ('PRUEBA etapa192 C', 'operario', 'BENSOL', c), ('PRUEBA etapa192 W', 'operario', 'BENSOL', w);
  insert into public.usuario_marcas (user_id, marca, rol) values (u, 'MARES', 'operario') on conflict do nothing;
  insert into public.obras (nombre, numero, marca) values ('PRUEBA etapa192 obra de Marès', 99192, 'MARES');
  insert into public.usuario_permisos (user_id, marca, modulo, accion) values
    (u, 'BENSOL', 'obras', 'ver'), (c, 'BENSOL', 'obras', 'ver'), (c, 'BENSOL', 'obras', 'ver_costes');
  perform set_config('p1.ids', json_build_object('u', u, 'c', c, 'w', w, 'a', a)::text, true);
  perform set_config('p1.antes', json_build_object('u', pg_temp.p1_contar(u), 'c', pg_temp.p1_contar(c), 'w', pg_temp.p1_contar(w), 'a', pg_temp.p1_contar(a))::text, true);
  raise notice 'Antes: %', current_setting('p1.antes');
end
$antes$;

-- ===================== SUBIDA (copia literal de etapa192_permisos_modulo.sql) =====================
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
--   obras ............................ NUEVA p1_ver (obras o planificacion)
--   obra_capitulos, obra_fases, obra_partidas: heredan (su SELECT es EXISTS(obras)); precio y coste_objetivo de
--     obra_partidas siguen sin permiso de columna para authenticated (etapa116) [COSTE, no se abre]
--   obra_partidas_precios, obra_documentos_importes: vistas definer con ve_costes() (rol) [COSTE, sin cambios]
--   obra_empleados ................... NUEVA p1_ver (equipo de la obra)
--   obra_documentos .................. NUEVA p1_ver (importe sin permiso de columna, etapa116)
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
--   teso_gastos ...................... NUEVA [COSTE] → facturas ver+ver_costes; fuera terceros de personal
--   teso_terceros .................... NUEVA (facturas, tesoreria o contabilidad); fuera trabajadores y socios [PERSONAL]
--   v_factura_pago, v_facturas_sin_gasto, v_libro_emitidas_aeat: invoker, heredan
--   teso_conciliacion: sin cambios (solo Administración) → Tesorería › Conciliación vacía
-- Módulo «contabilidad» (Facturación › Impuestos): facturas_emitidas, facturas_recibidas (+ver_costes);
--   v_borrador_303/111/115 heredan
-- Módulo «tesoreria» (Tesorería y bancos):
--   teso_cuentas ..................... NUEVA, solo cuentas de empresa (las de socio son [PERSONAL])
--   teso_movimientos ................. NUEVA, sin cuentas ajenas de socio y sin tipos de personal
--                                      (nomina, personal, adelanto, prestamo_a_socio, devolucion_socio, sin tipo)
--   teso_previsiones ................. NUEVA
--   v_inicio_caja, v_prevision_tesoreria: invoker, heredan (teso_saldos_terceros sigue solo Administración)
--   teso_reglas, teso_importaciones, teso_pgc_*: configuración, solo Administración (sin cambios)
-- Módulo «planificacion» (Semana, Gantt, Carga, Mano de obra):
--   planificacion .................... NUEVA; obras (ver arriba); obra_fases hereda; v_gantt_fases y
--   v_carga_persona heredan; planificacion_copiar_semana/obra_fijar_linea_base: es_admin() (sin cambios)
-- Módulo «personal» (Personal y RRHH):
--   fichajes ......................... NUEVA (v_fichajes_revision, v_registro_jornada heredan)
--   epi_entregas ..................... NUEVA (v_epi_reponer hereda); epi_catalogo ya era legible
--   empleados: SIN CAMBIOS — empleados_select ya es «true» para todo authenticated de la marca (anterior a P1)
--   documentos_laborales [PERSONAL]: NINGUNA política nueva (sigue es_admin() o el propio trabajador)
--   validar_fichaje, epi_registrar_entrega: es_admin() (sin cambios)
-- Módulo «informes»: informes_programados, informe_destinatarios: solo Administración (sin cambios);
--   los listados enlazan a pantallas de otros módulos y heredan sus permisos.
-- Módulos «presupuestos» y «ajustes»: sin pantalla de lectura en el ERP para no administradores (sin cambios).
-- Panel (v_inicio_*), Bandeja (v_inicio_bandeja) y Documentos: solo Administración en el front.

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

-- obras
create policy p1_ver_obras on public.obras as permissive for select to authenticated
  using ((select private.puede('obras', 'ver', marca::text)) or (select private.puede('planificacion', 'ver', marca::text)));
create policy p1_ver_obra_empleados on public.obra_empleados as permissive for select to authenticated
  using ((select private.puede('obras', 'ver', private.marca_obra(obra_id))));
create policy p1_ver_obra_documentos on public.obra_documentos as permissive for select to authenticated
  using ((select private.puede('obras', 'ver', private.marca_obra(obra_id))));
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
     and (select private.puede('facturas', 'ver', marca::text)) and (select private.puede('facturas', 'ver_costes', marca::text)));
create policy p1_ver_teso_terceros on public.teso_terceros as permissive for select to authenticated
  using (empleado_id is null and tipo not in ('trabajador', 'socio')
     and ((select private.puede('facturas', 'ver', marca::text)) or (select private.puede('tesoreria', 'ver', marca::text))
       or (select private.puede('contabilidad', 'ver', marca::text))));

-- tesorería
create policy p1_ver_teso_cuentas on public.teso_cuentas as permissive for select to authenticated
  using (tipo = 'empresa' and (select private.puede('tesoreria', 'ver', marca::text)));
create policy p1_ver_teso_movimientos on public.teso_movimientos as permissive for select to authenticated
  using (not public.teso_cuenta_ajena(cuenta_id)
     and tipo is not null and tipo not in ('nomina', 'personal', 'adelanto', 'prestamo_a_socio', 'devolucion_socio')
     and (tercero_id is null or not (select private.p1_tercero_personal(tercero_id)))
     and (select private.puede('tesoreria', 'ver', private.marca_teso_cuenta(cuenta_id))));
create policy p1_ver_teso_previsiones on public.teso_previsiones as permissive for select to authenticated
  using ((select private.puede('tesoreria', 'ver', marca::text)));

-- planificación
create policy p1_ver_planificacion on public.planificacion as permissive for select to authenticated
  using ((select private.puede('planificacion', 'ver', private.marca_obra(obra_id))));

-- personal (sin datos personales: documentos_laborales no se toca)
create policy p1_ver_fichajes on public.fichajes as permissive for select to authenticated
  using ((select private.puede('personal', 'ver', private.marca_empleado(empleado_id))));
create policy p1_ver_epi_entregas on public.epi_entregas as permissive for select to authenticated
  using ((select private.puede('personal', 'ver', private.marca_empleado(empleado_id))));

-- ===================== FIN DE LA SUBIDA =====================

do $despues$
declare ids jsonb := current_setting('p1.ids')::jsonb; antes jsonb := current_setting('p1.antes')::jsonb;
  u uuid := (ids->>'u')::uuid; c uuid := (ids->>'c')::uuid; w uuid := (ids->>'w')::uuid; a uuid := (ids->>'a')::uuid;
  du jsonb; dc jsonb; dw jsonb; da jsonb; k text; n_bensol bigint; n_versiones bigint; n_lineas bigint;
  heredan text[] := array['obras','obra_capitulos','obra_fases','obra_partidas','obra_empleados','obra_documentos','v_gantt_fases'];
begin
  du := pg_temp.p1_contar(u); dc := pg_temp.p1_contar(c); dw := pg_temp.p1_contar(w); da := pg_temp.p1_contar(a);
  raise notice 'Después U: %', du; raise notice 'Después C: %', dc;
  select count(*) into n_bensol from public.obras where marca::text = 'BENSOL';

  -- 1 · U ve las obras de BENSOL (antes no veía ninguna: no está asignado a ninguna)
  if (du->>'obras')::bigint <> n_bensol then raise exception 'FALLO 1: U ve % obras de % de BENSOL', du->>'obras', n_bensol; end if;
  if (antes->'u'->>'obras')::bigint <> 0 then raise exception 'FALLO 1b: U ya veía obras antes (%)', antes->'u'->>'obras'; end if;
  raise notice 'OK 1: U ve las % obras de BENSOL', n_bensol;

  -- 2 · U no ve tesorería, bancos ni facturas
  foreach k in array array['teso_movimientos','teso_cuentas','teso_previsiones','v_inicio_caja','v_prevision_tesoreria','teso_conciliacion','teso_saldos_terceros','facturas_emitidas','facturas_recibidas','teso_cobros_emitidas','teso_gastos','teso_terceros','certificaciones','certificacion_lineas','obra_garantias'] loop
    if (du->>k)::bigint > 0 then raise exception 'FALLO 2: U ve % filas de %', du->>k, k; end if;
  end loop;
  raise notice 'OK 2: U no ve tesorería, bancos, facturas ni certificaciones';

  -- 3 · U no ve costes
  foreach k in array array['obra_presupuesto_versiones','teso_gasto_lineas','obra_partidas_precios','obra_documentos_importes','v_obra_margen'] loop
    if (du->>k)::bigint > 0 then raise exception 'FALLO 3: U ve costes en % (%)', k, du->>k; end if;
  end loop;
  -- (cada bloque pone el rol: al fallar, el bloque deshace su SET LOCAL)
  begin
    perform set_config('request.jwt.claims', json_build_object('sub', u, 'role', 'authenticated')::text, true);
    set local role authenticated;
    perform precio from public.obra_partidas limit 1;
    raise exception 'FALLO 3b: U lee obra_partidas.precio';
  exception when insufficient_privilege then null;
  end;
  begin
    perform set_config('request.jwt.claims', json_build_object('sub', u, 'role', 'authenticated')::text, true);
    set local role authenticated;
    perform coste_objetivo from public.obra_partidas limit 1;
    raise exception 'FALLO 3c: U lee obra_partidas.coste_objetivo';
  exception when insufficient_privilege then null;
  end;
  reset role; perform set_config('request.jwt.claims', '', true);
  raise notice 'OK 3: U no ve costes (precios, coste objetivo, versiones, gastos por obra, márgenes)';

  -- 4 · U no ve documentos laborales ni datos de personal
  foreach k in array array['documentos_laborales','fichajes','epi_entregas','v_registro_jornada','v_fichajes_revision','v_epi_reponer'] loop
    if (du->>k)::bigint > 0 then raise exception 'FALLO 4: U ve % filas de %', du->>k, k; end if;
  end loop;
  raise notice 'OK 4: U no ve documentos laborales, fichajes ni EPIs';

  -- 5 · U no ve nada de Marès (aunque tiene acceso a Marès: no tiene permiso allí)
  if (du->>'obras_mares')::bigint <> 0 then raise exception 'FALLO 5: U ve % obras de Marès', du->>'obras_mares'; end if;
  raise notice 'OK 5: U no ve la obra de Marès';

  -- 6 · U: fuera de las obras (y lo que hereda de ellas) ve exactamente lo de antes
  for k in select jsonb_object_keys(du) loop
    if not (k = any(heredan)) and du->k is distinct from antes->'u'->k then raise exception 'FALLO 6: a U le cambia % (% → %)', k, antes->'u'->k, du->k; end if;
  end loop;
  raise notice 'OK 6: U no gana nada fuera de Obras';

  -- 7 · un usuario sin permisos ve exactamente lo mismo que antes (nada de obras)
  if dw is distinct from antes->'w' then raise exception 'FALLO 7: W cambia: % → %', antes->'w', dw; end if;
  if (dw->>'obras')::bigint <> 0 then raise exception 'FALLO 7b: W ve obras'; end if;
  raise notice 'OK 7: sin permisos no cambia nada (W)';

  -- 8 · el administrador real ve lo mismo que antes, tabla por tabla
  if da is distinct from antes->'a' then raise exception 'FALLO 8: al administrador le cambia algo: % → %', antes->'a', da; end if;
  raise notice 'OK 8: el administrador ve lo mismo (% tablas y vistas)', (select count(*) from jsonb_object_keys(da));

  -- 9 · con «ver_costes obras» (C) se ven las versiones y los gastos por obra, sin los de personal
  select count(*) into n_versiones from public.obra_presupuesto_versiones v where private.marca_obra(v.obra_id) = 'BENSOL';
  select count(*) into n_lineas from public.teso_gasto_lineas l
    where l.obra_id is not null and private.marca_teso_gasto(l.gasto_id) = 'BENSOL' and not private.p1_gasto_personal(l.gasto_id);
  if (dc->>'obra_presupuesto_versiones')::bigint <> n_versiones or (dc->>'teso_gasto_lineas')::bigint <> n_lineas then
    raise exception 'FALLO 9: C ve % versiones (de %) y % líneas de gasto (de %)', dc->>'obra_presupuesto_versiones', n_versiones, dc->>'teso_gasto_lineas', n_lineas;
  end if;
  if (dc->>'facturas_recibidas')::bigint > 0 or (dc->>'teso_movimientos')::bigint > 0 then raise exception 'FALLO 9b: C ve facturas o banco'; end if;
  raise notice 'OK 9: ver_costes abre versiones (%) y gastos por obra (%), y nada más', n_versiones, n_lineas;

  raise exception 'PRUEBA_OK_TODO';
end
$despues$;

rollback;
