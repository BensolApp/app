-- Prueba de etapa212 (BEGIN … ROLLBACK). 1) anon y authenticated no ejecutan partes_sin_drive;
-- 2) authenticated no inserta en el registro; 3) 3 fallos sacan un parte de la lista; 4) el cron existe.
begin;
do $$
declare v uuid; n1 int; n2 int;
begin
  if has_function_privilege('anon', 'public.partes_sin_drive(int)', 'execute')
     or has_function_privilege('authenticated', 'public.partes_sin_drive(int)', 'execute') then
    raise exception 'FALLO: partes_sin_drive ejecutable desde la app'; end if;
  if has_table_privilege('authenticated', 'public.parte_drive_repaso', 'insert') then raise exception 'FALLO: la app puede escribir el registro'; end if;
  select parte_id into v from public.partes_sin_drive(1);
  if v is not null then
    select count(*) into n1 from public.partes_sin_drive(1000);
    insert into public.parte_drive_repaso (parte_id, ok, error) select v, false, 'prueba' from generate_series(1, 3);
    select count(*) into n2 from public.partes_sin_drive(1000);
    if n2 <> n1 - 1 then raise exception 'FALLO: 3 fallos no lo sacan (% → %)', n1, n2; end if;
  end if;
  if not exists (select 1 from cron.job where jobname = 'parte-drive-repaso') then raise exception 'FALLO: falta el cron'; end if;
  raise notice 'etapa212 OK';
end $$;
rollback;
