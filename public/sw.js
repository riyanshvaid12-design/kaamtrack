// KaamTrack service worker: lets the installed app open even when the laptop/server or the
// network is down. Entries made meanwhile wait in the phone's outbox and sync later (sync.js).
// Network first, always: a fresh build is used as soon as the server is reachable, and the
// cached copy is only a fallback. API calls are never cached.
const CACHE = 'kaamtrack-shell-v1';
const SHELL = ['/', '/manifest.webmanifest', '/icon-192.png', '/icon-512.png'];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((c) => c.addAll(SHELL))
      .catch(() => {})
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('kaamtrack-') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin || url.pathname.startsWith('/api/')) return;

  const isPage = req.mode === 'navigate';
  event.respondWith(
    fetch(req)
      .then((res) => {
        if (res.ok && res.type === 'basic') {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(isPage ? '/' : req, copy)).catch(() => {});
        }
        return res;
      })
      .catch(() =>
        caches.match(isPage ? '/' : req).then((hit) => hit || (isPage ? caches.match('/') : undefined)).then((hit) => hit || Response.error()),
      ),
  );
});

// The evening summary notification (src/components/owner/EveningSummary.jsx): a tap opens the app
// on the owner dashboard with the summary banner, reusing an open window when there is one.
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = new URL(event.notification.data?.url || '/owner?evening=1', self.location.origin).href;
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
      const win = list.find((c) => c.url.startsWith(self.location.origin));
      if (win) return win.focus().then((w) => (w && 'navigate' in w ? w.navigate(url) : w)).catch(() => self.clients.openWindow(url));
      return self.clients.openWindow(url);
    }),
  );
});
