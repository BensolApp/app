export const eur = (n) => (n == null || n === '' ? '—' : Number(n).toLocaleString('es-ES', { style: 'currency', currency: 'EUR', useGrouping: 'always' }));
export const fecha = (f) => (f ? String(f).slice(0, 10).split('-').reverse().join('/') : '');
export const trimestre = (f) => (f ? `${f.slice(0, 4)}-T${Math.floor((Number(f.slice(5, 7)) - 1) / 3) + 1}` : '');
export const codigoObra = (o) => (o && o.numero != null ? 'OB-' + String(o.numero).padStart(3, '0') : '');
export const nombreObra = (o) => (o ? [codigoObra(o), o.nombre || o.cliente].filter(Boolean).join(' · ') : '');
export const porId = (lista, id) => (id && (lista || []).find((x) => x.id === id)) || null;
// true si el foco está en un campo (ahí las teclas de atajo no hacen nada)
// La hoja (R4) tiene su propio teclado: dentro de ella no valen los atajos de la pantalla
export const enCampo = (e) => /^(INPUT|SELECT|TEXTAREA)$/.test(e.target.tagName) || e.target.isContentEditable || !!(e.target.closest && e.target.closest('.hoja'));
export const conModificador = (e) => e.ctrlKey || e.metaKey || e.altKey;
export const paletaAbierta = () => !!document.querySelector('.paleta');
export const pct = (n) => (n == null || n === '' ? '—' : Number(n).toLocaleString('es-ES', { maximumFractionDigits: 1 }) + ' %');
export const num = (n, d = 2) => (n == null || n === '' ? '—' : Number(n).toLocaleString('es-ES', { maximumFractionDigits: d, useGrouping: 'always' }));
export const hoyIso = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
export const mesTxt = (f) => (f ? new Date(String(f).slice(0, 10) + 'T12:00').toLocaleDateString('es-ES', { month: 'short', year: 'numeric' }) : '');
// Texto con enlaces → [{ t }, { url }]. Solo https; el resto se queda como texto (lo escapa Preact al pintarlo).
export const trozosConEnlaces = (texto) => String(texto ?? '').split(/(https:\/\/[^\s<>"'«»]+)/).flatMap((t, i) => {
  if (i % 2 === 0) return t ? [{ t }] : [];
  const url = t.replace(/[.,;:!?)\]]+$/, '');
  try { if (new URL(url).protocol !== 'https:') return [{ t }]; } catch { return [{ t }]; }
  return url === t ? [{ url }] : [{ url }, { t: t.slice(url.length) }];
});
