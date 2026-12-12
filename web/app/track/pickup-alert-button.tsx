"use client";

import { useEffect, useRef, useState } from "react";
import { Bell, BellOff } from "lucide-react";

const pickupCache = "qprint-pickup-alerts";

function browserSupportsPush() {
  return window.isSecureContext && "Notification" in window && "PushManager" in window
    && "caches" in window && "serviceWorker" in navigator;
}

function decodeKey(key: string) {
  return Uint8Array.from(atob(key.replace(/-/g, "+").replace(/_/g, "/") + "="), (char) => char.charCodeAt(0));
}

export default function PickupAlertButton({ jobCode, qrToken, publicKey, expiresAt }: {
  jobCode: string; qrToken: string; publicKey: string; expiresAt: string;
}) {
  const [registration, setRegistration] = useState<ServiceWorkerRegistration | null>(null);
  const [enabled, setEnabled] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const subscriptionRef = useRef<PushSubscription | null>(null);
  const key = `/track?pickup-alert=${jobCode}`;

  useEffect(() => {
    if (!browserSupportsPush()) return;
    let canceled = false;
    async function prepare() {
      const worker = await navigator.serviceWorker.register("/qprint-pickup.js", { scope: "/track" });
      const active = worker.active ? worker : await navigator.serviceWorker.ready;
      const subscription = await active.pushManager.getSubscription();
      const cache = await caches.open(pickupCache);
      for (const item of await cache.keys()) {
        const saved = await (await cache.match(item))?.json().catch(() => null);
        if (!saved || saved.expiresAt <= Date.now()) await cache.delete(item);
      }
      if (canceled) return;
      subscriptionRef.current = subscription;
      setEnabled(Boolean(subscription && Notification.permission === "granted" && await cache.match(key)));
      if (!canceled) setRegistration(active);
    }
    void prepare().catch(() => undefined);
    return () => { canceled = true; };
  }, [key]);

  async function toggle() {
    if (!registration || busy) return;
    setBusy(true);
    setNotice("");
    try {
      let subscription = subscriptionRef.current;
      if (!enabled) {
        const signingKey = decodeKey(publicKey);
        const previousKey = subscription?.options.applicationServerKey;
        if (previousKey && new Uint8Array(previousKey).some((byte, index) => byte !== signingKey[index])) {
          await subscription?.unsubscribe();
          subscription = null;
          subscriptionRef.current = null;
        }
        try {
          subscription ??= await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: signingKey });
        } catch {
          if (Notification.permission === "denied") {
            throw new Error("Allow notifications for QPrint in your browser settings to get notified when your prints are ready.");
          }
          throw new Error("This browser could not turn on order notifications.");
        }
      }
      if (!subscription) throw new Error("This browser is no longer subscribed to order notifications.");
      subscriptionRef.current = subscription;
      const cache = await caches.open(pickupCache);
      if (!enabled) await cache.put(key, new Response(JSON.stringify({ qrToken, expiresAt: Date.parse(expiresAt) })));
      try {
        const response = await fetch("/api/orders/pickup-alert", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ jobCode, qrToken, enabled: !enabled,
            ...(enabled ? { endpoint: subscription.endpoint } : { subscription: subscription.toJSON() }) }),
        });
        const body = await response.json();
        if (!response.ok) throw new Error(body.error ?? "Could not update order notifications.");
        if (enabled) await cache.delete(key);
        setEnabled(!enabled);
        setNotice(enabled ? "Notifications for this order are off on this device." : "QPrint will notify this device when your prints are ready.");
      } catch (error) {
        if (!enabled) await cache.delete(key);
        throw error;
      }
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Could not update order notifications.");
    } finally {
      setBusy(false);
    }
  }

  if (!registration) return null;
  return <div className="track-action">
    <button type="button" className="flow-button" disabled={busy} onClick={() => void toggle()}>
      {enabled ? <BellOff size={17} aria-hidden="true" /> : <Bell size={17} aria-hidden="true" />}
      {enabled ? "Turn off notifications" : "Notify me when ready"}
    </button>
    {notice && <p role="status">{notice}</p>}
  </div>;
}
