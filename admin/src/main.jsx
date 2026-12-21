import { render } from 'preact';
import { App, recargarPorVersion } from './app.jsx';
import './estilos.css';

render(<App />, document.getElementById('app'));

// Vite avisa con «vite:preloadError» cuando no encuentra un trozo de código: misma recarga única por versión.
addEventListener('vite:preloadError', (ev) => { if (recargarPorVersion(ev.payload || ev)) ev.preventDefault(); });
// Si la página cargó bien, se borra la marca para que una versión futura pueda volver a recargar una vez.
setTimeout(() => { try { sessionStorage.removeItem('erpRecargaVersion'); } catch (x) { /* nada */ } }, 10000);

// Aviso de versión nueva del ERP. GitHub Pages puede servir el index.html viejo unos minutos y un
// service worker antiguo de la app puede quedarse «esperando» con el ERP abierto: el ERP no lo activa
// solo (la app móvil puede tener un formulario a medias), pero avisa y deja actualizar con un clic.
const ESTE = (document.querySelector('script[src*="/admin/assets/index-"]') || {}).src || '';
const aviso = (txt, accion) => {
  if (document.getElementById('aviso-version')) return;
  const d = document.createElement('div');
  d.id = 'aviso-version';
  d.setAttribute('role', 'status');
  d.style.cssText = 'position:fixed;right:16px;bottom:16px;z-index:9999;background:var(--tinta,#1a1a1a);color:#fff;padding:10px 14px;border-radius:6px;font:13px Inter,system-ui,sans-serif;display:flex;gap:12px;align-items:center;box-shadow:0 2px 8px rgba(0,0,0,.25)';
  d.innerHTML = `<span>${txt}</span><button type="button" style="background:var(--acento,#fabf10);color:#1a1a1a;border:0;border-radius:4px;padding:6px 10px;font:600 13px Inter,system-ui,sans-serif;cursor:pointer">Actualizar</button>`;
  d.querySelector('button').onclick = accion;
  document.body.appendChild(d);
};
const recargar = () => location.reload();
async function mirarVersion() {
  try {
    const reg = navigator.serviceWorker && await navigator.serviceWorker.getRegistration('/');
    if (reg) {
      reg.update().catch(() => {});
      if (reg.waiting) {
        aviso('Hay una versión nueva de la app y del ERP.', () => {
          navigator.serviceWorker.addEventListener('controllerchange', recargar, { once: true });
          reg.waiting.postMessage({ tipo: 'activar' });
          setTimeout(recargar, 3000);
        });
        return;
      }
    }
    const html = await (await fetch('/admin/index.html', { cache: 'no-store' })).text();
    const m = html.match(/\/admin\/assets\/index-[^"']+\.js/);
    if (m && ESTE && !ESTE.endsWith(m[0])) aviso('Hay una versión nueva del ERP.', recargar);
  } catch (e) { /* sin red: ya se mirará */ }
}
mirarVersion();
setInterval(mirarVersion, 5 * 60 * 1000);
addEventListener('focus', mirarVersion);
