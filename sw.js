const CACHE_NAME = 'pulse-pwa-v0.9.72-slim';
// 仅预缓存轻量元数据，避免首次冷启动时抢占 iPad 音频与曲绘带宽
const CORE_PRECACHE = [
  './manifest.json',
  './icon-192.png'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => cache.addAll(CORE_PRECACHE).catch(() => {}))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

function fetchWithTimeout(req, timeoutMs) {
  return new Promise((resolve, reject) => {
    const controller = typeof AbortController === 'function' ? new AbortController() : null;
    const timer = setTimeout(() => {
      if (controller) { try { controller.abort(); } catch (_) {} }
      reject(new Error('SW fetch timeout'));
    }, timeoutMs);
    const opts = controller ? { signal: controller.signal } : undefined;
    fetch(req, opts).then(
      (res) => { clearTimeout(timer); resolve(res); },
      (err) => { clearTimeout(timer); reject(err); }
    );
  });
}

function isCacheable200(res, forbidHtml = false) {
  if (!res || !res.ok || res.status !== 200 || res.type !== 'basic') return false;
  if (forbidHtml) {
    const ct = (res.headers.get('content-type') || '').toLowerCase();
    if (ct.includes('text/html')) return false;
  }
  return true;
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  // 关键修复：彻底放行 Range 分片请求与 <audio>/<video> 流式媒体，以及带 _r 重试参数的强制拉取
  // 避免 iPadOS / iOS WebKit AVFoundation 与 Service Worker 发生媒体管线死锁
  if (
    req.headers.has('range') ||
    req.destination === 'audio' ||
    req.destination === 'video' ||
    url.searchParams.has('_r')
  ) {
    return;
  }

  const isStaticAsset = /\/(assets|libs)\/|\/icon-\d+\.png$/i.test(url.pathname) && !url.pathname.endsWith('.json');

  if (isStaticAsset) {
    // 静态素材（音频 fetch、webp 曲绘、皮肤图集、pcm、lame.min.js）：Cache-First + 12s 网络超时
    event.respondWith(
      caches.match(req).then((cached) => {
        if (cached) return cached;
        return fetchWithTimeout(req, 12000).then((res) => {
          if (isCacheable200(res, true)) {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(req, copy)).catch(() => {});
          }
          return res;
        });
      })
    );
    return;
  }

  // index.html / manifest.json / 谱面 JSON：Network-First + 3.5s 超时回退缓存，不阻塞首屏
  event.respondWith(
    fetchWithTimeout(req, 3500)
      .then((res) => {
        if (isCacheable200(res, false)) {
          const copy = res.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(req, copy)).catch(() => {});
        }
        return res;
      })
      .catch(() => caches.match(req).then((cached) => {
        if (cached) return cached;
        if (req.mode === 'navigate') return caches.match('./index.html');
        return fetch(req);
      }))
  );
});
