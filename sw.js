// Offline cache. Bump VERSION whenever you change any app file, so phones pick up the update.
const VERSION = 'scanner-v3';
const SHELL = ['./', 'index.html', 'app.js', 'core.js', 'manifest.json',
  'icon-192.png', 'icon-512.png', 'maskable-512.png', 'apple-touch-icon.png'];
const ENGINE = /opencv\.js$/;

self.addEventListener('install', e => {
  e.waitUntil(caches.open(VERSION).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => k !== VERSION).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  const same = url.origin === location.origin;
  if (ENGINE.test(url.pathname)) { // 10 MB engine: cache first, it never changes (pinned version)
    e.respondWith(caches.match(req).then(hit => hit || fetch(req).then(res => {
      if (res.ok) { const copy = res.clone(); caches.open(VERSION).then(c => c.put(req, copy)); }
      return res;
    })));
    return;
  }
  if (!same) return;
  // app files: network first so updates arrive at once; the cache is the offline fallback
  e.respondWith(caches.open(VERSION).then(c => fetch(req, { cache: 'no-cache' })
    .then(res => { if (res.ok) c.put(req, res.clone()); return res; })
    .catch(() => c.match(req, { ignoreSearch: true }).then(hit => hit || (req.mode === 'navigate' ? c.match('./') : Response.error())))));
});
