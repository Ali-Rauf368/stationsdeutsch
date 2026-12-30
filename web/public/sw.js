// Keeps the app shell and pictures available offline. API requests are never handled here:
// the page stores what it needs itself (see src/offline.ts).
const CACHE = "stationsdeutsch-v1";

self.addEventListener("install", (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    const page = await fetch("/", { cache: "no-cache" });
    const html = await page.clone().text();
    await cache.put("/", page);
    const assets = [...html.matchAll(/(?:src|href)="(\/[^"]+)"/g)].map((m) => m[1]);
    await cache.addAll(assets);
    for (const css of assets.filter((a) => a.endsWith(".css"))) {
      const text = await (await cache.match(css)).text();
      await cache.addAll([...new Set([...text.matchAll(/url\(["']?(\/assets\/[^"')]+\.woff2)/g)].map((m) => m[1]))]);
    }
    await self.skipWaiting();
  })());
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    for (const name of await caches.keys()) if (name !== CACHE) await caches.delete(name);
    await self.clients.claim();
  })());
});

async function fromCacheFirst(request) {
  const cache = await caches.open(CACHE);
  const hit = await cache.match(request);
  if (hit) return hit;
  const response = await fetch(request);
  if (response.ok) await cache.put(request, response.clone());
  return response;
}

async function page(request) {
  const cache = await caches.open(CACHE);
  try {
    const response = await fetch(request);
    // Every page address serves the same document.
    if (response.ok) await cache.put("/", response.clone());
    return response;
  } catch (error) {
    const saved = await cache.match("/");
    if (saved) return saved;
    throw error;
  }
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== location.origin || url.pathname.startsWith("/api/")) return;
  if (request.mode === "navigate") event.respondWith(page(request));
  else if (/^\/(assets|images)\//.test(url.pathname) || url.pathname === "/icon.svg") event.respondWith(fromCacheFirst(request));
});
