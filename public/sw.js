const CACHE_NAME = 'pixel-fights-v1.0.0';
const CORE_URLS = [
  './',
  './index.html',
  './manifest.webmanifest',
  './assets/sprites/sprites.json',
  './assets/sprites/atlas.png',
  './assets/sprites/kage.png',
  './assets/sprites/zephyr.png',
  './assets/sprites/ignis.png',
  './assets/sprites/aegis.png',
  './assets/sprites/fenrir.png',
  './assets/portraits/atlas.png',
  './assets/portraits/kage.png',
  './assets/portraits/zephyr.png',
  './assets/portraits/ignis.png',
  './assets/portraits/aegis.png',
  './assets/portraits/fenrir.png',
  './assets/arenas/neon_city.png',
  './assets/arenas/desert_fortress.png',
  './assets/arenas/ancient_forest.png',
  './assets/arenas/frozen_summit.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(CORE_URLS)).catch(() => {}),
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))),
    ),
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;
  event.respondWith(
    caches.match(event.request).then((cached) => {
      if (cached) return cached;
      return fetch(event.request).then((resp) => {
        if (resp && resp.status === 200 && resp.type === 'basic') {
          const clone = resp.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(event.request, clone)).catch(() => {});
        }
        return resp;
      });
    }),
  );
});
