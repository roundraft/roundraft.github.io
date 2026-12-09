/* Service Worker（docs/spec.md 9）。vite.config.ts の serviceWorker プラグインが、控える一覧と版を埋めて dist/sw.js にする。
 * - アプリ本体（HTML・JS・CSS・manifest）は入れたときに控え、以後は控えから返す（オフラインでも開ける）
 * - pdf.js の補助ファイル（CMap・フォント・wasm）は、初めて使ったときに控える
 * - GitHub API の応答は控えない（データは IndexedDB に持つ）
 * - 新しい版は待機させ、画面の「再読み込み」で切り替える */
const VERSION = '__VERSION__';
const PRECACHE = __PRECACHE__;
const SHELL = `shell-${VERSION}`;
const RUNTIME = 'pdfjs-assets-v1';

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(SHELL).then((cache) => cache.addAll(PRECACHE.map((u) => new Request(u, { cache: 'reload' })))),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      for (const key of await caches.keys()) {
        if (key.startsWith('shell-') && key !== SHELL) await caches.delete(key);
      }
      await self.clients.claim();
    })(),
  );
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') self.skipWaiting();
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  const scope = new URL(self.registration.scope);
  if (req.mode === 'navigate') {
    // ?repo= などが付いていても、アプリの HTML は1つ
    event.respondWith(
      caches.match(new URL('index.html', scope).href).then((hit) => hit || fetch(req)),
    );
    return;
  }
  if (url.pathname.startsWith(`${scope.pathname}pdfjs/`)) {
    event.respondWith(
      caches.open(RUNTIME).then(async (cache) => {
        const hit = await cache.match(req);
        if (hit) return hit;
        const res = await fetch(req);
        if (res.ok) await cache.put(req, res.clone());
        return res;
      }),
    );
    return;
  }
  event.respondWith(caches.match(req).then((hit) => hit || fetch(req)));
});
