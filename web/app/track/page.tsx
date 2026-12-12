"use client";

import Link from "next/link";
import { useEffect, useState, useSyncExternalStore } from "react";
import { Printer } from "lucide-react";
import { QRCodeSVG } from "qrcode.react";
import QPrintBrand from "@/components/qprint-brand";
import PickupAlertButton from "./pickup-alert-button";
import EditOrder from "./edit-order";
import "../order/order-flow.css";

type Order = {
  jobCode: string; shopName: string | null; total: string | null; status: string; notice: string | null;
  ordersAhead: number | null; reprintUntil: string | null; expiresAt: string | null;
  pickupAlertKey: string | null; trackingExpiresAt: string;
  editable: boolean; priority: boolean;
};
const statusMessages: Record<string, string> = {
  awaiting_payment: "Awaiting payment",
  paid: "Waiting to print",
  queued: "Waiting to print",
  printing: "Printing",
  ready_for_pickup: "Ready for pickup",
  completed: "Collected",
  expired: "Order expired",
  failed: "Order needs attention",
  cancelled: "Order canceled",
  on_hold: "On hold",
};
const money = new Intl.NumberFormat("en-PH", { style: "currency", currency: "PHP" });
const pickupTime = new Intl.DateTimeFormat("en-PH", { dateStyle: "medium", timeStyle: "short" });

function trackingMessage(order: Order) {
  if (order.status === "queued" && order.ordersAhead !== null) {
    return order.ordersAhead === 0
      ? "You're up next"
      : `About ${order.ordersAhead} ${order.ordersAhead === 1 ? "order" : "orders"} ahead`;
  }
  return statusMessages[order.status] ?? "Check with the shop";
}

function subscribeToHash(refresh: () => void) {
  window.addEventListener("hashchange", refresh);
  return () => window.removeEventListener("hashchange", refresh);
}

export default function TrackOrder() {
  const hash = useSyncExternalStore(subscribeToHash, () => window.location.hash, () => "");
  return <TrackedOrder key={hash} hash={hash} />;
}

function TrackedOrder({ hash }: { hash: string }) {
  const [result, setResult] = useState<{ order: Order; token: string } | null>(null);
  const [error, setError] = useState("");
  const [reprinting, setReprinting] = useState(false);
  const [reprintError, setReprintError] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    let timer: number | undefined;
    async function refresh() {
      const params = new URLSearchParams(hash.slice(1));
      const qrToken = params.get("token");
      const jobCode = params.get("jobCode");
      if (!jobCode || !qrToken) { setError("Open the tracking link from your order confirmation."); return; }
      let delay = 4_000;
      try {
        const response = await fetch("/api/orders/status", {
          method: "POST", headers: { "Content-Type": "application/json" }, cache: "no-store",
          signal: controller.signal, body: JSON.stringify({ jobCode, qrToken }),
        });
        const body = await response.json();
        if (controller.signal.aborted) return;
        if (response.status === 404) { setResult(null); setError(body.error); return; }
        if (!response.ok) throw new Error(body.error ?? "Could not update this order.");
        setResult({ order: body as Order, token: qrToken });
        setError("");
        if (body.status === "completed") delay = 30_000;
      } catch (failure) {
        if (!controller.signal.aborted) setError(failure instanceof Error ? failure.message : "Could not update the order.");
      }
      if (!controller.signal.aborted) timer = window.setTimeout(() => void refresh(), delay);
    }
    void refresh();
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, [hash]);

  const order = result?.order;
  async function printAgain() {
    if (!result || reprinting) return;
    setReprinting(true);
    setReprintError("");
    try {
      const response = await fetch("/api/orders/reprint", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ jobCode: result.order.jobCode, qrToken: result.token }),
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error ?? "Could not create a reprint.");
      window.location.hash = new URLSearchParams({ jobCode: body.jobCode, token: body.qrToken }).toString();
    } catch (failure) {
      setReprintError(failure instanceof Error ? failure.message : "Could not create a reprint.");
    } finally {
      setReprinting(false);
    }
  }

  return <main className="order-page track-page qp-page-art">
    <header className="qp-topbar">
      <QPrintBrand />
      <Link href="/#find-a-shop" className="qp-nav-action">Find shops</Link>
    </header>
    <div className="order-shell track-shell">
      <section className="order-main-card track-card">
        <h1>{order ? `Order ${order.jobCode}` : "Track your order"}</h1>
        {order?.shopName && <p>{order.shopName}</p>}
        {order?.priority && <p><strong className="order-priority-label">Priority printing</strong></p>}
        {error && <p className="inline-error" role="alert">{error}{order && " Showing the last update."}</p>}
        {(!error || order) && <strong className="track-status" role="status">{order ? trackingMessage(order) : "Loading order…"}</strong>}
        {order?.notice && <p role="status">{order.notice}</p>}
        {result && (order?.status === "awaiting_payment" || order?.status === "ready_for_pickup") && <div className="track-qr">
          <QRCodeSVG value={JSON.stringify({ jobCode: order.jobCode, qrToken: result.token })} size={160} marginSize={4} title="Order QR" />
          {order.status === "ready_for_pickup" ? <p>Show this QR at the counter to collect your prints.</p> : order.total !== null
            ? <p>Show this QR at the counter. {money.format(Number(order.total))} due at the shop.</p>
            : <p>{order.priority ? "Show this QR at a shop that offers priority printing." : "Show this QR at any participating QPrint shop."} The counter will show the total before you pay.</p>}
          {order.status === "awaiting_payment" && order.expiresAt && <p>Pay by {pickupTime.format(new Date(order.expiresAt))}.</p>}
        </div>}
        {result && order?.editable && <EditOrder jobCode={order.jobCode} qrToken={result.token} />}
        {result && order?.pickupAlertKey && <PickupAlertButton jobCode={order.jobCode} qrToken={result.token}
          publicKey={order.pickupAlertKey} expiresAt={order.trackingExpiresAt} />}
        {order?.status === "completed" && <div className="track-action">
          {order.reprintUntil ? <>
            <p>Reuse these files until {pickupTime.format(new Date(order.reprintUntil))}. A reprint creates a new QR for payment.</p>
            <button className="flow-button" type="button" disabled={reprinting} onClick={() => void printAgain()}>
              <Printer size={17} aria-hidden="true" /> {reprinting ? "Getting your new QR" : "Print again"}
            </button>
          </> : <Link className="flow-button" href="/order">Upload again to reprint</Link>}
          {reprintError && <p className="inline-error" role="alert">{reprintError}</p>}
        </div>}
      </section>
    </div>
  </main>;
}
