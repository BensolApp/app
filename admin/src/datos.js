// Acceso a datos del panel. Usa el MISMO cliente que la app (supabase-client.js:
// misma clave publicable y mismo storageKey), así que la sesión iniciada en la
// app vale aquí. Las funciones de Tesorería y Facturas son las de la app.
import supabase from '../../supabase-client.js';
import * as teso from '../../tesoreria.js';
import * as fr from '../../facturas-recibidas.js';

export { supabase, teso, fr };

// Marca de los módulos de BENSOL (todos menos Comercial). Comercial usa la marca activa (marcaActiva()).
export const MARCA = 'BENSOL';

export const ok = ({ data, error }) => { if (error) throw error; return data; };
// Lectura con error claro: await leer(supabase.from(...)...)
export const leer = async (q) => ok(await q);
// Todas las filas, de 1.000 en 1.000 (el servidor corta en 1.000).
export { leerTodo } from '../../paginar.js';

// Igual que la app: el rol sale de `empleados` (user_id = usuario de la sesión).
// Esto solo decide qué se enseña; lo que de verdad se puede leer o escribir lo manda RLS.
// P1 (etapa192): entra el administrador o quien tenga al menos un «ver» en BENSOL (usuario_permisos;
// cada usuario lee solo sus filas). Sin administración, el panel es de solo lectura.
// Suposición aceptada (P1, 21/12): el ERP es de BENSOL; un administrador solo de Marès no entra.
// crear/editar/borrar: solo los usa Comercial (los módulos de BENSOL siguen escribiendo solo con esAdmin()).
export const permisos = { admin: false, ver: new Set(), crear: new Set(), editar: new Set(), borrar: new Set(), exportar: new Set(), ver_costes: new Set(), mod: '' };
// ¿Puede <accion> en <modulo>? El administrador, siempre. mod: el módulo de la pantalla abierta (app.jsx).
export const puede = (modulo, accion = 'ver') => permisos.admin || !!(permisos[accion] && permisos[accion].has(modulo));
export const esAdmin = () => permisos.admin;
export const veCostes = () => puede(permisos.mod, 'ver_costes');
export const veExportar = () => puede(permisos.mod, 'exportar');

// MAR-SIS-MEM-001 I2: marca activa. El ERP sigue siendo de BENSOL (MARCA y todos sus módulos no cambian);
// quien además tenga MARES en usuario_marcas puede pasar a «Marès Fachadas», donde solo existe el módulo
// Comercial (CRM) y los permisos se leen de MARES. Los datos los separa RLS (d11_marca + private.puede
// ('comercial', acción, marca)); el panel, además, filtra siempre por la marca activa.
export const MARCAS = { BENSOL: 'BENSOL', MARES: 'Marès Fachadas' };
const CLAVE_MARCA = 'erp-marca';
export const sesionMarca = { activa: 'BENSOL', marcas: ['BENSOL'] };
// etapa237: espacio aislado «Obra por medición» (no es una empresa: solo permisos). Lo ve quien es administrador en él.
export const ESPACIO = 'TUCUMAN';
export const espacioMedicion = { ve: false, nombre: '' };
export const marcaActiva = () => sesionMarca.activa;
export const esMares = () => sesionMarca.activa === 'MARES';
const marcaGuardada = () => { try { return localStorage.getItem(CLAVE_MARCA) || ''; } catch { return ''; } };
// Cambiar de marca recarga el panel: así no queda en memoria nada de la otra marca.
export function cambiarMarca(m) {
  try { localStorage.setItem(CLAVE_MARCA, m); } catch { /* sin almacenamiento: vuelve a BENSOL al recargar */ }
  location.hash = m === 'MARES' ? '#/comercial/bandeja' : '#/inicio';
  location.reload();
}
async function permisosDe(user, marca) {
  const filas = ok(await supabase.from('usuario_permisos').select('modulo,accion').eq('user_id', user.id).eq('marca', marca));
  for (const f of filas) if (permisos[f.accion] instanceof Set) permisos[f.accion].add(f.modulo);
}
export async function acceso() {
  const { data } = await supabase.auth.getSession();
  const user = data && data.session && data.session.user;
  if (!user) return { estado: 'sin_sesion' };
  const emp = ok(await supabase.from('empleados').select('id,nombre,rol').eq('user_id', user.id).eq('marca', MARCA).maybeSingle());
  if (!emp) return { estado: 'sin_permiso', emp };
  // Marcas del usuario (RLS: cada uno lee sus filas). Si falla la lectura, se queda en BENSOL como hasta ahora.
  const um = await supabase.from('usuario_marcas').select('marca,rol').eq('user_id', user.id);
  const mares = !um.error && (um.data || []).find((f) => f.marca === 'MARES');
  if (mares && marcaGuardada() === 'MARES') {
    // Igual que private.es_admin_marca: administrador (es_admin) y rol admin en MARES.
    if (emp.rol === 'admin' && mares.rol === 'admin') permisos.admin = true;
    else await permisosDe(user, 'MARES');
    if (puede('comercial')) {
      Object.assign(sesionMarca, { activa: 'MARES', marcas: ['BENSOL', 'MARES'] });
      return { estado: 'ok', emp };
    }
    permisos.admin = false; for (const k of ['ver', 'crear', 'editar', 'borrar', 'exportar', 'ver_costes']) permisos[k].clear();
  }
  if (mares) sesionMarca.marcas = ['BENSOL', 'MARES'];
  espacioMedicion.ve = emp.rol === 'admin' && !um.error && (um.data || []).some((f) => f.marca === ESPACIO && f.rol === 'admin');
  if (espacioMedicion.ve) { const o = await supabase.from('med_obras').select('nombre').eq('activa', true).order('creado_en').limit(1); espacioMedicion.nombre = (o.data && o.data[0] && o.data[0].nombre) || ''; }
  if (emp.rol === 'admin') { permisos.admin = true; return { estado: 'ok', emp }; }
  await permisosDe(user, MARCA);
  if (!permisos.ver.size) return { estado: 'sin_permiso', emp };
  return { estado: 'ok', emp };
}

export async function cargarBase() {
  // Marès: nada de BENSOL en memoria (el módulo Comercial carga lo suyo).
  if (esMares()) return { cuentas: [], terceros: [], reglas: [], obras: [], facturas: [], gastos: [], empleados: [], pagos: [] };
  const [d, obras, facturas, gastos, empleados, pagos] = await Promise.all([
    teso.cargar(supabase, MARCA),
    supabase.from('obras').select('id,numero,nombre,cliente,direccion,poblacion,estado,lat,lng,radio_m').order('numero', { ascending: false }).then(ok),
    fr.listar(supabase, { marca: MARCA, limite: null }),
    teso.gastos(supabase, { marca: MARCA }),
    supabase.from('empleados').select('id,nombre,nombre_completo,rol,activo,orden_plan,marca').eq('marca', MARCA).then(ok),
    teso.pagosFacturas(supabase, MARCA),   // «pagada» sale de la conciliación (v_factura_pago)
  ]);
  return { ...d, obras, facturas, gastos, empleados, pagos };
}
