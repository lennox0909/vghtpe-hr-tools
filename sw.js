const CACHE_NAME = 'vghtpe-hr-tools-v1';

const CDN_ALLOWLIST = new Set([
    'cdn.jsdelivr.net',
    'cdnjs.cloudflare.com',
    'esm.sh',
    'esm.run',
    'unpkg.com',
    'fonts.googleapis.com',
    'fonts.gstatic.com'
]);

self.addEventListener('install', () => {
    self.skipWaiting();
});

self.addEventListener('activate', (event) => {
    event.waitUntil(
        caches.keys().then((keys) =>
            Promise.all(
                keys
                    .filter((key) => key !== CACHE_NAME)
                    .map((key) => caches.delete(key))
            )
        ).then(() => self.clients.claim())
    );
});

const putInCache = async (request, response) => {
    if (!response || !response.ok) return;
    const cache = await caches.open(CACHE_NAME);
    await cache.put(request, response.clone());
};

const networkFirst = async (request) => {
    try {
        const response = await fetch(request);
        await putInCache(request, response);
        return response;
    } catch (err) {
        const cached = await caches.match(request, { ignoreSearch: true });
        if (cached) return cached;
        throw err;
    }
};

const staleWhileRevalidate = async (request) => {
    const cache = await caches.open(CACHE_NAME);
    const cached = await cache.match(request);

    const networkPromise = fetch(request)
        .then(async (response) => {
            await putInCache(request, response);
            return response;
        })
        .catch(() => null);

    if (cached) {
        return cached;
    }
    const networkResponse = await networkPromise;
    if (networkResponse) return networkResponse;
    return Response.error();
};

self.addEventListener('fetch', (event) => {
    const { request } = event;
    if (request.method !== 'GET') return;

    const url = new URL(request.url);
    const isSameOrigin = url.origin === self.location.origin;
    const isAllowedCdn = CDN_ALLOWLIST.has(url.hostname);

    if (!isSameOrigin && !isAllowedCdn) return;

    // 導覽與 HTML 頁面採用 Network-First，確保連線時取得最新版本，離線時可降級讀取快取
    if (request.mode === 'navigate' || request.headers.get('accept')?.includes('text/html')) {
        event.respondWith(networkFirst(request));
        return;
    }

    // 同源靜態資源與允許的 CDN 套件採用 Stale-While-Revalidate
    event.respondWith(staleWhileRevalidate(request));
});
