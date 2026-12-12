const pickupCache = "qprint-pickup-alerts";

self.addEventListener("push", (event) => {
  event.waitUntil((async () => {
    const { jobCode } = event.data?.json() ?? {};
    if (typeof jobCode !== "string" || !/^QP-[A-F\d]{10}$/i.test(jobCode)) return;
    const cache = await caches.open(pickupCache);
    const key = `/track?pickup-alert=${jobCode}`;
    const response = await cache.match(key);
    const saved = await response?.json().catch(() => null);
    const token = saved?.expiresAt > Date.now() && /^[\w-]{43}$/.test(saved.qrToken ?? "") ? saved.qrToken : null;
    await self.registration.showNotification("QPrint · Prints ready", {
      body: `The prints for order ${jobCode} are ready at the shop.`,
      tag: jobCode,
      icon: "/qprint-logo.png",
      data: { url: token ? `/track#${new URLSearchParams({ jobCode, token })}` : "/track" },
    });
    await cache.delete(key);
  })());
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil((async () => {
    const url = new URL(event.notification.data.url, self.location.origin);
    if (url.origin !== self.location.origin || url.pathname !== "/track") return;
    const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    const existing = windows.find((client) => client.url === url.href);
    if (existing) await existing.focus();
    else await self.clients.openWindow(url.href);
  })());
});
