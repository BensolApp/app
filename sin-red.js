// Trabajo sin cobertura (dic-2026): cola de partes en IndexedDB y copia de los
// datos que hacen falta para abrir la app y hacer un parte sin red.
//
// - Cola: cada parte hecho sin red se guarda ENTERO (con sus fotos en dataURL)
//   bajo el id que generó el móvil. El servidor (crear_parte, etapa 117) es
//   idempotente por ese id: reintentar nunca duplica el parte.
// - Copia: obras, partes, fichajes, fases, plan… de la última carga con red, por
//   persona. Solo se usa al arrancar sin red.
// - Sesión: sin red y con el token caducado, supabase-js no devuelve sesión
//   (no puede renovarla). Para no echar a nadie al PIN en un sótano, se lee la
//   sesión guardada; al volver la red, supabase-js la renueva sola.
//
// Todo va con try/catch: si IndexedDB no está (modo privado), la app sigue
// como antes (sin red no se guarda) en vez de romperse.

const DB = 'bensol-sin-red';
let dbP = null;
function abrir() {
  if (!dbP) {
    dbP = new Promise((res, rej) => {
      const r = indexedDB.open(DB, 1);
      r.onupgradeneeded = () => {
        const db = r.result;
        if (!db.objectStoreNames.contains('partes')) db.createObjectStore('partes', { keyPath: 'id' });
        if (!db.objectStoreNames.contains('copia')) db.createObjectStore('copia');
      };
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
    dbP.catch(() => { dbP = null; });
  }
  return dbP;
}
async function op(store, modo, fn) {
  const db = await abrir();
  return new Promise((res, rej) => {
    const tx = db.transaction(store, modo);
    const r = fn(tx.objectStore(store));
    tx.oncomplete = () => res(r && 'result' in r ? r.result : undefined);
    tx.onerror = () => rej(tx.error);
    tx.onabort = () => rej(tx.error || new Error('IndexedDB abortado'));
  });
}

// ---- cola de partes ----
export const encolarParte = (item) => op('partes', 'readwrite', (s) => s.put(item));
export const partesEnCola = async () => {
  try { return ((await op('partes', 'readonly', (s) => s.getAll())) || []).sort((a, b) => (a.t || 0) - (b.t || 0)); }
  catch (e) { return []; }
};
export const quitarParte = (id) => op('partes', 'readwrite', (s) => s.delete(id));
export async function marcarParte(id, cambios) {
  const db = await abrir();
  return new Promise((res, rej) => {
    const tx = db.transaction('partes', 'readwrite');
    const s = tx.objectStore('partes');
    const g = s.get(id);
    g.onsuccess = () => { if (g.result) s.put(Object.assign(g.result, cambios)); };
    tx.oncomplete = () => res();
    tx.onerror = () => rej(tx.error);
  });
}
// Foto confirmada por el servidor: fuera de la cola. Con la última, fuera el parte.
// En una sola transacción: no pisa las que se hayan añadido mientras subía.
export async function quitarFotoParte(id, uid) {
  const db = await abrir();
  return new Promise((res, rej) => {
    const tx = db.transaction('partes', 'readwrite');
    const s = tx.objectStore('partes');
    const g = s.get(id);
    g.onsuccess = () => {
      const it = g.result; if (!it) return;
      it.draft.adjuntos = (it.draft.adjuntos || []).filter((a) => a.uid !== uid);
      if (it.draft.adjuntos.length) s.put(it); else s.delete(id);
    };
    tx.oncomplete = () => res();
    tx.onerror = () => rej(tx.error);
    tx.onabort = () => rej(tx.error || new Error('IndexedDB abortado'));
  });
}

// ---- fotos del parte a medias ----
// Una clave por foto en el almacén `copia`: no hace falta subir la versión de la base.
export const guardarFotoBorrador = (a) => op('copia', 'readwrite', (s) => s.put(a.data, 'foto:' + a.uid));
export const leerFotoBorrador = (uid) => op('copia', 'readonly', (s) => s.get('foto:' + uid));
export const quitarFotoBorrador = (uid) => op('copia', 'readwrite', (s) => s.delete('foto:' + uid));
export const borrarFotosBorrador = () => op('copia', 'readwrite', (s) => s.delete(IDBKeyRange.bound('foto:', 'foto:\uffff')));

// ---- copia de datos para abrir sin red ----
export async function guardarCopia(userId, datos) {
  try { await op('copia', 'readwrite', (s) => s.put({ userId, t: Date.now(), datos }, 'datos')); } catch (e) {}
}
export async function leerCopia(userId) {
  try {
    const c = await op('copia', 'readonly', (s) => s.get('datos'));
    return c && c.userId === userId ? c.datos : null;
  } catch (e) { return null; }
}
export async function borrarCopia() { try { await op('copia', 'readwrite', (s) => s.delete('datos')); } catch (e) {} }

// ---- sesión guardada (solo sin red) ----
export function sesionGuardada() {
  try {
    const s = JSON.parse(localStorage.getItem('bensol_auth') || 'null');
    return s && s.refresh_token && s.user && s.user.email ? s : null;
  } catch (e) { return null; }
}

// ¿Es un fallo de red (reintentar luego) y no un rechazo del servidor?
export const esFalloDeRed = (e) => !navigator.onLine
  || /failed to fetch|load failed|networkerror|network request failed|fetcherror|timeout|aborted/i.test((e && e.message) || String(e || ''));
