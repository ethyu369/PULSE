/* PULSE PWA Service Worker (v0.7.1c)
 * - 极速秒开：HTML 采用 Cache-First + 后台静默更新 (Stale-While-Revalidate)，
 *   从桌面图标启动直接读本地缓存 (~20ms)，彻底告别国内访问 GitHub Pages 卡死
 * - 自动更新：后台静默拉取新版 index.html，下次重启即生效
 */
const CACHE_NAME = 'pulse-pwa-v0.7.1c';
const SHELL_ASSETS = [
  './',
  './index.html',
  './manifest.json',
  './icon.svg',
  './icon-180.png',
  './icon-192.png',
  './icon-512.png'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => cache.addAll(SHELL_ASSETS))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        keys
          .filter((key) => key.startsWith('pulse-pwa-') && key !== CACHE_NAME)
          .map((key) => caches.delete(key))
      ))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  const isHtmlNav = req.mode === 'navigate' || url.pathname.endsWith('/') || url.pathname.endsWith('.html');

  if (isHtmlNav) {
    // 优先秒出本地缓存，同时后台静默拉取最新 index.html 写入缓存
    event.respondWith((async () => {
      const cache = await caches.open(CACHE_NAME);
      const cached = (await cache.match('./index.html')) || (await cache.match(req)) || (await cache.match('./'));
      const bgUpdate = fetch(new Request('./index.html', { cache: 'no-cache' }))
        .then((res) => {
          if (res && res.ok) {
            cache.put('./index.html', res.clone()).catch(() => {});
          }
          return res;
        })
        .catch(() => null);

      if (cached) {
        event.waitUntil(bgUpdate);
        return cached;
      }
      const net = await bgUpdate;
      return net || fetch(req);
    })());
    return;
  }

  // 图标与清单：Cache-First + 后台刷新
  event.respondWith((async () => {
    const cache = await caches.open(CACHE_NAME);
    const cached = await cache.match(req);
    const bgUpdate = fetch(req)
      .then((res) => {
        if (res && res.ok) cache.put(req, res.clone()).catch(() => {});
        return res;
      })
      .catch(() => null);
    if (cached) {
      event.waitUntil(bgUpdate);
      return cached;
    }
    return (await bgUpdate) || fetch(req);
  })());
});
