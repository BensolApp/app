const CACHE = 'bensol-v88';
const ASSETS = ['./', './index.html', './css/tokens.css', './css/componentes.css', './css/bensol.css', './manifest.webmanifest', './medicion.html', './medicion.js', './medicion.webmanifest', './supabase-client.js', './supabase-auth.js', './supabase-db.js', './visitas-schemas.js', './visitas-form.js', './visitas-db.js', './presu-idiomas.js', './bc3-import.js', './partidas-calc.js', './facturas-recibidas.js', './tesoreria.js', './paginar.js', './sin-red.js', './icon-192.png?v=5', './icon-512.png?v=5', './icon-maskable.png?v=5', './logo-trans.png?v=5', './logo-blanco.png?v=5', './logo-s-blanco.png?v=5', './fondo-login.jpg', './icon-180.png?v=5', './vendor/html2canvas.min.js', './vendor/jspdf.umd.min.js', './vendor/pdf-lib.min.js', './vendor/supabase-js-2.119.0.esm.js', './vendor/letra/barlow-semi-condensed-600.woff2', './vendor/letra/barlow-semi-condensed-700.woff2'];

// Al instalarse una versión nueva NO se activa sola: se queda esperando y la
// app enseña el cartel de «Actualizar». Antes se activaba y recargaba por su
// cuenta; ahora es la persona quien pulsa, y hasta que pulsa no puede seguir.
// (Si no hay ninguna versión controlando la página, sí se activa al momento:
// es la primera instalación y no hay nada que actualizar.)
self.addEventListener('install', (e) => {
  // Se pregunta siempre a la red (cache: 'no-cache'): si no, un logo cambiado con
  // el mismo nombre seguía saliendo viejo. Lo que no ha cambiado (lo que la página
  // acaba de bajar) contesta 304 y no se descarga otra vez.
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(ASSETS.map((u) => new Request(u, { cache: 'no-cache' })))).then(async () => {
    const abiertas = await self.clients.matchAll({ includeUncontrolled: true });
    if (!abiertas.some((c) => c.frameType === 'top-level' && self.registration.active)) return self.skipWaiting();
  }));
});

// El botón «Actualizar» de la app manda esto: la versión que esperaba pasa a
// mandar y la página se recarga (controllerchange).
self.addEventListener('message', (e) => {
  if (e.data && e.data.tipo === 'activar') self.skipWaiting();
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())
  );
});

// El CÓDIGO de la app (la página, sus módulos y css/) va a la RED PRIMERO, con el
// caché como red de seguridad si no hay cobertura.
//
// Antes iba al revés y por eso el móvil se quedaba con una versión vieja: al
// abrir la app se pintaba lo cacheado y la versión nueva se guardaba por
// detrás, así que solo se veía en la apertura SIGUIENTE. Si la app se queda
// abierta en segundo plano y nunca recarga de verdad, esa apertura siguiente
// puede no llegar en días, y se acumulan versiones de retraso.
//
// Las imágenes sí siguen saliendo del caché al instante: no cambian y así la
// app abre rápido.
const esCodigo = (req, url) =>
  req.mode === 'navigate'
  || url.pathname.endsWith('/')
  || /\.(html|js|css|webmanifest)$/i.test(url.pathname);

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  // Nunca cachear ni interceptar llamadas a Supabase (datos/auth/realtime):
  // deben ir siempre a la red para que la app online muestre datos reales.
  const url = new URL(req.url);
  if (url.origin !== location.origin || url.hostname.endsWith('.supabase.co')) return;
  // Los planos (función `planos`, MEM-013) no se guardan nunca en el móvil: ya lo cubre la línea
  // anterior (van a supabase.co); se deja explícito por si algún día se sirven por otro dominio.
  if (url.pathname.startsWith('/functions/v1/planos')) return;
  // El panel /admin/ va por su cuenta (build con hash): ni cachear ni interceptar.
  if (url.pathname.startsWith('/admin/') || url.pathname === '/admin') return;

  if (esCodigo(req, url)) {
    e.respondWith(
      // `cache: 'no-cache'` obliga a preguntar al servidor si hay versión nueva
      // (una petición condicional con ETag, muy barata). Sin esto, GitHub Pages
      // manda `max-age=600` y el navegador devolvía su copia de hasta 10
      // minutos sin preguntar: la app nueva estaba publicada y el móvil seguía
      // con la anterior.
      // Si la red tarda más de 3,5 s (poca cobertura) se sirve la copia del
      // caché; la respuesta de red, si llega después, la actualiza igual. Sin
      // copia en caché se espera a la red. El respaldo a index.html es solo
      // para navegaciones: a un .js nunca se le devuelve una página.
      (async () => {
        const red = fetch(req, { cache: 'no-cache' });
        e.waitUntil(red.then((res) => {
          if (!res || !res.ok) return;
          const copia = res.clone();
          return caches.open(CACHE).then((c) => c.put(req, copia));
        }).catch(() => {}));
        const tarde = new Promise((r) => setTimeout(r, 3500)).then(() => caches.match(req)).then((hit) => hit || red);
        try { return await Promise.race([red, tarde]); } catch (err) {
          const hit = await caches.match(req);
          if (hit) return hit;
          if (req.mode === 'navigate') { const idx = await caches.match('./index.html'); if (idx) return idx; }
          throw err;
        }
      })()
    );
    return;
  }

  e.respondWith(
    caches.match(req).then((hit) => {
      if (hit) {
        fetch(req).then((res) => { if (res && res.ok) caches.open(CACHE).then((c) => c.put(req, res.clone())); }).catch(() => {});
        return hit;
      }
      return fetch(req).then((res) => {
        if (res && res.ok) caches.open(CACHE).then((c) => c.put(req, res.clone()));
        return res;
      }).catch((err) => (req.mode === 'navigate' ? caches.match('./index.html') : Promise.reject(err)));
    })
  );
});
