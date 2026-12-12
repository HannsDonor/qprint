"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { Bookmark, Check, FileText, Link2, Printer } from "lucide-react";
import type { OrderResult } from "../order/order-confirmation";
import ShopBadge from "@/components/shop-badge";
import OrderCode, { PaymentReceipt } from "./order-code";
import { orderTrackingPath, type TrackedOrder } from "@/lib/order-tracking";
import { removeOrderLink, saveOrderLink, useSavedOrderLinks } from "@/lib/saved-order-link";
import { trackingLifetimeMs } from "@/lib/order-retention";
import PickupAlertButton from "./pickup-alert-button";
import EditOrder from "./edit-order";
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
const pickupTime = new Intl.DateTimeFormat("en-PH", { timeZone: "Asia/Manila", dateStyle: "medium", timeStyle: "short" });

function trackingMessage(order: TrackedOrder) {
  if (order.payment?.review) return "Payment needs review";
  if (order.payment && order.status === "awaiting_payment") return `${order.payment.method} payment in progress`;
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
  const [copyFallback, setCopyFallback] = useState("");

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(new URL(path, window.location.origin).href);
      setCopyFallback("");
      setFeedback("Tracking link copied.");
    } catch {
      setFeedback("Copy the tracking link below.");
      setCopyFallback(new URL(path, window.location.origin).href);
    }
  }

  function toggleSavedOrder() {
    setCopyFallback("");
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
    {copyFallback && <input aria-label="Tracking link" readOnly value={copyFallback} onFocus={event => event.target.select()} />}
    {saved && <small>Reopen this order from the QPrint home page on this device.</small>}
  </div>;
}

export default function LiveOrder({ hash, initial, estimate }: {
  hash: string; initial?: OrderResult; estimate?: string;
}) {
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
      if (document.hidden) return;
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
        if (["expired", "failed", "cancelled"].includes(body.status) && !body.payment) return;
        if (body.status === "completed") delay = 30_000;
      } catch (failure) {
        if (!controller.signal.aborted) setError(failure instanceof Error ? failure.message : "Could not update the order.");
      }
      if (!controller.signal.aborted) timer = window.setTimeout(() => void refresh(), delay);
    }
    function resume() {
      if (!document.hidden) setRefreshAttempt(attempt => attempt + 1);
    }
    document.addEventListener("visibilitychange", resume);
    void refresh();
    return () => {
      document.removeEventListener("visibilitychange", resume);
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [hash, pendingSubmission, refreshAttempt]);

  const order = result?.order;
  const code = result ?? (initial && !unconfirmed ? { token: initial.qrToken, order: {
    jobCode: initial.jobCode, expiresAt: initial.expiresAt, priority: !!initial.priority, status: "awaiting_payment", total: null, payment: null,
  } } : null);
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
      window.location.assign(nextPath);
    } catch (failure) {
      setReprintError(failure instanceof Error ? failure.message : "Could not create a reprint.");
    } finally {
      setReprinting(false);
    }
  }

  return <section className="order-main-card track-card">
        <h1>{code ? `Order ${code.order.jobCode}` : "Track your order"}</h1>
        {order?.shopName && <ShopBadge name={order.shopName} brand={order.brand} contact={order.shopContact} />}
        {order?.priority && <p><strong className="order-priority-label">Priority printing</strong></p>}
        {(stage !== undefined || (!order && code)) && <OrderTimeline stage={stage ?? 0} />}
        {error && <p className="inline-error" role="alert">{error}{order && " Showing the last update."}</p>}
        {error && hash && <button className="flow-button" type="button" onClick={() => setRefreshAttempt((attempt) => attempt + 1)}>Check again</button>}
        {unconfirmed && savedOrder && <TrackingLinkActions path={savedOrder.path} expiresAt={savedOrder.expiresAt} />}
        {(!error || order) && <div className="track-update" role="status">
          <strong className="track-status">{order ? trackingMessage(order) : "Loading order…"}</strong>
          {order?.notice && <p className="track-warning">{order.notice}</p>}
          {order?.status === "expired" && <p>{order.payment ? "Check with the shop before paying again." : "The payment window has closed. Start a new order to print."}</p>}
          {order?.status === "queued" && !order.notice && <p>Payment confirmed. This page updates automatically as the shop prints your files.</p>}
        </div>}
        {order?.progress && <div className="track-printer-progress">
          {order.progress.batch && <p>Print batch {order.progress.batch.number} of {order.progress.batch.total}</p>}
          {order.progress.pages && <>
            <p id="track-pages-progress">Printer reports {order.progress.pages.printed} of {order.progress.pages.total} pages {order.progress.batch ? "printed in this batch" : "printed"}.</p>
            <progress aria-labelledby="track-pages-progress" value={order.progress.pages.printed} max={order.progress.pages.total} />
          </>}
        </div>}
        {code && (code.order.status === "awaiting_payment" || code.order.status === "ready_for_pickup") &&
          <OrderCode order={code.order} token={code.token} estimate={estimate} stale={!!error} />}
        {order?.receipt && <PaymentReceipt order={order} receipt={order.receipt} />}
        {!!order?.files?.length && <section className="track-files" aria-labelledby="track-files-heading">
          <h2 id="track-files-heading">Files in this order</h2>
          <ul role="list">
            {order.files.map(({ id, name, pages, settings }) => <li key={id}>
              <FileText size={19} aria-hidden="true" />
              <div><strong>{name}</strong>{pages && <small>{pages.includes("–") || pages.includes(",") ? "Pages" : "Page"} {pages}</small>}{settings && <small>{settings}</small>}</div>
            </li>)}
          </ul>
        </section>}
        {result && !error && order?.editable && <EditOrder jobCode={order.jobCode} qrToken={result.token} />}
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
        {code && (order || initial) && <TrackingLinkActions path={orderTrackingPath(code.order.jobCode, code.token)} expiresAt={(order ?? initial)!.trackingExpiresAt} />}
      </section>;
}
