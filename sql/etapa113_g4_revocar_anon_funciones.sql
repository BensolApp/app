-- =============================================================================
-- etapa113_g4_revocar_anon_funciones
-- YA APLICADA EN PRODUCCIÓN. Se guarda aquí como registro.
--
-- QUÉ HACE: las funciones auxiliares internas solo las ejecutan usuarios con
-- sesión (authenticated) y el service role; se retira el permiso a public/anon.
--
-- CÓMO REVERTIR (no recomendado):
--   grant execute on function <cada función de abajo> to anon;
-- =============================================================================

do $$
declare
  f text;
begin
  foreach f in array array[
    'public.cliente_asignado(uuid)',
    'public.coste_hora_de(uuid, date)',
    'public.coste_hora_externo(text, date)',
    'public.disponible_imputar_minutos(uuid, date)',
    'public.generar_fases_obra(uuid)',
    'public.presencia_minutos_dia(uuid, date)',
    'public.proponer_imputaciones(uuid, date)',
    'public.parte_es_mio(uuid)',
    'public.pertenece_a_obra(uuid)',
    'public.planificado_en_obra(uuid, date)',
    'public.visita_asignada(uuid)'
  ] loop
    execute format('revoke execute on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated, service_role', f);
  end loop;
end $$;
