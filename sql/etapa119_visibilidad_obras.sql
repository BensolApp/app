-- =============================================================================
-- etapa119_visibilidad_obras
--
-- QUÉ HACE: Administración decide qué obras ve cada persona.
--   · Ven TODAS las obras: admin y presupuestos  -> ve_todas_obras().
--   · Jefe y operario ven SOLO las obras asignadas en obra_empleados y las
--     obras donde estén planificados (planificado_en_obra: 7 días atrás a
--     mañana)                                     -> ve_obra(obra).
--   · Lo que no es por obra no cambia: es_jefe()/es_comercial() siguen
--     significando lo mismo; fichajes, imputaciones (planilla), ausencias,
--     documentos de empleado, clientes, visitas y festivos quedan igual.
--
--   1. Funciones nuevas (security definer, solo authenticated):
--        ve_todas_obras(), ve_obra(uuid), ve_parte(uuid).
--   2. Disparador obras_asigna_creador (AFTER INSERT en obras): si quien crea
--      la obra no ve todas (un jefe), se le asigna en obra_empleados para que
--      la siga viendo. La app crea la obra sin RETURNING y la relee después
--      (supabase-db.js crearObra): el SELECT de RETURNING se comprueba antes
--      de que exista la asignación.
--   3. obras: ver = ve_obra(id) (se quita «cualquiera ve las planificadas y en
--      curso»); cambiar = es_comercial() y ve_obra; borrar = es_jefe() y ve_obra.
--   4. obra_empleados: asignar/cambiar/quitar SOLO Administración (antes
--      es_jefe()). Presupuestos no asigna (hoy tampoco podía). Ver: lo propio
--      y las asignaciones de las obras que se ven.
--   5. Datos por obra acotados con ve_obra para el jefe (para admin y
--      presupuestos no cambia nada; el operario ya estaba acotado):
--        obra_fases (crear, cambiar, borrar), obra_documentos, incidencias,
--        partes (ver, crear, cambiar, borrar), parte_horas, parte_materiales,
--        parte_fases, parte_reparto, parte_adjuntos (lo que el jefe escribía
--        por ser es_comercial()), material_pedidos, notas_equipo,
--        legalizaciones (las que tienen obra), storage obra-docs y partes.
--      obra_capitulos, obra_partidas, obra_fases (ver) y los hijos del parte
--      (ver) ya miran a obras/partes por EXISTS: heredan la RLS.
--   6. planificacion: el jefe ve y planifica (crear, cambiar, borrar) en las
--      obras que ve. La oficina (ve_costes()) sigue igual.
--   anon: sin permisos nuevos.
--
-- NO SE TOCA (por persona, no por obra): fichajes, imputaciones, ausencias,
--   documentos, empleados, clientes_cache, cliente_bitacora,
--   cliente_documentos, visitas, citas, presupuestos, obra_costes,
--   facturas_recibidas, listas_compra.
--
-- CÓMO REVERTIR (restaura exactamente las políticas anteriores):
--   drop trigger if exists obras_asigna_creador on public.obras;
--   drop function if exists public.obra_asigna_creador();
--   alter policy obras_select on public.obras using ((es_comercial() OR pertenece_a_obra(id) OR planificado_en_obra(id) OR (COALESCE(estado, ''::text) = ANY (ARRAY['planificada'::text, 'en_curso'::text]))));
--   alter policy obras_update on public.obras using (es_comercial()) with check (es_comercial());
--   alter policy obras_delete on public.obras using (es_jefe());
--   alter policy obra_empleados_select on public.obra_empleados using ((es_jefe() OR (empleado_id = empleado_id_actual()) OR pertenece_a_obra(obra_id)));
--   alter policy obra_empleados_insert on public.obra_empleados with check (es_jefe());
--   alter policy obra_empleados_update on public.obra_empleados using (es_jefe()) with check (es_jefe());
--   alter policy obra_empleados_delete on public.obra_empleados using (es_jefe());
--   alter policy obra_fases_insert on public.obra_fases with check (es_comercial());
--   alter policy obra_fases_update on public.obra_fases using ((es_comercial() OR pertenece_a_obra(obra_id) OR planificado_en_obra(obra_id))) with check ((es_comercial() OR pertenece_a_obra(obra_id) OR planificado_en_obra(obra_id)));
--   alter policy obra_fases_delete on public.obra_fases using (es_comercial());
--   alter policy obra_documentos_equipo on public.obra_documentos using ((es_jefe() OR es_presupuestos())) with check ((es_jefe() OR es_presupuestos()));
--   alter policy incidencias_select on public.incidencias using ((es_jefe() OR pertenece_a_obra(obra_id)));
--   alter policy incidencias_insert on public.incidencias with check ((es_jefe() OR pertenece_a_obra(obra_id)));
--   alter policy incidencias_update on public.incidencias using (es_jefe()) with check (es_jefe());
--   alter policy incidencias_delete on public.incidencias using (es_jefe());
--   alter policy partes_select on public.partes using ((es_comercial() OR pertenece_a_obra(obra_id) OR planificado_en_obra(obra_id)));
--   alter policy partes_insert on public.partes with check ((es_comercial() OR (autor_id = empleado_id_actual())));
--   alter policy partes_update on public.partes using ((es_comercial() OR ((autor_id = empleado_id_actual()) AND (COALESCE(estado, ''::text) <> ALL (ARRAY['enviado'::text, 'anulado'::text]))))) with check ((es_comercial() OR (autor_id = empleado_id_actual())));
--   alter policy partes_delete on public.partes using (es_comercial());
--   alter policy parte_horas_insert on public.parte_horas with check ((es_comercial() OR parte_es_mio(parte_id)));
--   alter policy parte_horas_update on public.parte_horas using ((es_comercial() OR parte_es_mio(parte_id))) with check ((es_comercial() OR parte_es_mio(parte_id)));
--   alter policy parte_horas_delete on public.parte_horas using ((es_comercial() OR parte_es_mio(parte_id)));
--   alter policy parte_materiales_insert on public.parte_materiales with check ((es_comercial() OR parte_es_mio(parte_id)));
--   alter policy parte_materiales_update on public.parte_materiales using ((es_comercial() OR parte_es_mio(parte_id))) with check ((es_comercial() OR parte_es_mio(parte_id)));
--   alter policy parte_materiales_delete on public.parte_materiales using ((es_comercial() OR parte_es_mio(parte_id)));
--   alter policy parte_fases_insert on public.parte_fases with check ((es_comercial() OR parte_es_mio(parte_id)));
--   alter policy parte_reparto_insert on public.parte_reparto with check ((es_comercial() OR parte_es_mio(parte_id)));
--   alter policy parte_adjuntos_delete on public.parte_adjuntos using ((es_comercial() OR parte_es_mio(parte_id)));
--   alter policy planificacion_select on public.planificacion using ((ve_costes() OR (empleado_id = empleado_id_actual())));
--   alter policy planificacion_insert on public.planificacion with check (ve_costes());
--   alter policy planificacion_update on public.planificacion using (ve_costes()) with check (ve_costes());
--   alter policy planificacion_delete on public.planificacion using (ve_costes());
--   alter policy material_ver on public.material_pedidos using ((empleado_id_actual() IS NOT NULL));
--   alter policy material_apuntar on public.material_pedidos with check ((empleado_id_actual() IS NOT NULL));
--   alter policy material_cambiar on public.material_pedidos using ((empleado_id_actual() IS NOT NULL)) with check ((empleado_id_actual() IS NOT NULL));
--   alter policy material_borrar on public.material_pedidos using (((pedido_por = empleado_id_actual()) OR es_jefe()));
--   alter policy notas_ver on public.notas_equipo using ((empleado_id_actual() IS NOT NULL));
--   alter policy notas_apuntar on public.notas_equipo with check ((empleado_id_actual() IS NOT NULL));
--   alter policy notas_borrar on public.notas_equipo using (((autor_id = empleado_id_actual()) OR es_jefe()));
--   alter policy legalizaciones_comercial on public.legalizaciones using (es_comercial()) with check (es_comercial());
--   alter policy obra_docs_select on storage.objects using (((bucket_id = 'obra-docs'::text) AND (es_jefe() OR es_presupuestos())));
--   alter policy obra_docs_insert on storage.objects with check (((bucket_id = 'obra-docs'::text) AND (es_jefe() OR es_presupuestos())));
--   alter policy obra_docs_delete on storage.objects using (((bucket_id = 'obra-docs'::text) AND (es_jefe() OR es_presupuestos())));
--   alter policy partes_archivos_select on storage.objects using ((bucket_id = 'partes'::text));
--   alter policy partes_archivos_delete on storage.objects using (((bucket_id = 'partes'::text) AND es_jefe()));
--   -- Las funciones nuevas pueden quedarse (nadie más las usa) o:
--   drop function if exists public.ve_parte(uuid), public.ve_obra(uuid), public.ve_todas_obras();
-- =============================================================================

-- 1. Funciones ----------------------------------------------------------------
create or replace function public.ve_todas_obras()
returns boolean language sql stable security definer set search_path to 'public' as $$
  select coalesce(public.rol_actual() in ('admin', 'presupuestos'), false)
$$;

create or replace function public.ve_obra(p_obra uuid)
returns boolean language sql stable security definer set search_path to 'public' as $$
  select public.ve_todas_obras()
      or exists (select 1 from public.obra_empleados oe
                  where oe.obra_id = p_obra and oe.empleado_id = public.empleado_id_actual())
      or public.planificado_en_obra(p_obra)
$$;

create or replace function public.ve_parte(p_parte uuid)
returns boolean language sql stable security definer set search_path to 'public' as $$
  select exists (select 1 from public.partes p where p.id = p_parte and public.ve_obra(p.obra_id))
$$;

revoke all on function public.ve_todas_obras(), public.ve_obra(uuid), public.ve_parte(uuid) from public, anon;
grant execute on function public.ve_todas_obras(), public.ve_obra(uuid), public.ve_parte(uuid) to authenticated;

-- 2. Quien crea una obra (sin ver todas) queda asignado a ella -----------------
create or replace function public.obra_asigna_creador()
returns trigger language plpgsql security definer set search_path to 'public' as $$
declare v_emp uuid := public.empleado_id_actual();
begin
  if v_emp is not null and not public.ve_todas_obras() then
    insert into public.obra_empleados (obra_id, empleado_id) values (new.id, v_emp)
    on conflict do nothing;
  end if;
  return null;
end $$;
revoke all on function public.obra_asigna_creador() from public, anon;

drop trigger if exists obras_asigna_creador on public.obras;
create trigger obras_asigna_creador after insert on public.obras
  for each row execute function public.obra_asigna_creador();

-- 3. obras --------------------------------------------------------------------
alter policy obras_select on public.obras using (ve_obra(id));
alter policy obras_update on public.obras using (es_comercial() and ve_obra(id)) with check (es_comercial() and ve_obra(id));
alter policy obras_delete on public.obras using (es_jefe() and ve_obra(id));

-- 4. obra_empleados: solo Administración asigna ------------------------------
alter policy obra_empleados_select on public.obra_empleados using (empleado_id = empleado_id_actual() or ve_obra(obra_id));
alter policy obra_empleados_insert on public.obra_empleados with check (es_admin());
alter policy obra_empleados_update on public.obra_empleados using (es_admin()) with check (es_admin());
alter policy obra_empleados_delete on public.obra_empleados using (es_admin());

-- 5. Datos por obra -------------------------------------------------------------
alter policy obra_fases_insert on public.obra_fases with check (es_comercial() and ve_obra(obra_id));
alter policy obra_fases_update on public.obra_fases using (ve_obra(obra_id)) with check (ve_obra(obra_id));
alter policy obra_fases_delete on public.obra_fases using (es_comercial() and ve_obra(obra_id));

alter policy obra_documentos_equipo on public.obra_documentos
  using ((es_jefe() or es_presupuestos()) and ve_obra(obra_id))
  with check ((es_jefe() or es_presupuestos()) and ve_obra(obra_id));

alter policy incidencias_select on public.incidencias using ((es_jefe() or pertenece_a_obra(obra_id)) and (obra_id is null or ve_obra(obra_id)));
alter policy incidencias_insert on public.incidencias with check ((es_jefe() or pertenece_a_obra(obra_id)) and (obra_id is null or ve_obra(obra_id)));
alter policy incidencias_update on public.incidencias using (es_jefe() and (obra_id is null or ve_obra(obra_id))) with check (es_jefe() and (obra_id is null or ve_obra(obra_id)));
alter policy incidencias_delete on public.incidencias using (es_jefe() and (obra_id is null or ve_obra(obra_id)));

alter policy partes_select on public.partes using (ve_obra(obra_id));
alter policy partes_insert on public.partes with check ((es_comercial() or autor_id = empleado_id_actual()) and ve_obra(obra_id));
alter policy partes_update on public.partes
  using ((es_comercial() and ve_obra(obra_id)) or (autor_id = empleado_id_actual() and coalesce(estado, '') <> all (array['enviado', 'anulado'])))
  with check ((es_comercial() and ve_obra(obra_id)) or autor_id = empleado_id_actual());
alter policy partes_delete on public.partes using (es_comercial() and ve_obra(obra_id));

alter policy parte_horas_insert on public.parte_horas with check ((es_comercial() and ve_parte(parte_id)) or parte_es_mio(parte_id));
alter policy parte_horas_update on public.parte_horas using ((es_comercial() and ve_parte(parte_id)) or parte_es_mio(parte_id)) with check ((es_comercial() and ve_parte(parte_id)) or parte_es_mio(parte_id));
alter policy parte_horas_delete on public.parte_horas using ((es_comercial() and ve_parte(parte_id)) or parte_es_mio(parte_id));
alter policy parte_materiales_insert on public.parte_materiales with check ((es_comercial() and ve_parte(parte_id)) or parte_es_mio(parte_id));
alter policy parte_materiales_update on public.parte_materiales using ((es_comercial() and ve_parte(parte_id)) or parte_es_mio(parte_id)) with check ((es_comercial() and ve_parte(parte_id)) or parte_es_mio(parte_id));
alter policy parte_materiales_delete on public.parte_materiales using ((es_comercial() and ve_parte(parte_id)) or parte_es_mio(parte_id));
alter policy parte_fases_insert on public.parte_fases with check ((es_comercial() and ve_parte(parte_id)) or parte_es_mio(parte_id));
alter policy parte_reparto_insert on public.parte_reparto with check ((es_comercial() and ve_parte(parte_id)) or parte_es_mio(parte_id));
alter policy parte_adjuntos_delete on public.parte_adjuntos using ((es_comercial() and ve_parte(parte_id)) or parte_es_mio(parte_id));

alter policy material_ver on public.material_pedidos
  using (empleado_id_actual() is not null and (obra_id is null or pedido_por = empleado_id_actual() or ve_obra(obra_id)));
alter policy material_apuntar on public.material_pedidos
  with check (empleado_id_actual() is not null and (obra_id is null or ve_obra(obra_id)));
alter policy material_cambiar on public.material_pedidos
  using (empleado_id_actual() is not null and (obra_id is null or pedido_por = empleado_id_actual() or ve_obra(obra_id)))
  with check (empleado_id_actual() is not null and (obra_id is null or pedido_por = empleado_id_actual() or ve_obra(obra_id)));
alter policy material_borrar on public.material_pedidos
  using (pedido_por = empleado_id_actual() or (es_jefe() and (obra_id is null or ve_obra(obra_id))));

alter policy notas_ver on public.notas_equipo
  using (empleado_id_actual() is not null and (obra_id is null or autor_id = empleado_id_actual() or ve_obra(obra_id)));
alter policy notas_apuntar on public.notas_equipo
  with check (empleado_id_actual() is not null and (obra_id is null or ve_obra(obra_id)));
alter policy notas_borrar on public.notas_equipo
  using (autor_id = empleado_id_actual() or (es_jefe() and (obra_id is null or ve_obra(obra_id))));

alter policy legalizaciones_comercial on public.legalizaciones
  using (es_comercial() and (obra_id is null or ve_obra(obra_id)))
  with check (es_comercial() and (obra_id is null or ve_obra(obra_id)));

-- Archivos: la primera carpeta es el id de la obra (obra-docs) o del parte (partes).
-- El EXISTS sigue la RLS de obras / partes.
alter policy obra_docs_select on storage.objects
  using (bucket_id = 'obra-docs' and (es_jefe() or es_presupuestos())
         and exists (select 1 from public.obras o where o.id::text = (storage.foldername(name))[1]));
alter policy obra_docs_insert on storage.objects
  with check (bucket_id = 'obra-docs' and (es_jefe() or es_presupuestos())
         and exists (select 1 from public.obras o where o.id::text = (storage.foldername(name))[1]));
alter policy obra_docs_delete on storage.objects
  using (bucket_id = 'obra-docs' and (es_jefe() or es_presupuestos())
         and exists (select 1 from public.obras o where o.id::text = (storage.foldername(name))[1]));
alter policy partes_archivos_select on storage.objects
  using (bucket_id = 'partes'
         and exists (select 1 from public.partes p where p.id::text = (storage.foldername(name))[1]));
alter policy partes_archivos_delete on storage.objects
  using (bucket_id = 'partes' and es_jefe()
         and exists (select 1 from public.partes p where p.id::text = (storage.foldername(name))[1]));

-- 6. planificacion: el jefe planifica en sus obras ----------------------------
alter policy planificacion_select on public.planificacion
  using (ve_costes() or empleado_id = empleado_id_actual() or (es_jefe() and ve_obra(obra_id)));
alter policy planificacion_insert on public.planificacion with check (ve_costes() or (es_jefe() and ve_obra(obra_id)));
alter policy planificacion_update on public.planificacion
  using (ve_costes() or (es_jefe() and ve_obra(obra_id)))
  with check (ve_costes() or (es_jefe() and ve_obra(obra_id)));
alter policy planificacion_delete on public.planificacion using (ve_costes() or (es_jefe() and ve_obra(obra_id)));
