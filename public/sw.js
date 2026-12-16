/*
 * Offline play. The whole game is one HTML page, one script and one
 * stylesheet (no models, textures or audio), so caching them is enough.
 *
 * - The page: network first, so a new deploy shows up on the next visit;
 *   the cached copy when offline.
 * - /assets/*: content-hashed and immutable, so cache first. Each time a new
 *   page is cached, assets it no longer references are deleted.
 * - Manifest and icons: network first too, so a new icon replaces the old
 *   one; the cached copy when offline.
 * - /api/*: never cached. Offline, the game keeps scores on the device.
 */
const CACHE = 'kart-racer-v2';
const SHELL = [
  '/', '/manifest.webmanifest', '/favicon.png', '/favicon.ico', '/apple-touch-icon.png',
  '/icon-192.png', '/icon-512.png', '/icon-maskable-512.png',
];

const assetsIn = (html) => [...html.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)].map((m) => m[1]);

async function cachePage(cache, response) {
  const html = await response.clone().text();
  const assets = assetsIn(html);
  await cache.addAll(assets.filter(Boolean));
  await cache.put('/', response);
  // drop assets from older deploys
  for (const req of await cache.keys()) {
    const path = new URL(req.url).pathname;
    if (path.startsWith('/assets/') && !assets.includes(path)) await cache.delete(req);
  }
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE);
      await cache.addAll(SHELL.slice(1));
      await cachePage(cache, await fetch('/', { cache: 'no-cache' }));
      await self.skipWaiting();
    })(),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      for (const key of await caches.keys()) if (key !== CACHE) await caches.delete(key);
      await self.clients.claim();
    })(),
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== location.origin || url.pathname.startsWith('/api/')) return;

  if (req.mode === 'navigate') {
    event.respondWith(
      (async () => {
        const cache = await caches.open(CACHE);
        try {
          const fresh = await fetch(req);
          if (fresh.ok && url.pathname === '/') event.waitUntil(cachePage(cache, fresh.clone()));
          return fresh;
        } catch {
          return (await cache.match('/')) ?? Response.error();
        }
      })(),
    );
    return;
  }

  if (SHELL.includes(url.pathname)) {
    event.respondWith(
      (async () => {
        const cache = await caches.open(CACHE);
        try {
          const fresh = await fetch(req);
          if (fresh.ok) event.waitUntil(cache.put(url.pathname, fresh.clone()));
          return fresh;
        } catch {
          return (await cache.match(url.pathname, { ignoreVary: true })) ?? Response.error();
        }
      })(),
    );
    return;
  }

  if (url.pathname.startsWith('/assets/')) {
    event.respondWith(
      (async () => {
        const cache = await caches.open(CACHE);
        // ignoreVary: module scripts send Origin, and servers may answer "Vary: Origin"
        const hit = await cache.match(req, { ignoreSearch: true, ignoreVary: true });
        if (hit) return hit;
        const res = await fetch(req);
        if (res.ok && url.pathname.startsWith('/assets/')) event.waitUntil(cache.put(req, res.clone()));
        return res;
      })(),
    );
  }
});

/*
 * Phone push (src/shared/pushApi.ts): "Ada beat your daily time". A tap
 * opens that day's board in an open game window, or a new one.
 */
self.addEventListener('push', (event) => {
  let msg;
  try {
    msg = event.data ? event.data.json() : {};
  } catch {
    msg = { body: event.data ? event.data.text() : '' };
  }
  event.waitUntil(
    self.registration.showNotification(msg.title || 'Kart Racer 3', {
      body: msg.body || 'Someone beat your daily time.',
      icon: '/icon-192.png',
      badge: '/icon-192.png',
      tag: msg.tag || 'daily',
      renotify: true,
      data: { url: msg.url || '/' },
    }),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = new URL(event.notification.data?.url || '/', self.location.origin).href;
  event.waitUntil(
    (async () => {
      const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      const win = wins.find((w) => new URL(w.url).origin === self.location.origin);
      if (win) {
        await win.focus();
        return win.navigate(url);
      }
      return self.clients.openWindow(url);
    })(),
  );
});
