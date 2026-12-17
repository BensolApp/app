-- etapa186_login_intentos
-- DISEÑO (INF-006, lista_login): hoy anon recibe nombre, rol y EMAIL de los empleados activos para
-- «¿Quién eres?», y la app entra con signInWithPassword(email, PIN+'bensol').
--  1. Edge Function `entrar` (verify_jwt false): recibe {empleado_id, pin, marca}; con service role
--     busca el email (auth.users por empleados.user_id; si no, empleados.email), hace el login por
--     contraseña en el servidor y devuelve la sesión → supabase.auth.setSession en la app.
--  2. Límite: 5 fallos por empleado (o 20 por IP) en 15 min → bloqueo hasta que pasen 15 min.
--     Mismo error para PIN malo, empleado inexistente, inactivo u otra marca.
--  3. La app (sw bensol-v69) entra por `entrar` cuando conoce el id; Administración (tuerca) y
--     «Otro usuario» (email tecleado) siguen con signInWithPassword directo.
--  4. etapa187 (la última, con el front ya publicado): lista_login sin email.
-- Esta etapa: tabla de intentos solo para service_role (RLS sin políticas, sin grants a clientes).
create table if not exists public.login_intentos (
  id bigserial primary key,
  empleado_id uuid,
  ip text,
  ok boolean not null default false,
  creado_en timestamptz not null default now()
);
create index if not exists login_intentos_emp_idx on public.login_intentos (empleado_id, creado_en desc);
create index if not exists login_intentos_ip_idx on public.login_intentos (ip, creado_en desc);
alter table public.login_intentos enable row level security;
revoke all on table public.login_intentos from public, anon, authenticated;
revoke all on sequence public.login_intentos_id_seq from public, anon, authenticated;
comment on table public.login_intentos is 'Intentos de entrada por PIN vía Edge entrar (etapa186). Solo service_role.';
