// Keeps the till's screens available without a connection. Data is never cached here.
// The build fills in the version and the list of files, so a new release always replaces the old one.
const CACHE = 'stokzo-__VERSION__', SHELL = __FILES__;
self.addEventListener('install', e => e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(k => Promise.all(k.filter(x => x !== CACHE).map(x => caches.delete(x)))).then(() => self.clients.claim())));
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin || u.pathname.startsWith('/api/')) return;
  e.respondWith(fetch(e.request).then(r => { if (r.ok) { const copy = r.clone(); caches.open(CACHE).then(c => c.put(e.request, copy)); } return r; }).catch(() => caches.match(e.request, { ignoreSearch: true })));
});
// An alert from the server. The words were encrypted for this device alone.
self.addEventListener('push', e => { let m = {}; try { m = e.data.json(); } catch { /* an empty alert still says something */ } e.waitUntil(self.registration.showNotification(m.title ?? 'Stokzo', { body: m.body ?? '', icon: '/icon-192.png', badge: '/icon-192.png', data: { view: m.view ?? '' }, tag: `${m.title}${m.body}`.slice(0, 60) })); });
self.addEventListener('notificationclick', e => { e.notification.close(); const view = String(e.notification.data?.view ?? ''), to = `/#${view.startsWith('desk') ? view : view ? `/${view}` : ''}`; e.waitUntil(self.clients.matchAll({ type: 'window' }).then(async all => { for (const c of all) if ('focus' in c && !c.url.includes('#display')) { await c.focus(); return c.navigate?.(to); } return self.clients.openWindow(to); })); });
