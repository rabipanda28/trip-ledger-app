// Keeps the app working with no signal. Network first, so updates arrive when online.
const CACHE = 'trip-ledger-7';
const FILES = ['./', 'index.html', 'styles.css', 'manifest.webmanifest', 'js/app.js', 'js/parser.js', 'js/money.js', 'js/github.js', 'js/trip.js', 'js/flair.js',
  'icons/icon-180.png', 'icons/icon-512.png'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: 'reload' })))).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => k.startsWith('trip-ledger-') && k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith(
    Promise.race([
      // Revalidate, so a new release is not hidden by the browser's own cache.
      fetch(e.request.url, { cache: 'no-cache' }),
      // Weak highway signal can hang a request, so fall back to the cache after 3 seconds.
      new Promise((_, reject) => setTimeout(reject, 3000)),
    ]).then((res) => {
      if (res.ok) {
        const copy = res.clone();
        caches.open(CACHE).then((c) => c.put(e.request, copy));
      }
      return res;
    }).catch(() => caches.match(e.request, { ignoreSearch: true }).then((hit) => hit || fetch(e.request))),
  );
});
