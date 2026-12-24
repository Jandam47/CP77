// CP77 service worker: push notifikace + offline režim.
// Offline: soubory webu a nástrojů (Randocall, CyberDice, časomíra) se uloží při instalaci,
// web/JS/CSS se berou přednostně ze sítě (rychlé aktualizace), obrázky a fonty z mezipaměti.
// Data ze Supabase se neukládají – bez internetu fungují nástroje, statistiky ne.
const V = "cp77-v5";
const PRE = [
  "./",
  "index.html",
  "css/app.css",
  "js/config.js",
  "js/fair.js",
  "js/sfx.js",
  "js/cyberdice.js",
  "js/app.js",
  "js/vendor/qrcode.min.js",
  "js/vendor/supabase.min.js",
  "js/legends.js",
  "js/draft.js",
  "js/vendor/dice3d.min.js",
  "manifest.webmanifest",
  "assets/cd-art.webp",
  "assets/cd-bar-mid.webp",
  "assets/cd-bar-strip.webp",
  "assets/cd-frame-bot.webp",
  "assets/cd-frame-top.webp",
  "assets/cp77-app-icon-192.png",
  "assets/cp77-banner.webp",
  "assets/cp77-banner-pc.webp",
  "assets/cp77-frame.webp",
  "assets/cp77-logo.png",
  "assets/cp77-wordmark.svg",
  "assets/eddie-back.jpg",
  "assets/legend-back.jpg",
  "assets/randocall-bg.jpg",
  "assets/randocall-wide.jpg",
  "assets/dice/d10-1.png",
  "assets/dice/d10-10.png",
  "assets/dice/d10-2.png",
  "assets/dice/d10-3.png",
  "assets/dice/d10-4.png",
  "assets/dice/d10-5.png",
  "assets/dice/d10-6.png",
  "assets/dice/d10-7.png",
  "assets/dice/d10-8.png",
  "assets/dice/d10-9.png",
  "assets/dice/d10.png",
  "assets/dice/d12-1.png",
  "assets/dice/d12-10.png",
  "assets/dice/d12-11.png",
  "assets/dice/d12-12.png",
  "assets/dice/d12-2.png",
  "assets/dice/d12-3.png",
  "assets/dice/d12-4.png",
  "assets/dice/d12-5.png",
  "assets/dice/d12-6.png",
  "assets/dice/d12-7.png",
  "assets/dice/d12-8.png",
  "assets/dice/d12-9.png",
  "assets/dice/d12.png",
  "assets/dice/d20-1.png",
  "assets/dice/d20-10.png",
  "assets/dice/d20-11.png",
  "assets/dice/d20-12.png",
  "assets/dice/d20-13.png",
  "assets/dice/d20-14.png",
  "assets/dice/d20-15.png",
  "assets/dice/d20-16.png",
  "assets/dice/d20-17.png",
  "assets/dice/d20-18.png",
  "assets/dice/d20-19.png",
  "assets/dice/d20-2.png",
  "assets/dice/d20-20.png",
  "assets/dice/d20-3.png",
  "assets/dice/d20-4.png",
  "assets/dice/d20-5.png",
  "assets/dice/d20-6.png",
  "assets/dice/d20-7.png",
  "assets/dice/d20-8.png",
  "assets/dice/d20-9.png",
  "assets/dice/d20.png",
  "assets/dice/d4-1.png",
  "assets/dice/d4-2.png",
  "assets/dice/d4-3.png",
  "assets/dice/d4-4.png",
  "assets/dice/d4.png",
  "assets/dice/d6-1.png",
  "assets/dice/d6-2.png",
  "assets/dice/d6-3.png",
  "assets/dice/d6-4.png",
  "assets/dice/d6-5.png",
  "assets/dice/d6-6.png",
  "assets/dice/d6.png",
  "assets/dice/d8-1.png",
  "assets/dice/d8-2.png",
  "assets/dice/d8-3.png",
  "assets/dice/d8-4.png",
  "assets/dice/d8-5.png",
  "assets/dice/d8-6.png",
  "assets/dice/d8-7.png",
  "assets/dice/d8-8.png",
  "assets/dice/d8.png",
];
self.addEventListener("install", e => {
  self.skipWaiting();
  // jednotlivé soubory zvlášť – chyba jednoho nezastaví ostatní
  e.waitUntil(caches.open(V).then(c => Promise.allSettled(PRE.map(u => c.add(new Request(u, { cache: "reload" }))))));
});
self.addEventListener("activate", e => e.waitUntil((async () => {
  for (const k of await caches.keys()) if (k !== V) await caches.delete(k);
  await self.clients.claim();
})()));

const put = async (req, res) => { if (res && (res.ok || res.type === "opaque")) (await caches.open(V)).put(req, res.clone()).catch(() => {}); return res; };
// síť (max. 4 s), jinak mezipaměť
async function networkFirst(req) {
  try {
    const res = await Promise.race([fetch(req), new Promise((_, no) => setTimeout(() => no(new Error("timeout")), 4000))]);
    return put(req, res);
  } catch (e) {
    const hit = await caches.match(req, { ignoreSearch: req.mode === "navigate" }) || (req.mode === "navigate" && await caches.match("index.html"));
    if (hit) return hit;
    throw e;
  }
}
// mezipaměť hned, na pozadí obnovit
async function staleWhileRevalidate(req) {
  const hit = await caches.match(req);
  const net = fetch(req).then(r => put(req, r)).catch(() => null);
  return hit || (await net) || Response.error();
}
self.addEventListener("fetch", e => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.hostname.endsWith(".supabase.co")) return;                 // data a přihlášení vždy ze sítě
  const same = url.origin === self.location.origin;
  if (same && (req.mode === "navigate" || /\.(js|css|json|html|webmanifest)$/.test(url.pathname) || url.pathname.endsWith("/"))) return e.respondWith(networkFirst(req));
  if (same || /(^|\.)(jsdelivr\.net|googleapis\.com|gstatic\.com)$/.test(url.hostname)) return e.respondWith(staleWhileRevalidate(req));
});

self.addEventListener("push", e => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch { d = { title: "CP77", body: e.data && e.data.text() }; }
  e.waitUntil(self.registration.showNotification(d.title || "CP77", {
    body: d.body || "",
    tag: d.tag || "cp77",
    renotify: true,
    icon: "assets/cp77-app-icon-192.png",
    vibrate: d.vibrate || [120, 60, 120],
    data: { url: d.url || "/#/zapas" },
  }));
});

self.addEventListener("notificationclick", e => {
  e.notification.close();
  const url = new URL(e.notification.data?.url || "/#/zapas", self.location.origin).href;
  e.waitUntil((async () => {
    const all = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    for (const c of all) if (c.url.startsWith(self.location.origin)) { await c.focus(); return c.navigate(url).catch(() => {}); }
    return self.clients.openWindow(url);
  })());
});
