-- Bajada de etapa212: quita el cron, la función y el registro. (La Edge parte-drive v9 sigue
-- respondiendo a la app como la v8; el modo repaso solo lo usa este cron.)
select cron.unschedule('parte-drive-repaso') where exists (select 1 from cron.job where jobname = 'parte-drive-repaso');
drop function if exists public.partes_sin_drive(int);
drop table if exists public.parte_drive_repaso;
