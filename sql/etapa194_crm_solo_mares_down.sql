-- etapa194_crm_solo_mares_down
-- Vuelta atrás de etapa194_crm_solo_mares.sql: quita el check «solo MARES» de las tablas crm_* (queda el check D11).
alter table public.crm_empresas    drop constraint if exists crm_empresas_solo_mares;
alter table public.crm_contactos   drop constraint if exists crm_contactos_solo_mares;
alter table public.crm_oportunidades drop constraint if exists crm_oportunidades_solo_mares;
alter table public.crm_actividades drop constraint if exists crm_actividades_solo_mares;
alter table public.crm_gastos      drop constraint if exists crm_gastos_solo_mares;
alter table public.crm_exclusiones drop constraint if exists crm_exclusiones_solo_mares;
