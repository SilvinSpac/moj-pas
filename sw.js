// Najprv sieť (vždy čerstvá verzia), bez internetu uložená kópia.
const C = 'moj-pas-2', F = ['./index.html', './app.js', './manifest.webmanifest', './icon.svg'];
self.addEventListener('install', e => { self.skipWaiting(); e.waitUntil(caches.open(C).then(c => c.addAll(F.map(f => new Request(f, { cache: 'reload' }))))); });
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(k => Promise.all(k.filter(n => n.startsWith('moj-pas-') && n !== C).map(n => caches.delete(n)))).then(() => self.clients.claim())));
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || !e.request.url.startsWith(self.registration.scope)) return;
  e.respondWith(fetch(e.request.url, { cache: 'no-cache' }).then(r => { if (r.ok) { const k = r.clone(); e.waitUntil(caches.open(C).then(c => c.put(e.request.url, k))); } return r; })
    .catch(async () => await caches.match(e.request.url, { ignoreSearch: true }) || caches.match('./index.html')));
});