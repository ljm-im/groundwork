const CACHE_PREFIX = "groundwork-network-first-";
const CACHE_NAME = CACHE_PREFIX + "v1";
const scope = new URL(self.registration.scope);
const script = new URL("serviceworker.js", scope);
const index = new URL("index.html", scope);

self.addEventListener("install", event => event.waitUntil(self.skipWaiting()));

self.addEventListener("activate", event => {
    event.waitUntil((async () => {
        const names = await caches.keys();
        await Promise.all(names.filter(name => name.startsWith(CACHE_PREFIX) && name !== CACHE_NAME)
            .map(name => caches.delete(name)));
        await self.clients.claim();
    })());
});

const cached = request => caches.match(request, { cacheName: CACHE_NAME }).catch(() => undefined);

async function save(request, response) {
    if (response.status !== 200 || /no-store|private/i.test(response.headers.get("Cache-Control") ?? "")) return;
    const copy = response.clone();
    const cache = await caches.open(CACHE_NAME);
    await cache.put(request, copy);
}

async function networkFirst(request, network) {
    let fresh;
    try {
        fresh = await network;
    }
    catch {
        const saved = await cached(request);
        if (saved) return saved;
        if (request.mode === "navigate") {
            const page = await cached(scope.href) ?? await cached(index.href);
            if (page) return page;
        }
        return Response.error();
    }
    return fresh.status >= 500 ? await cached(request) ?? fresh : fresh;
}

function isolated(response) {
    if (!response.status) return response;
    const headers = new Headers(response.headers);
    headers.set("Cross-Origin-Opener-Policy", "same-origin");
    headers.set("Cross-Origin-Embedder-Policy", "require-corp");
    return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

self.addEventListener("fetch", event => {
    const request = event.request, url = new URL(request.url);
    if (request.method !== "GET" || url.origin !== scope.origin || !url.pathname.startsWith(scope.pathname) ||
        url.pathname === script.pathname || request.headers.has("range")) return;

    const network = fetch(request, { cache: "no-cache" });
    // Clone fresh responses for the cache before handing their body to the browser.
    event.waitUntil(network.then(response => save(request, response)).catch(() => {}));
    event.respondWith(networkFirst(request, network).then(isolated));
});