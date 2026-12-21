-- etapa194_crm_solo_mares
-- CRM de Marès (MAR-SIS-MEM-001, I3): el CRM es solo de Marès por ahora. Check marca = 'MARES' en las 6 tablas crm_*
-- para que un administrador de las dos marcas (d11_marca le deja escribir BENSOL y MARES) no pueda crear filas BENSOL.
-- Se suma al check D11 de marcas (no lo sustituye). Si algún día el CRM sirve a otra marca, se quita este check.
-- Vuelta atrás: etapa194_crm_solo_mares_down.sql. Prueba (BEGIN…ROLLBACK): etapa194_crm_solo_mares_prueba.sql.
alter table public.crm_empresas    add constraint crm_empresas_solo_mares    check (marca = 'MARES');
alter table public.crm_contactos   add constraint crm_contactos_solo_mares   check (marca = 'MARES');
alter table public.crm_oportunidades add constraint crm_oportunidades_solo_mares check (marca = 'MARES');
alter table public.crm_actividades add constraint crm_actividades_solo_mares check (marca = 'MARES');
alter table public.crm_gastos      add constraint crm_gastos_solo_mares      check (marca = 'MARES');
alter table public.crm_exclusiones add constraint crm_exclusiones_solo_mares check (marca = 'MARES');
