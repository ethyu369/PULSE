// PULSE PWA Service Worker v0.9.146
// 双缓存隔离架构：
// 1. SHELL_CACHE（随版本升级刷新）：仅存 index.html / manifest.json，采用有缓存即秒开 + 后台静默更新 (Stale-While-Revalidate)
// 2. MEDIA_CACHE（跨版本永久保留）：永久缓存 assets/*、libs/*、图标，升级版本绝不清空重下
const SHELL_CACHE = 'pulse-shell-v0.9.146';
const MEDIA_CACHE = 'pulse-media-v1';
const KEEP_CACHES = [SHELL_CACHE, MEDIA_CACHE];

const SHELL_PRECACHE = [
  './manifest.json'
];
const MEDIA_PRECACHE = [
  './icon-192.png',
  './assets/azure_pulse.webp',
  './assets/sfx.pcm'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    Promise.all([
      caches.open(SHELL_CACHE).then((c) => c.addAll(SHELL_PRECACHE).catch(() => {})),
      caches.open(MEDIA_CACHE).then((c) =>
        Promise.all(MEDIA_PRECACHE.map((u) =>
          c.match(u).then((hit) => hit ? null : c.add(u).catch(() => {}))
        ))
      )
    ]).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        keys.filter((k) => !KEEP_CACHES.includes(k)).map((k) => caches.delete(k))
      ))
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

  // 彻底放行 Range 分片请求与 <audio>/<video> 流式媒体，以及带 _r 强制重试参数的请求
  // 避免 iPadOS / iOS WebKit AVFoundation 与 Service Worker 发生媒体管线死锁
  if (
    req.headers.has('range') ||
    req.destination === 'audio' ||
    req.destination === 'video' ||
    url.searchParams.has('_r')
  ) {
    return;
  }

  // 永久素材缓存（assets/*、libs/*、图标、谱面 JSON）：跨版本永久 Cache-First，零重复下载
  const isMediaAsset = /\/(assets|libs)\/|\/icon-\d+\.png$/i.test(url.pathname);
  if (isMediaAsset) {
    event.respondWith(
      caches.open(MEDIA_CACHE).then((cache) =>
        cache.match(req).then((cached) => {
          if (cached) return cached;
          return fetchWithTimeout(req, 20000).then((res) => {
            const forbidHtml = !url.pathname.endsWith('.json');
            if (isCacheable200(res, forbidHtml)) {
              cache.put(req, res.clone()).catch(() => {});
            }
            return res;
          });
        })
      )
    );
    return;
  }

  // 页面壳（index.html / 导航 / manifest.json）：Stale-While-Revalidate 秒开策略
  // 本地有缓存 -> 立刻 0ms 秒开，同时后台静默拉取新版写入缓存（下次启动自动切换新版）
  // 本地无缓存 -> 正常网络拉取并缓存
  const isNav = req.mode === 'navigate' || url.pathname.endsWith('/') || url.pathname.endsWith('/index.html');
  const cacheKey = isNav ? './index.html' : req;

  event.respondWith(
    caches.open(SHELL_CACHE).then((cache) =>
      cache.match(cacheKey).then((cached) => {
        const netUpdate = fetchWithTimeout(req, 12000)
          .then((res) => {
            if (isCacheable200(res, false)) {
              cache.put(cacheKey, res.clone()).catch(() => {});
            }
            return res;
          })
          .catch(() => null);

        if (cached) {
          event.waitUntil(netUpdate);
          return cached;
        }
        return netUpdate.then((res) => res || fetch(req));
      })
    )
  );
});
