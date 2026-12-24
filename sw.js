// Service Worker لتشغيل التطبيق دون إنترنت بعد أول فتح.
// نستخدم الشبكة أولاً حتى تصل تحديثات التطبيق فوراً، وعند انقطاع الإنترنت نعرض النسخة المحفوظة.
const CACHE = 'rased-v4';

const ASSETS = [
  './',
  './index.html',
  './css/styles.css',
  './css/additions.css',
  './manifest.webmanifest',
  './icons/icon-180.png',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './js/app.js',
  './js/capacitor.js',
  './js/store.js',
  './js/network.js',
  './js/wifi.js',
  './js/room.js',
  './js/ai.js',
  './js/modem.js',
  './js/modem-plan.js',
  './js/diagnose.js',
  './js/devices.js',
  './js/tools.js',
  './js/assistant.js',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) => cache.addAll(ASSETS.map((u) => new Request(u, { cache: 'reload' }))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE && k !== 'rased-oui-v1').map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  // لا نتدخل في طلبات المزوّدين الخارجية ولا في واجهات الخادم المحلي
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/')) return;

  event.respondWith(
    fetch(req)
      .then((res) => {
        if (res && res.ok) {
          const copy = res.clone();
          caches.open(CACHE).then((cache) => cache.put(req, copy));
        }
        return res;
      })
      .catch(() =>
        caches.match(req).then((cached) => {
          if (cached) return cached;
          if (req.mode === 'navigate') return caches.match('./index.html');
          return undefined;
        })
      )
  );
});
