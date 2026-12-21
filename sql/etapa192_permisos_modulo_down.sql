-- etapa192_permisos_modulo_down
-- Vuelta atrás de etapa192_permisos_modulo.sql: quita exactamente las políticas p1_ver_* y las dos funciones
-- de ayuda que añade la subida, y deja obra_docs_select/obra_docs_insert/obra_docs_delete de storage como estaban (pg_policies, 21/12). No toca ninguna otra política ni los permisos concedidos en usuario_permisos.
drop policy if exists p1_ver_obras on public.obras;
drop policy if exists p1_ver_obra_empleados on public.obra_empleados;
drop policy if exists p1_ver_obra_documentos on public.obra_documentos;
drop policy if exists p1_ver_obra_presupuesto_versiones on public.obra_presupuesto_versiones;
drop policy if exists p1_ver_teso_gasto_lineas on public.teso_gasto_lineas;
drop policy if exists p1_ver_certificaciones on public.certificaciones;
drop policy if exists p1_ver_certificacion_lineas on public.certificacion_lineas;
drop policy if exists p1_ver_obra_garantias on public.obra_garantias;
drop policy if exists p1_ver_facturas_emitidas on public.facturas_emitidas;
drop policy if exists p1_ver_teso_cobros_emitidas on public.teso_cobros_emitidas;
drop policy if exists p1_ver_facturas_recibidas on public.facturas_recibidas;
drop policy if exists p1_ver_teso_gastos on public.teso_gastos;
drop policy if exists p1_ver_teso_terceros on public.teso_terceros;
drop policy if exists p1_ver_teso_cuentas on public.teso_cuentas;
drop policy if exists p1_ver_teso_movimientos on public.teso_movimientos;
drop policy if exists p1_ver_teso_previsiones on public.teso_previsiones;
drop policy if exists p1_ver_planificacion on public.planificacion;
drop policy if exists p1_ver_epi_entregas on public.epi_entregas;
drop policy if exists p1_ver_obra_docs on storage.objects;
drop policy if exists obra_docs_select on storage.objects;
create policy obra_docs_select on storage.objects as permissive for select to authenticated
  using (((bucket_id = 'obra-docs'::text) AND (public.es_jefe() OR public.es_presupuestos()) AND (EXISTS ( SELECT 1
   FROM public.obras o
  WHERE ((o.id)::text = (storage.foldername(objects.name))[1])))));
drop policy if exists obra_docs_insert on storage.objects;
create policy obra_docs_insert on storage.objects as permissive for insert to authenticated
  with check (((bucket_id = 'obra-docs'::text) AND (public.es_jefe() OR public.es_presupuestos()) AND (EXISTS ( SELECT 1
   FROM public.obras o
  WHERE ((o.id)::text = (storage.foldername(objects.name))[1])))));
drop policy if exists obra_docs_delete on storage.objects;
create policy obra_docs_delete on storage.objects as permissive for delete to authenticated
  using (((bucket_id = 'obra-docs'::text) AND (public.es_jefe() OR public.es_presupuestos()) AND (EXISTS ( SELECT 1
   FROM public.obras o
  WHERE ((o.id)::text = (storage.foldername(objects.name))[1])))));
drop function if exists private.p1_obra_de_antes(text);
drop function if exists private.p1_doc_sin_costes(text);
drop function if exists private.p1_gasto_con_obra(uuid);
drop function if exists private.p1_cuenta_empresa(uuid);
drop function if exists private.p1_marca_obra_txt(text);
drop function if exists private.p1_gasto_personal(uuid);
drop function if exists private.p1_tercero_personal(uuid);
