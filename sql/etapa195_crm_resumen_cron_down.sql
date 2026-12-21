-- etapa195_crm_resumen_cron_down
-- Vuelta atrás de etapa195_crm_resumen_cron.sql: quita el cron del resumen diario del CRM de Marès.
-- La Edge Function crm-resumen se queda desplegada (sin cron no se llama).
select cron.unschedule('crm-resumen') where exists (select 1 from cron.job where jobname = 'crm-resumen');
