/* Service worker ECHO WORLD.
 * Список файлов и версия кэша подставляются при `vite build` (см. vite.config.ts → плагин pwa).
 * Всё приложение лежит в кэше, поэтому игра запускается без интернета. */
const VERSION = '__VERSION__';
const PRECACHE = /*__PRECACHE__*/ [];
const CACHE = 'echo-world-' + VERSION;

const toUrl = (p) => new URL(p, self.registration.scope).href;

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE).then((cache) => cache.addAll(PRECACHE.map(toUrl)))
  );
  // Не активируемся сами: страница спросит игрока (сообщение SKIP_WAITING), чтобы не сломать идущую игру.
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(
        keys.filter((k) => k.startsWith('echo-world-') && k !== CACHE).map((k) => caches.delete(k))
      );
      await self.clients.claim();
    })()
  );
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') self.skipWaiting();
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  event.respondWith(
    (async () => {
      const cache = await caches.open(CACHE);

      // Открытие страницы: отдаём index.html из кэша, даже без сети.
      if (req.mode === 'navigate') {
        const shell = await cache.match(toUrl('./index.html'));
        if (shell) return shell;
        try {
          return await fetch(req);
        } catch (e) {
          return new Response('Нет сети', { status: 503, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
        }
      }

      const hit = await cache.match(req, { ignoreSearch: true });
      if (hit) return hit;

      const res = await fetch(req);
      if (res.ok && res.status === 200) cache.put(req, res.clone());
      return res;
    })()
  );
});
