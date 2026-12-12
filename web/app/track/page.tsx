"use client";

import Link from "next/link";
import { useEffect, useState, useSyncExternalStore } from "react";
import { Bookmark, Check, FileText, Link2, Printer } from "lucide-react";
import { QRCodeSVG } from "qrcode.react";
import ShopBadge from "@/components/shop-badge";
import QPrintBrand from "@/components/qprint-brand";
import { orderTrackingPath, type TrackedOrder } from "@/lib/order-tracking";
import { removeOrderLink, saveOrderLink, useSavedOrderLinks } from "@/lib/saved-order-link";
import { trackingLifetimeMs } from "@/lib/order-retention";
import PickupAlertButton from "./pickup-alert-button";
import EditOrder from "./edit-order";
import "../order/order-flow.css";
import "./track.css";

const statusMessages: Record<string, string> = {
  awaiting_payment: "Awaiting payment",
  paid: "Waiting to print",
  queued: "Waiting to print",
  preparing_print: "Preparing to print",
  printing: "Printing",
  checking_output: "Waiting for the shop to check your prints",
  ready_for_pickup: "Prints ready",
  completed: "Prints received",
  expired: "Order expired",
  failed: "Order needs attention",
  cancelled: "Order canceled",
  on_hold: "On hold",
};
const orderStages = ["Payment", "Queue", "Printing", "Receive prints"];
const currentStage: Record<string, number> = {
  awaiting_payment: 0, paid: 1, queued: 1, preparing_print: 2,
  printing: 2, checking_output: 2, ready_for_pickup: 3, completed: 4,
};
const money = new Intl.NumberFormat("en-PH", { style: "currency", currency: "PHP" });
const pickupTime = new Intl.DateTimeFormat("en-PH", { dateStyle: "medium", timeStyle: "short" });

function trackingMessage(order: TrackedOrder) {
  if (order.status === "queued" && order.ordersAhead !== null) {
    return order.ordersAhead === 0
      ? "You're up next"
      : `About ${order.ordersAhead} ${order.ordersAhead === 1 ? "order" : "orders"} ahead`;
  }
  return statusMessages[order.status] ?? "Check with the shop";
}

function OrderTimeline({ stage }: { stage: number }) {
  return <ol className="track-timeline" aria-label="Order progress" role="list">
    {orderStages.map((label, index) => <li key={label} aria-current={index === stage ? "step" : undefined} data-done={index < stage || undefined}>
      <span className="track-stage-marker" aria-hidden="true">{index < stage ? <Check size={15} /> : index + 1}</span>
      <span>{label}{index < stage && <span className="sr-only"> complete</span>}</span>
    </li>)}
  </ol>;
}

function TrackingLinkActions({ path, expiresAt }: { path: string; expiresAt: string }) {
  const saved = useSavedOrderLinks().some((order) => order.path === path);
  const [feedback, setFeedback] = useState("");

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(new URL(path, window.location.origin).href);
      setFeedback("Tracking link copied.");
    } catch {
      setFeedback("Copy the tracking link from your address bar.");
    }
  }

  function toggleSavedOrder() {
    try {
      if (saved) removeOrderLink(path);
      else saveOrderLink(path, expiresAt);
      setFeedback(saved ? "Tracking link removed from this device." : "Use Resume your order on the home page to come back.");
    } catch {
      setFeedback("This browser couldn’t save your order. Copy the tracking link to keep it.");
    }
  }

  return <div className="track-link-actions">
    <div>
      <button type="button" className="flow-button" onClick={() => void copyLink()}><Link2 size={16} aria-hidden="true" /> Copy tracking link</button>
      <button type="button" className="flow-button" onClick={toggleSavedOrder}><Bookmark size={16} aria-hidden="true" /> {saved ? "Remove saved link" : "Save on this device"}</button>
    </div>
    {feedback && <p role="status">{feedback}</p>}
  </div>;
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
  const [result, setResult] = useState<{ order: TrackedOrder; token: string } | null>(null);
  const [error, setError] = useState("");
  const [reprinting, setReprinting] = useState(false);
  const [reprintError, setReprintError] = useState("");
  const [refreshAttempt, setRefreshAttempt] = useState(0);
  const [unconfirmed, setUnconfirmed] = useState(false);
  const savedOrder = useSavedOrderLinks().find(({ path }) => path === `/track${hash}`);
  const pendingSubmission = savedOrder?.pending ?? false;

  useEffect(() => {
    const controller = new AbortController();
    let timer: number | undefined;
    const checkingUntil = Date.now() + 20_000;
    async function refresh() {
      const params = new URLSearchParams(hash.slice(1));
      const qrToken = params.get("token");
      const jobCode = params.get("jobCode");
      if (!jobCode || !qrToken) { setError("Open the tracking link from your order confirmation."); return; }
      let delay = 4_000;
      try {
        const response = await fetch("/api/orders/status", {
          method: "POST", headers: { "Content-Type": "application/json" }, cache: "no-store",
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(12_000)]), body: JSON.stringify({ jobCode, qrToken }),
        });
        const body = await response.json();
        if (controller.signal.aborted) return;
        if (response.status === 404) {
          setResult(null);
          if (pendingSubmission) {
            setUnconfirmed(true);
            setError("QPrint hasn’t confirmed this submission yet. If the upload stopped, you may need to upload your files again.");
            if (Date.now() < checkingUntil) timer = window.setTimeout(() => void refresh(), delay);
          } else setError(body.error);
          return;
        }
        if (!response.ok) throw new Error(body.error ?? "Could not update this order.");
        setResult({ order: body as TrackedOrder, token: qrToken });
        setError("");
        setUnconfirmed(false);
        try { saveOrderLink(orderTrackingPath(body.jobCode, qrToken), body.trackingExpiresAt, { onlyIfSaved: true }); }
        catch { /* Status still works when browser storage is unavailable. */ }
        if (body.status === "completed") delay = 30_000;
      } catch (failure) {
        if (!controller.signal.aborted) setError(failure instanceof Error ? failure.message : "Could not update the order.");
      }
      if (!controller.signal.aborted) timer = window.setTimeout(() => void refresh(), delay);
    }
    void refresh();
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, [hash, pendingSubmission, refreshAttempt]);

  const order = result?.order;
  const stage = order ? currentStage[order.status] : undefined;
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
      const nextPath = orderTrackingPath(body.jobCode, body.qrToken);
      if (savedOrder) {
        try { saveOrderLink(nextPath, new Date(Date.parse(body.expiresAt) + trackingLifetimeMs).toISOString()); }
        catch { /* The new QR is still available from the tracking link. */ }
      }
      window.location.hash = nextPath.slice("/track".length);
    } catch (failure) {
      setReprintError(failure instanceof Error ? failure.message : "Could not create a reprint.");
    } finally {
      setReprinting(false);
    }
  }

  return <main className="order-page track-page">
    <header className="qp-topbar">
      <QPrintBrand />
      <Link href="/#find-a-shop" className="qp-nav-action">Find shops</Link>
    </header>
    <div className="order-shell track-shell">
      <section className="order-main-card track-card">
        <h1>{order ? `Order ${order.jobCode}` : "Track your order"}</h1>
        {order?.shopName && <ShopBadge name={order.shopName} brand={order.brand} contact={order.shopContact} />}
        {order?.priority && <p><strong className="order-priority-label">Priority printing</strong></p>}
        {stage !== undefined && <OrderTimeline stage={stage} />}
        {error && <p className="inline-error" role="alert">{error}{order && " Showing the last update."}</p>}
        {error && hash && <button className="flow-button" type="button" onClick={() => setRefreshAttempt((attempt) => attempt + 1)}>Check again</button>}
        {unconfirmed && savedOrder && <TrackingLinkActions path={savedOrder.path} expiresAt={savedOrder.expiresAt} />}
        {(!error || order) && <div className="track-update" role="status">
          <strong className="track-status">{order ? trackingMessage(order) : "Loading order…"}</strong>
          {order?.notice && <p>{order.notice}</p>}
        </div>}
        {order?.progress && <div className="track-printer-progress">
          {order.progress.batch && <p>Print batch {order.progress.batch.number} of {order.progress.batch.total}</p>}
          {order.progress.pages && <>
            <p id="track-pages-progress">Printer reports {order.progress.pages.printed} of {order.progress.pages.total} pages {order.progress.batch ? "printed in this batch" : "printed"}.</p>
            <progress aria-labelledby="track-pages-progress" value={order.progress.pages.printed} max={order.progress.pages.total} />
          </>}
        </div>}
        {result && (order?.status === "awaiting_payment" || order?.status === "ready_for_pickup") && <div className="track-qr">
          <QRCodeSVG value={JSON.stringify({ jobCode: order.jobCode, qrToken: result.token })} size={160} marginSize={4} title="Order QR" />
          <div className="track-qr-copy">
            {order.status === "ready_for_pickup" ? <p>Show this QR at the counter to collect your prints.</p> : order.total !== null
              ? <p>Show this QR at the counter. {money.format(Number(order.total))} due at the shop.</p>
              : <p>{order.priority ? "Show this QR at a shop that offers priority printing." : "Show this QR at any participating QPrint shop."} The counter will show the total before you pay.</p>}
            {order.status === "awaiting_payment" && order.expiresAt && <p>Pay by {pickupTime.format(new Date(order.expiresAt))}.</p>}
          </div>
        </div>}
        {!!order?.files?.length && <section className="track-files" aria-labelledby="track-files-heading">
          <h2 id="track-files-heading">Files in this order</h2>
          <ul role="list">
            {order.files.map(({ id, name, pages }) => <li key={id}>
              <FileText size={19} aria-hidden="true" />
              <div><strong>{name}</strong>{pages && <small>{pages.includes("–") || pages.includes(",") ? "Pages" : "Page"} {pages}</small>}</div>
            </li>)}
          </ul>
        </section>}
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
        {result && <TrackingLinkActions path={orderTrackingPath(result.order.jobCode, result.token)} expiresAt={result.order.trackingExpiresAt} />}
      </section>
    </div>
  </main>;
}
