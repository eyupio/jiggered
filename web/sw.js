// Jiggered's service worker. It exists so the app can open without a connection: it keeps a copy of the app's
// own files (never anything from /api/, so no one's data) and serves them when the network is down.
// Network first, so as soon as you are online you get the latest version.

const CACHE = "jiggered-app-v1";
// Everything the signed-in app needs to start. server_test.go checks this against the files that ship.
const SHELL = [
  "/",
  "/early-nav.js",
  "/app.js",
  "/sync.js",
  "/device.js",
  "/view-state.js",
  "/editor.js",
  "/model.js",
  "/picker.js",
  "/defaults-notice.js",
  "/util.js",
  "/dashboard.js",
  "/dashboard-model.js",
  "/findings.js",
  "/today.js",
  "/planner.js",
  "/planner-model.js",
  "/calendar-model.js",
  "/calendar.js",
  "/energy-flow.js",
  "/episodes.js",
  "/history.js",
  "/history-model.js",
  "/history-charts.js",
  "/history-matrix.js",
  "/profile.js",
  "/avatar.js",
  "/region.js",
  "/energy-theme.js",
  "/account.js",
  "/admin.js",
  "/services.js",
  "/security.js",
  "/help.js",
  "/tooltips.js",
  "/tools.js",
  "/fretboard.js",
  "/fretboard-model.js",
  "/tokens.css",
  "/tools.css",
  "/style.css",
  "/dashboard.css",
  "/history.css",
  "/admin.css",
  "/energy.css",
  "/planner.css",
  "/manifest.webmanifest",
  "/icon.svg",
  "/icon-192.png",
  "/favicon-32.png",
  "/apple-touch-icon.png",
  "/fonts/atkinson-400-latin.woff2",
  "/fonts/atkinson-400-latin-ext.woff2",
  "/fonts/atkinson-700-latin.woff2",
  "/fonts/atkinson-700-latin-ext.woff2",
  "/fonts/bricolage-latin.woff2",
];

// Keep only a real answer for exactly this URL: not an error, and not a sign-in page that a redirect led to.
const cacheable = (res) =>
  res.ok &&
  !res.redirected &&
  res.type === "basic" &&
  (new URL(res.url).pathname !== "/" || res.headers.get("X-Jiggered-App") === "1");

self.addEventListener("install", (e) => {
  e.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE);
      await Promise.all(
        SHELL.map(async (url) => {
          try {
            const res = await fetch(url, { cache: "reload" });
            if (cacheable(res)) await cache.put(url, res);
          } catch {
            /* picked up on a later visit */
          }
        }),
      );
      await self.skipWaiting();
    })(),
  );
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    (async () => {
      for (const k of await caches.keys()) if (k !== CACHE) await caches.delete(k);
      await self.clients.claim();
    })(),
  );
});

self.addEventListener("fetch", (e) => {
  const req = e.request,
    url = new URL(req.url);
  if (req.method !== "GET" || url.origin !== location.origin) return;
  if (
    url.pathname.startsWith("/api/") ||
    ["/features/", "/guides/", "/docs/", "/alternatives/", "/for/"].some((prefix) =>
      url.pathname.startsWith(prefix),
    ) ||
    [
      "/healthz",
      "/login",
      "/register",
      "/welcome",
      "/demo",
      "/pricing",
      "/privacy",
      "/terms",
      "/robots.txt",
      "/sitemap.xml",
      "/llms.txt",
      "/logout",
    ].includes(url.pathname)
  )
    return; // data, public pages and sign-in always go to the server; a signed-in render of a public page must never be served back to a signed-out visitor
  e.respondWith(networkFirst(req, url.pathname));
});

async function networkFirst(req, key) {
  const cache = await caches.open(CACHE);
  // Network first, but a connection that hangs or a proxy answering 5xx (the app is down) is as good as none.
  const fallback = async (err) => {
    const hit = await cache.match(key);
    if (hit) return hit;
    throw err;
  };
  try {
    const res = await fetch(req, { signal: AbortSignal.timeout(5000) });
    if (res.status >= 500) return await fallback(new Error("HTTP " + res.status)).catch(() => res);
    if (cacheable(res)) cache.put(key, res.clone());
    return res;
  } catch (err) {
    return fallback(err);
  }
}
