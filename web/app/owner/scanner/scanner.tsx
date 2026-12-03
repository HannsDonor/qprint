"use client";

import Image from "next/image";
import { useCallback, useEffect, useRef, useState } from "react";
import { CheckCircle2, ImagePlus, WalletCards } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import type { counterPaymongoPayment } from "@/lib/paymongo-orders";
import { printColorLabels, type PrintColor, type PrintColorMode } from "@/lib/print-colors";
import CounterCamera from "./counter-camera";
import { readQrImage } from "./scan-qr";
import type { PrintQueueData } from "@/lib/print-queue";
import QueueList from "../queue/queue-list";

type Pickup = { jobCode: string; qrToken: string };
type PrintQuote = {
  shopId: number; totalCents: number; paper_size: string; color_mode: PrintColorMode; copies: number; orientation: string;
  items: { mode: PrintColor; quantity: number; unitPriceCents: number; subtotalCents: number }[];
};
type ScannedOrder = Pickup & { total: string; shopName: string; pickupJobId: number | null; quote: PrintQuote | null; paymongoEnabled: boolean };
type QrPayment = ReturnType<typeof counterPaymongoPayment>;
type PaymentMethod = "cash" | "gcash" | "qrph";
type Phase = "ready" | "lookup" | "confirming";

const currency = new Intl.NumberFormat("en-PH", { style: "currency", currency: "PHP" });
const quoteIdleMs = 2 * 60_000;
const gcashIdleMs = 5 * 60_000;
const quoteWarningMs = 20_000;

class PickupRequestError extends Error {
  constructor(message: string, readonly code?: string) {
    super(message);
  }
}

function readPickupQr(value: string): Pickup | null {
  try {
    const parsed = JSON.parse(value);
    if (typeof parsed?.jobCode === "string" && parsed.jobCode.trim() && typeof parsed.qrToken === "string" && parsed.qrToken) {
      return { jobCode: parsed.jobCode, qrToken: parsed.qrToken };
    }
  } catch {
    // Legacy token-only QR images can be paired with a manually entered job code.
  }
  return null;
}

async function sendPickupRequest(action: "lookup" | "confirm", body: Pickup & {
  paymentMethod?: "cash" | "gcash"; quotedShopId?: number; quotedTotalCents?: number;
}, signal: AbortSignal) {
  const response = await fetch(`/api/owner/payments/${action}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal,
  });
  const result = await response.json().catch(() => null);
  if (!response.ok || !result) throw new PickupRequestError(result?.error ?? "Could not process this order. Try again.", result?.code);
  return result;
}

async function sendQrPayment(action: "start" | "status", order: ScannedOrder, signal: AbortSignal) {
  const response = await fetch("/api/owner/payments/paymongo", {
    method: "POST", headers: { "Content-Type": "application/json" }, signal,
    body: JSON.stringify({ action, jobCode: order.jobCode, qrToken: order.qrToken, quotedShopId: order.quote?.shopId, quotedTotalCents: order.quote?.totalCents }),
  });
  const result = await response.json().catch(() => null);
  if (!response.ok || !result) throw new Error(result?.error ?? "Could not check the QR Ph payment.");
  return result.payment as QrPayment | null;
}

function QuoteTimeout({ waitMs, onExpire }: { waitMs: number; onExpire: () => void }) {
  const [warning, setWarning] = useState(false);
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    const warn = window.setTimeout(() => setWarning(true), waitMs - quoteWarningMs);
    const expire = window.setTimeout(onExpire, waitMs);
    return () => { window.clearTimeout(warn); window.clearTimeout(expire); };
  }, [onExpire, revision, waitMs]);

  return warning ? <div className="scanner-quote-warning">
    <p role="status">The scanner will reopen in 20 seconds. Keep the quote open if the customer is still paying.</p>
    <Button type="button" variant="outline" onClick={() => { setWarning(false); setRevision((value) => value + 1); }}>Keep quote open</Button>
  </div> : null;
}

export default function Scanner({ initialQueue }: { initialQueue: PrintQueueData }) {
  const [phase, setPhase] = useState<Phase>("ready");
  const [order, setOrder] = useState<ScannedOrder | null>(null);
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>("cash");
  const [manual, setManual] = useState(false);
  const [jobCode, setJobCode] = useState("");
  const [qrToken, setQrToken] = useState("");
  const [message, setMessage] = useState("");
  const [queueOrderCode, setQueueOrderCode] = useState("");
  const [error, setError] = useState("");
  const [queueRevision, setQueueRevision] = useState(0);
  const [paymentQrUnavailable, setPaymentQrUnavailable] = useState(false);
  const [quoteNeedsRefresh, setQuoteNeedsRefresh] = useState(false);
  const [qrPayment, setQrPayment] = useState<QrPayment | null>(null);
  const [qrError, setQrError] = useState("");
  const pending = useRef<AbortController | null>(null);

  useEffect(() => () => {
    pending.current?.abort();
    pending.current = null;
  }, []);

  const clearOrder = useCallback(() => {
    setOrder(null);
    setPaymentMethod("cash");
    setPaymentQrUnavailable(false);
    setQuoteNeedsRefresh(false);
    setQrPayment(null);
    setQrError("");
    setError("");
  }, []);

  const expireQuote = useCallback(() => {
    if (pending.current) return;
    clearOrder();
    setMessage("The previous quote closed. Present an order QR to continue.");
  }, [clearOrder]);

  const findOrder = useCallback(async (input: Pickup | File, refresh = false) => {
    if (pending.current) return;
    const request = new AbortController();
    pending.current = request;
    setPhase("lookup");
    setMessage("");
    setQueueOrderCode("");
    setError("");
    if (refresh) setQuoteNeedsRefresh(true);

    try {
      let pickup: Pickup;
      if (input instanceof File) {
        const value = await readQrImage(input);
        request.signal.throwIfAborted();
        if (!value) throw new Error("No QR code was found in that image.");
        const imagePickup = readPickupQr(value);
        if (!imagePickup) {
          setQrToken(value);
          setManual(true);
          throw new Error("Enter the job code to look up this QR token.");
        }
        pickup = imagePickup;
      } else {
        pickup = input;
      }
      const result = await sendPickupRequest("lookup", pickup, request.signal);
      if (pending.current !== request) return;
      setManual(false);
      setJobCode("");
      setQrToken("");
      if (result.inQueue) {
        clearOrder();
        setMessage(`${result.jobCode} is already paid and in the printing queue.`);
        setQueueOrderCode(result.jobCode);
        setQueueRevision((revision) => revision + 1);
        return;
      }
      if (result.collected) {
        clearOrder();
        setMessage(`${result.jobCode} has already been collected.`);
        return;
      }
      setOrder({
        jobCode: result.jobCode, total: result.total, shopName: result.shopName,
        qrToken: pickup.qrToken, pickupJobId: result.pickupJobId, quote: result.quote, paymongoEnabled: result.paymongoEnabled,
      });
      setQuoteNeedsRefresh(false);
      setQrPayment(result.qrPayment);
      if (result.qrPayment) setPaymentMethod("qrph");
      if (refresh && !result.pickupJobId) setMessage("Price refreshed. Check the total before confirming payment.");
    } catch (failure) {
      if (pending.current === request) setError(failure instanceof Error ? failure.message : "Could not look up this order.");
    } finally {
      if (pending.current === request) {
        pending.current = null;
        setPhase("ready");
      }
    }
  }, [clearOrder]);

  const handleCameraRead = useCallback((value: string) => {
    const pickup = readPickupQr(value);
    if (pickup) {
      void findOrder(pickup);
      return;
    }
    if (/^[\w-]{43}$/.test(value)) {
      setQrToken(value);
      setError("This QR needs its job code. Select Enter QR details to look it up.");
      return;
    }
    setError("Use the order QR from your QPrint confirmation.");
  }, [findOrder]);

  const qrOpen = qrPayment?.state === "pending" || qrPayment?.state === "review";

  const updateQrPayment = useCallback((result: QrPayment | null, jobCode: string) => {
    if (result?.state !== "paid") { setQrPayment(result); return; }
    clearOrder();
    setMessage("Payment confirmed for " + jobCode + ". The order is in the printing queue.");
    setQueueOrderCode(jobCode);
    setQueueRevision((revision) => revision + 1);
  }, [clearOrder]);

  useEffect(() => {
    if (!order || order.pickupJobId || paymentMethod !== "qrph" || phase !== "ready") return;
    const controller = new AbortController();
    let timer: number | undefined;
    async function refresh(current: ScannedOrder) {
      try {
        const result = await sendQrPayment("status", current, controller.signal);
        if (controller.signal.aborted) return;
        setQrError("");
        updateQrPayment(result, current.jobCode);
        if (result?.state === "paid" || result?.state === "review") return;
      } catch (failure) {
        if (controller.signal.aborted) return;
        setQrError(failure instanceof Error ? failure.message : "Could not check the QR Ph payment.");
      }
      timer = window.setTimeout(() => void refresh(current), 3_000);
    }
    void refresh(order);
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, [order, paymentMethod, phase, updateQrPayment]);

  async function generateQr() {
    if (!order || pending.current || qrOpen || quoteNeedsRefresh) return;
    const request = new AbortController();
    pending.current = request;
    setPhase("confirming");
    setError("");
    try {
      const payment = await sendQrPayment("start", order, request.signal);
      if (pending.current === request) updateQrPayment(payment, order.jobCode);
    } catch (failure) {
      if (pending.current === request) setError(failure instanceof Error ? failure.message : "Could not generate the payment QR.");
    } finally {
      if (pending.current === request) { pending.current = null; setPhase("ready"); }
    }
  }

  async function confirmOrder() {
    if (!order || pending.current || quoteNeedsRefresh || qrOpen) return;
    const pickupJobId = order.pickupJobId;
    const request = new AbortController();
    pending.current = request;
    setPhase("confirming");
    setError("");
    try {
      if (pickupJobId) {
        const response = await fetch("/api/owner/queue/action", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ jobId: pickupJobId, action: "collect" }), signal: request.signal,
        });
        if (!response.ok) throw new Error((await response.json().catch(() => null))?.error ?? "Could not confirm pickup.");
      } else {
        if (paymentMethod === "qrph") return;
        await sendPickupRequest("confirm", {
          jobCode: order.jobCode, qrToken: order.qrToken, paymentMethod,
          quotedShopId: order.quote?.shopId, quotedTotalCents: order.quote?.totalCents,
        }, request.signal);
      }
      if (pending.current !== request) return;
      setMessage(pickupJobId ? `${order.jobCode} marked collected.` : `Payment confirmed for ${order.jobCode}. The order is in the printing queue.`);
      if (!pickupJobId) {
        setQueueOrderCode(order.jobCode);
        setQueueRevision((revision) => revision + 1);
      }
      clearOrder();
    } catch (failure) {
      if (pending.current === request) {
        if (failure instanceof PickupRequestError && failure.code === "quote_changed") setQuoteNeedsRefresh(true);
        setError(failure instanceof Error ? failure.message : "Could not update the order.");
      }
    } finally {
      if (pending.current === request) {
        pending.current = null;
        setPhase("ready");
      }
    }
  }

  const confirmingPickup = Boolean(order?.pickupJobId);
  return (
    <div className="counter-workspace">
    <section className="scanner-panel">
      <CounterCamera paused={Boolean(order) || manual || phase !== "ready"} onRead={handleCameraRead} />
      <Card className="scanner-card scanner-confirm">
        <CardHeader className="scanner-card-header">
          <div>
            <CardTitle className="scanner-card-title"><WalletCards /> {confirmingPickup ? "Confirm pickup" : "Counter orders"}</CardTitle>
            <CardDescription>{confirmingPickup ? "Mark the order collected after handing over the prints." : "Scan an order QR to confirm payment or pickup."}</CardDescription>
          </div>
        </CardHeader>
        <CardContent className="scanner-payment-content">
          {phase === "lookup" && <p role="status">Looking up the order…</p>}
          {order && <>
            <div className="scanner-order-summary" role="status">
              <div><span>Order</span><strong>{order.jobCode}</strong></div>
              {confirmingPickup ? <div><strong>Ready for pickup</strong></div> : <div><span>Total due</span><strong>{currency.format(Number(order.total))}</strong></div>}
            </div>
            {order.quote && <>
              <p><strong>{order.shopName}</strong><br />
                {order.quote.paper_size} · {printColorLabels[order.quote.color_mode]} · {order.quote.orientation} · {order.quote.copies} {order.quote.copies === 1 ? "copy" : "copies"}
              </p>
              <ul className="scanner-quote-items" aria-label="Print charges">
                {order.quote.items.map(({ mode, quantity, unitPriceCents, subtotalCents }) => <li key={mode}>
                  <span>{printColorLabels[mode]} · {quantity} × {currency.format(unitPriceCents / 100)}</span>
                  <strong>{currency.format(subtotalCents / 100)}</strong>
                </li>)}
              </ul>
            </>}
            {!confirmingPickup && <>
              <label className="scanner-field">Payment method
                <select value={paymentMethod} disabled={phase !== "ready" || qrOpen} onChange={(event) => {
                  setPaymentMethod(event.target.value as PaymentMethod);
                  setPaymentQrUnavailable(false);
                }}>
                  <option value="cash">Cash</option>
                  {order.paymongoEnabled || qrOpen ? <option value="qrph">QR Ph · GCash and banking apps</option> : <option value="gcash">GCash · manual</option>}
                </select>
              </label>
              {paymentMethod === "gcash" && <div className="counter-payment-qr">
                {!paymentQrUnavailable ? <>
                  <Image unoptimized src="/api/owner/payments/qr" alt="Scan the shop's GCash payment QR" width={220} height={220} className="shop-payment-qr-image" onError={() => setPaymentQrUnavailable(true)} />
                </> : <p role="status">The shop&apos;s payment QR is unavailable. Use the shop&apos;s existing payment QR or choose Cash.</p>}
              </div>}
              {paymentMethod === "qrph" && <div className="counter-payment-qr">
                {qrPayment?.testMode && <p role="status">PayMongo test mode</p>}
                {qrPayment?.state === "review" && <p role="alert">Payment received. Ask the shop owner to check this order before printing.</p>}
                {qrPayment?.image && <>
                  <Image unoptimized src={qrPayment.image} alt="Scan to pay for this order" width={240} height={240} className="shop-payment-qr-image" />
                  <p>Scan with GCash or another QR Ph app. QPrint updates the order when PayMongo confirms payment.</p>
                </>}
                {qrPayment?.state === "pending" && !qrPayment.image && <p role="status">Checking the payment with PayMongo.</p>}
                {qrPayment?.state === "expired" && <p role="status">This QR expired. Generate a new QR if the customer still needs to pay.</p>}
                {qrError && <p className="scanner-error" role="status">{qrError}</p>}
              </div>}
            </>}
            {phase === "ready" && !confirmingPickup && !qrOpen && paymentMethod !== "qrph" && <QuoteTimeout key={`${order.jobCode}-${paymentMethod}`}
              waitMs={paymentMethod === "gcash" ? gcashIdleMs : quoteIdleMs} onExpire={expireQuote} />}
            <div className="scanner-button-row">
              {paymentMethod === "qrph" && !confirmingPickup ? !qrOpen &&
                <Button type="button" disabled={phase !== "ready" || quoteNeedsRefresh} onClick={() => void generateQr()}>
                  {phase === "confirming" ? "Generating QR." : "Generate payment QR"}
                </Button> :
                <Button type="button" disabled={phase !== "ready" || quoteNeedsRefresh || qrOpen} onClick={() => void confirmOrder()}>
                  <CheckCircle2 /> {phase === "confirming" ? "Saving." : confirmingPickup ? "Mark collected" : "Confirm payment"}
                </Button>}
              {order.quote && !qrOpen && <Button type="button" variant="outline" disabled={phase !== "ready"}
                onClick={() => void findOrder({ jobCode: order.jobCode, qrToken: order.qrToken }, true)}>Refresh price</Button>}
              <Button type="button" variant="outline" disabled={phase !== "ready"} onClick={clearOrder}>Clear order</Button>
            </div>
          </>}
          {!order && <>
            <div className="scanner-button-row">
              <label className="scanner-upload-button"><ImagePlus /> Upload QR image
                <input type="file" accept="image/*" disabled={phase !== "ready"} onChange={(event) => {
                  const file = event.target.files?.[0];
                  event.target.value = "";
                  if (file) void findOrder(file);
                }} />
              </label>
              <Button type="button" variant="outline" disabled={phase !== "ready"} aria-expanded={manual} onClick={() => { setManual(!manual); setError(""); }}>
                {manual ? "Return to camera scanning" : "Enter QR details"}
              </Button>
            </div>
            {manual && <form className="scanner-payment-content" onSubmit={(event) => { event.preventDefault(); void findOrder({ jobCode, qrToken }); }}>
              <div className="scanner-fields scanner-manual-fields">
                <label className="scanner-field">Job code<input required value={jobCode} disabled={phase !== "ready"} onChange={(event) => setJobCode(event.target.value)} placeholder="QP-..." /></label>
                <label className="scanner-field">QR token<input required value={qrToken} disabled={phase !== "ready"} onChange={(event) => setQrToken(event.target.value)} /></label>
              </div>
              <div className="scanner-button-row">
                <Button type="submit" disabled={phase !== "ready" || !jobCode.trim() || !qrToken.trim()}>Find order</Button>
              </div>
            </form>}
          </>}
          {error && <p className="scanner-error" role="alert">{error}</p>}
          {message && <div className="queue-payment-result">
            <p className="scanner-success" role="status">{message}</p>
            {queueOrderCode && <a href={`#print-order-${queueOrderCode}`} className="print-lane-download">View this order in the queue</a>}
          </div>}
        </CardContent>
      </Card>
    </section>
    <QueueList initialQueue={initialQueue} refreshKey={queueRevision} pendingOrder={confirmingPickup ? null : order} counter />
    </div>
  );
}
