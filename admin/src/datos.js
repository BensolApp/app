// Acceso a datos del panel. Usa el MISMO cliente que la app (supabase-client.js:
// misma clave publicable y mismo storageKey), así que la sesión iniciada en la
// app vale aquí. Las funciones de Tesorería y Facturas son las de la app.
import supabase from '../../supabase-client.js';
import * as teso from '../../tesoreria.js';
import * as fr from '../../facturas-recibidas.js';

export { supabase, teso, fr };

// El panel es solo de BENSOL: Marès tiene su propia app y sus propios datos.
export const MARCA = 'BENSOL';

export const ok = ({ data, error }) => { if (error) throw error; return data; };
// Lectura con error claro: await leer(supabase.from(...)...)
export const leer = async (q) => ok(await q);
// Todas las filas, de 1.000 en 1.000 (el servidor corta en 1.000). q: () => consulta con orden estable, sin .range().
export async function leerTodo(q, paso = 1000) {
  const todo = [];
  for (let d = 0; ; d += paso) {
    const r = await leer(q().range(d, d + paso - 1));
    todo.push(...r);
    if (r.length < paso) return todo;
  }
}

// Igual que la app: el rol sale de `empleados` (user_id = usuario de la sesión).
// Esto solo decide qué se enseña; lo que de verdad se puede leer o escribir lo manda RLS.
export async function acceso() {
  const { data } = await supabase.auth.getSession();
  const user = data && data.session && data.session.user;
  if (!user) return { estado: 'sin_sesion' };
  const emp = ok(await supabase.from('empleados').select('id,nombre,rol').eq('user_id', user.id).maybeSingle());
  if (!emp || emp.rol !== 'admin') return { estado: 'sin_permiso', emp };
  return { estado: 'ok', emp };
}

export async function cargarBase() {
  const [d, obras, facturas, gastos, empleados, pagos] = await Promise.all([
    teso.cargar(supabase, MARCA),
    supabase.from('obras').select('id,numero,nombre,cliente,direccion,poblacion,estado,lat,lng,radio_m').order('numero', { ascending: false }).then(ok),
    fr.listar(supabase, { marca: MARCA, limite: 2000 }),
    teso.gastos(supabase, { marca: MARCA }),
    supabase.from('empleados').select('id,nombre,nombre_completo,rol,activo,orden_plan,marca').then(ok),
    teso.pagosFacturas(supabase, MARCA),   // «pagada» sale de la conciliación (v_factura_pago)
  ]);
  return { ...d, obras, facturas, gastos, empleados, pagos };
}
