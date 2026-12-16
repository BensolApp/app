-- etapa179 · Anticipos del mes (MEM-014 §3)
-- Qué hace: (1) un tercero «trabajador» exige empleado (check NOT VALID: los antiguos sin enlazar se
--   arreglan desde /admin › Terceros; cualquier cambio en ellos ya lo exige), un empleado solo en un
--   tercero y de la misma marca; (2) enlaza «Lucio» → Lucio Benitez Bermudez (único candidato BENSOL);
--   «Benito» queda sin enlazar (no hay ficha de empleado que coincida); (3) RPC mis_anticipos(p_mes):
--   solo fecha e importe del propio empleado (movimientos «adelanto» clasificados + saldos «anticipo»).
-- Permisos: RPC security definer, search_path '', solo authenticated; anon sin privilegios.
-- Bajada: aplicadas/down/etapa179_down.sql
-- Prueba previa: do $$ … raise exception 'OK_ROLLBACK' $$ (16-12-2026).

alter table public.teso_terceros
  add constraint teso_terceros_trabajador_empleado_check
    check (tipo <> 'trabajador' or empleado_id is not null) not valid;
create unique index teso_terceros_empleado_uk on public.teso_terceros (empleado_id) where empleado_id is not null;

create or replace function private.teso_terceros_empleado_marca()
 returns trigger language plpgsql set search_path = ''
as $$
begin
  if new.empleado_id is not null and new.marca is distinct from private.marca_empleado(new.empleado_id) then
    raise exception 'El empleado enlazado es de otra empresa.';
  end if;
  return new;
end $$;
revoke all on function private.teso_terceros_empleado_marca() from public, anon, authenticated;
create trigger ab_teso_terceros_empleado_marca before insert or update of empleado_id, marca on public.teso_terceros
  for each row execute function private.teso_terceros_empleado_marca();

update public.teso_terceros set empleado_id = 'b55d2134-3700-4c4a-8fd1-fe813d6a4d47'
 where id = '18c941e7-80ca-43f7-a1cf-fc30064f33cd' and empleado_id is null;

create or replace function public.mis_anticipos(p_mes date default current_date)
 returns table (fecha date, importe numeric, origen text)
 language sql stable security definer set search_path = ''
as $$
  with yo as (select public.empleado_id_actual() as id),
       mes as (select date_trunc('month', coalesce(p_mes, current_date))::date as d)
  select m.f_operacion, abs(m.importe), 'transferencia'::text
    from public.teso_movimientos m
    join public.teso_terceros t on t.id = m.tercero_id
   where t.empleado_id = (select id from yo) and (select id from yo) is not null
     and m.tipo = 'adelanto' and m.estado = 'clasificado'
     and m.f_operacion >= (select d from mes) and m.f_operacion < ((select d from mes) + interval '1 month')
  union all
  select s.fecha, s.importe, 'anticipo'::text
    from public.teso_saldos_terceros s
    join public.teso_terceros t on t.id = s.tercero_id
   where t.empleado_id = (select id from yo) and (select id from yo) is not null
     and s.clase = 'anticipo' and s.sentido = 'cobrar' and s.estado <> 'anulado'
     and s.fecha >= (select d from mes) and s.fecha < ((select d from mes) + interval '1 month')
  order by 1
$$;
revoke all on function public.mis_anticipos(date) from public, anon;
grant execute on function public.mis_anticipos(date) to authenticated;
