// Bump RELEASE and all module/style ?v= imports together for every release.
const RELEASE = '1.0.0';
const CACHE = `saldo-shell-${RELEASE}`;
const BASE = new URL('./', self.location).href;
const SHELL = [
  './', './index.html', './styles.css?v=1.0.0', './app.js?v=1.0.0',
  './model.js?v=1.0.0', './storage.js?v=1.0.0', './backup.js?v=1.0.0',
  './manifest.webmanifest', './icons/icon-192.png', './icons/icon-512.png', './icons/apple-touch-icon.png'
].map(path => new URL(path, BASE).href);
self.addEventListener('install', event => {
  event.waitUntil((async () => {
    // Installation is all-or-nothing. The active cache is never overwritten.
    const cache = await caches.open(CACHE);
    await cache.addAll(SHELL.map(url => new Request(url, { cache: 'reload' })));
  })());
});
self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    // Keep old release caches for still-open clients. No IndexedDB operations here.
    await self.clients.claim();
  })());
});
self.addEventListener('message', event => {
  if (event.data?.type === 'ACTIVATE_UPDATE') self.skipWaiting();
});
self.addEventListener('fetch', event => {
  if (event.request.method !== 'GET') return;
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin || !url.href.startsWith(BASE)) return;
  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    if (event.request.mode === 'navigate') return (await cache.match(new URL('./index.html', BASE).href)) || fetch(event.request);
    const cached = await cache.match(event.request);
    if (cached) return cached;
    // Previous modules remain available during an explicit release transition.
    const previous = await caches.match(event.request);
    return previous || fetch(event.request);
  })());
});
