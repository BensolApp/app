// Vistas guardadas por usuario (X1): columnas, orden, agrupación y filtros de una
// pantalla. Nunca datos: lo que se puede leer lo sigue mandando la RLS de cada tabla.
// Tabla preferencias_usuario (RLS: solo las del propio usuario). Mientras no exista
// en la base, se guardan en este navegador.
import { supabase } from './datos.js';

const local = (p) => `bensol-vistas:${p}`;
const leerLocal = (p) => { try { return JSON.parse(localStorage.getItem(local(p)) || '[]'); } catch { return []; } };
const escribirLocal = (p, v) => { try { localStorage.setItem(local(p), JSON.stringify(v)); } catch { /* sin almacenamiento */ } };
// 42P01: no existe la tabla · PGRST205: no está en la caché del esquema
const sinTabla = (e) => e && (e.code === '42P01' || e.code === 'PGRST205');
let enBase = true;

export async function vistas(pantalla) {
  if (enBase) {
    const r = await supabase.from('preferencias_usuario').select('nombre,datos').eq('pantalla', pantalla).order('nombre');
    if (!r.error) return r.data;
    if (!sinTabla(r.error)) throw r.error;
    enBase = false;
  }
  return leerLocal(pantalla);
}

export async function guardarVista(pantalla, nombre, datos) {
  if (enBase) {
    const r = await supabase.from('preferencias_usuario').upsert({ pantalla, nombre, datos }, { onConflict: 'user_id,pantalla,nombre' });
    if (!r.error) return;
    if (!sinTabla(r.error)) throw r.error;
    enBase = false;
  }
  escribirLocal(pantalla, [...leerLocal(pantalla).filter((v) => v.nombre !== nombre), { nombre, datos }].sort((a, b) => a.nombre.localeCompare(b.nombre, 'es')));
}

export async function borrarVista(pantalla, nombre) {
  if (enBase) {
    const r = await supabase.from('preferencias_usuario').delete().eq('pantalla', pantalla).eq('nombre', nombre);
    if (!r.error) return;
    if (!sinTabla(r.error)) throw r.error;
    enBase = false;
  }
  escribirLocal(pantalla, leerLocal(pantalla).filter((v) => v.nombre !== nombre));
}
