// CP77 service worker – jen push notifikace (žádné ukládání souborů do mezipaměti).
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", e => e.waitUntil(self.clients.claim()));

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
