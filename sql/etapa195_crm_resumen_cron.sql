-- etapa195_crm_resumen_cron
-- CRM de Marès (MAR-SIS-MEM-001 §3 A5, I3): resumen diario a Administración con la Edge Function crm-resumen
-- (verify_jwt false; cabecera x-clave = vault «avisos_clave», como recordatorio-citas). pg_cron va en UTC: se dispara
-- L-V a las 6:00 y 7:00 UTC y la función solo envía cuando en Madrid son las 8:00 (invierno y verano).
-- Vuelta atrás: etapa195_crm_resumen_cron_down.sql.
select cron.schedule('crm-resumen', '0 6,7 * * 1-5', $cron$
  select net.http_post(
    url     := 'https://qmlweijcckzdtnebhbdj.supabase.co/functions/v1/crm-resumen',
    headers := jsonb_build_object('Content-Type', 'application/json',
                 'x-clave', (select decrypted_secret from vault.decrypted_secrets where name = 'avisos_clave')),
    body    := '{"cron": true}'::jsonb,
    timeout_milliseconds := 60000);
$cron$);
