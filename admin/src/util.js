export const eur = (n) => (n == null || n === '' ? '—' : Number(n).toLocaleString('es-ES', { style: 'currency', currency: 'EUR', useGrouping: 'always' }));
export const fecha = (f) => (f ? String(f).slice(0, 10).split('-').reverse().join('/') : '');
export const trimestre = (f) => (f ? `${f.slice(0, 4)}-T${Math.floor((Number(f.slice(5, 7)) - 1) / 3) + 1}` : '');
export const codigoObra = (o) => (o && o.numero != null ? 'OB-' + String(o.numero).padStart(3, '0') : '');
export const nombreObra = (o) => (o ? [codigoObra(o), o.nombre || o.cliente].filter(Boolean).join(' · ') : '');
export const porId = (lista, id) => (id && (lista || []).find((x) => x.id === id)) || null;
// true si el foco está en un campo (ahí las teclas de atajo no hacen nada)
export const enCampo = (e) => /^(INPUT|SELECT|TEXTAREA)$/.test(e.target.tagName) || e.target.isContentEditable;
export const conModificador = (e) => e.ctrlKey || e.metaKey || e.altKey;
export const paletaAbierta = () => !!document.querySelector('.paleta');
