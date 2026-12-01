// Service Worker ligero para habilitación PWA instalable en móviles (Android / iOS)
const CACHE_NAME = 'olga-shell-v3';

self.addEventListener('install', (event) => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const reqUrl = (event.request.url || '').toLowerCase();
  if (
    event.request.method !== 'GET' ||
    reqUrl.includes('/api/') ||
    reqUrl.includes('whatsapp') ||
    reqUrl.includes('qr') ||
    reqUrl.includes('generativelanguage')
  ) {
    return;
  }

  const req = event.request;
  const url = new URL(req.url);
  // Nunca interceptar orígenes externos ni recursos internos de Vite
  if (
    url.origin !== self.location.origin ||
    url.pathname.startsWith('/@vite/')
  ) {
    return;
  }

  // Estrategia Network-First segura para mantener la consola siempre actualizada
  event.respondWith(
    fetch(req).catch(() =>
      caches.match(req).then((cached) => cached || Response.error())
    )
  );
});
