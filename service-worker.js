const CACHE_NAME = 'high-stars-static-v2';
const CORE_ASSETS = [
  '/',
  '/index.html',
  '/booking.html',
  '/services.html',
  '/privacy.html',
  '/offline.html',
  '/styles.css',
  '/manifest.webmanifest',
  '/high-stars-logo.svg',
  '/js/pwa.js',
  '/js/supabase.js',
  '/js/services.js',
  '/js/services-page.js',
  '/js/booking.js'
];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE_NAME).then((cache) => cache.addAll(CORE_ASSETS)));
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => Promise.all(
      keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key))
    ))
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin || url.pathname.startsWith('/api/')) return;

  if (request.mode === 'navigate') {
    const isPrivatePage = ['/admin.html', '/account.html'].includes(url.pathname);
    event.respondWith(
      fetch(request).then((response) => {
        if (response.ok && !isPrivatePage && !url.search) {
          const copy = response.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
        }
        return response;
      }).catch(async () => (
        (!isPrivatePage && !url.search && await caches.match(request))
        || await caches.match('/offline.html')
      ))
    );
    return;
  }

  // Prefer fresh application code and styles. Use the cache only when offline.
  event.respondWith(
    fetch(request).then((response) => {
      if (response.ok) {
        const copy = response.clone();
        caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
      }
      return response;
    }).catch(async () => await caches.match(request))
  );
});
