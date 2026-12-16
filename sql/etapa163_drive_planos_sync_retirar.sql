-- etapa163 · MEM-013: retirar drive-planos-sync (decisión 15-12: la app, PR #44, es la vía principal)
-- Solo triggers y cron. NO se borra la Edge Function drive-planos-sync ni la función SQL drive_planos_avisar().
-- DOWN: down/etapa163_down.sql
drop trigger if exists obra_empleados_drive_planos on public.obra_empleados;
drop trigger if exists obras_drive_planos on public.obras;
drop trigger if exists empleados_drive_planos on public.empleados;
select cron.unschedule('drive-planos-sync') where exists (select 1 from cron.job where jobname = 'drive-planos-sync');
