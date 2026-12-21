-- etapa193_crm_mares_down
-- Vuelta atrás de etapa193_crm_mares.sql: quita el disparador A1 de web_contactos, vistas, tablas CRM (con sus datos,
-- políticas y disparadores), funciones, contador, filas de private.d11_rls_cfg, permisos 'comercial' y el módulo
-- del check, y el alta de Administración en MARES. No toca web_contactos (las entradas web se conservan).
-- La auditoría se conserva (es inmutable).
drop trigger if exists zz_crm_desde_web on public.web_contactos;
drop function if exists private.crm_desde_web();
drop view if exists public.v_crm_kpi;
drop view if exists public.v_crm_embudo;
drop table if exists public.crm_actividades;
drop table if exists public.crm_oportunidades;
drop table if exists public.crm_contactos;
drop table if exists public.crm_empresas;
drop table if exists public.crm_gastos;
drop table if exists public.crm_exclusiones;
drop table if exists private.crm_contador;
drop function if exists private.crm_oportunidad_antes();
drop function if exists private.crm_oportunidad_despues();
drop function if exists private.crm_tocar_actualizado();
drop function if exists private.marca_crm_empresa(uuid);
drop function if exists private.marca_crm_contacto(uuid);
drop function if exists private.marca_crm_oportunidad(uuid);
drop function if exists private.marca_web_contacto(uuid);
drop function if exists private.crm_tel_norm(text);
drop function if exists private.crm_mas_laborables(date, int);
delete from private.d11_rls_cfg
 where tabla in ('crm_empresas','crm_contactos','crm_oportunidades','crm_actividades','crm_gastos','crm_exclusiones');

delete from public.usuario_permisos where modulo = 'comercial';
alter table public.usuario_permisos drop constraint usuario_permisos_modulo_check;
alter table public.usuario_permisos add constraint usuario_permisos_modulo_check
  check (modulo = any (array['obras','presupuestos','certificaciones','facturas','tesoreria','contabilidad',
                             'personal','planificacion','informes','ajustes']));

-- Alta de Administración en MARES (solo si su empleado es de BENSOL: no quita a nadie dado de alta como empleado de Marès)
delete from public.usuario_marcas um
 using public.empleados e
 where e.user_id = um.user_id and um.marca = 'MARES' and um.rol = 'admin' and e.marca = 'BENSOL' and e.rol = 'admin';
