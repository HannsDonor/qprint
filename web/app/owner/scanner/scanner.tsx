"use client";

import Image from "next/image";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { ArrowRight, Banknote, CheckCircle2, ImagePlus, QrCode, SlidersHorizontal, WalletCards, X } from "lucide-react";
import { cashChange, cashInCents } from "@/lib/counter-cash";
import "./counter-checkout.css";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import type { counterPaymongoPayment } from "@/lib/paymongo-orders";
import { printColorLabels, type PrintColor, type PrintColorMode } from "@/lib/print-colors";
import { supportsPrintColor } from "@/lib/print-rates";
import { printPaperSizes } from "@/lib/print-pdf";
import type { PrintPreset } from "@/lib/print-presets";
import type { PrintSettingsEditorData } from "@/lib/order-print-settings";
import type { OwnerSession } from "@/lib/session";
import { useCounterCamera } from "./counter-camera";
import { readPickupQr, scannerMode } from "./scanner-mode";
import PaymentDialog from "./payment-dialog";
import { readQrImage } from "./scan-qr";
import type { CounterOrder, PrintQueueData } from "@/lib/print-queue";
import QueueList from "../queue/queue-list";

type Pickup = { jobCode: string; qrToken: string };
type PrintQuote = {
  shopId: number; totalCents: number; revision: string; paper_size: string; color_mode: PrintColorMode; copies: number; orientation: string;
  paper_sizes?: string[]; per_file_settings?: boolean;
  items: { mode: PrintColor; paper?: string; quantity: number; unitPriceCents: number; subtotalCents: number }[];
};
type ScannedOrder = Pickup & {
  total: string | null; shopId: number; pickupJobId: number | null; quote: PrintQuote | null; paymongoEnabled: boolean;
  priority: boolean; priorityFeeCents: number;
  settings: PrintSettingsEditorData["settings"] | null; settingsRevision: string | null; presets: PrintPreset[];
  availableColors: PrintColor[];
  delay: string | null; hasPaymentQr: boolean; manualPaymentOpen: boolean; checkoutIssue: string | null;
};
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

async function sendPickupRequest(action: "lookup" | "confirm" | "manual-qr", body: Pickup & Record<string, unknown>, signal: AbortSignal) {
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

function displayedQuote(order: ScannedOrder) {
  return {
    quotedShopId: order.shopId,
    acceptedDelay: order.delay,
    quotedTotalCents: order.total === null ? undefined : Math.round(Number(order.total) * 100),
    quotedRevision: order.quote?.revision,
  };
}

async function sendQrPayment(action: "start" | "status", order: ScannedOrder, signal: AbortSignal) {
  const response = await fetch("/api/owner/payments/paymongo", {
    method: "POST", headers: { "Content-Type": "application/json" }, signal,
    body: JSON.stringify({ action, jobCode: order.jobCode, qrToken: order.qrToken, ...displayedQuote(order) }),
  });
  const result = await response.json().catch(() => null);
  if (!response.ok || !result) throw new PickupRequestError(result?.error ?? "Could not check the QR Ph payment.", result?.code);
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
    <p role="status">This quote closes in 20 seconds. Keep it open if the customer is still paying.</p>
    <Button type="button" variant="outline" onClick={() => { setWarning(false); setRevision((value) => value + 1); }}>Keep quote open</Button>
  </div> : null;
}

const ScannerContext = createContext<{
  control: ReactNode;
  panel: ReactNode;
  queueRevision: number;
  pendingOrder: CounterOrder | null;
  queueOrderCode: string;
} | null>(null);

export function ScannerProvider({ role, children }: { role: OwnerSession["role"]; children: ReactNode }) {
  const mode = scannerMode(usePathname(), role);
  if (mode === "off") return children;
  return <ShopScanner background={mode === "background"} counterOnly={role === "shop_counter"}>{children}</ShopScanner>;
}

export function ScannerToggle() {
  return useContext(ScannerContext)?.control;
}

export default function Scanner({ initialQueue }: { initialQueue?: PrintQueueData }) {
  const scanner = useContext(ScannerContext);
  if (!scanner) return null;
  if (!initialQueue) return scanner.panel;
  return <div className="counter-workspace">
    {scanner.panel}
    <QueueList initialQueue={initialQueue} refreshKey={scanner.queueRevision} pendingOrder={scanner.pendingOrder}
      paidOrderCode={scanner.queueOrderCode} counter />
  </div>;
}

function ScannerNotice({ text, href, action, onDismiss }: {
  text: string; href?: string; action: string; onDismiss: () => void;
}) {
  const [dismissed, setDismissed] = useState(false);
  const dismiss = useCallback(() => {
    setDismissed(true);
    onDismiss();
  }, [onDismiss]);
  useEffect(() => {
    const timer = window.setTimeout(dismiss, 8_000);
    return () => window.clearTimeout(timer);
  }, [dismiss]);
  if (dismissed) return null;
  return <aside className="scanner-notice" role="status">
    <div>{text}{href && <Link href={href} onClick={dismiss}>{action} <ArrowRight size={15} aria-hidden="true" /></Link>}</div>
    <button type="button" aria-label="Dismiss scanner notification" onClick={dismiss}><X size={18} /></button>
  </aside>;
}

function ShopScanner({ background, counterOnly, children }: { background: boolean; counterOnly: boolean; children: ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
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
  const [delayAccepted, setDelayAccepted] = useState(false);
  const [verified, setVerified] = useState(false);
  const [tender, setTender] = useState("");
  const [paymentQrUnavailable, setPaymentQrUnavailable] = useState(false);
  const [quoteNeedsRefresh, setQuoteNeedsRefresh] = useState(false);
  const [reviewingCash, setReviewingCash] = useState(false);
  const [qrPayment, setQrPayment] = useState<QrPayment | null>(null);
  const [qrError, setQrError] = useState("");
  const [preset, setPreset] = useState("");
  const pending = useRef<AbortController | null>(null);
  const cashHeading = useRef<HTMLParagraphElement>(null);

  useEffect(() => () => {
    pending.current?.abort();
    pending.current = null;
  }, []);

  useEffect(() => {
    if (background) return;
    return () => {
      setManual(false);
      setQrToken("");
      setJobCode("");
    };
  }, [background]);

  const dismissNotice = useCallback(() => {
    setMessage("");
    setQueueOrderCode("");
    setError("");
  }, []);

  const refreshOrders = useCallback(() => {
    if (pathname === "/owner" || pathname === "/owner/orders") router.refresh();
  }, [pathname, router]);

  const clearOrder = useCallback(() => {
    setOrder(null);
    setPaymentMethod("cash");
    setPaymentQrUnavailable(false);
    setQuoteNeedsRefresh(false);
    setReviewingCash(false);
    setQrPayment(null);
    setQrError("");
    setPreset("");
    setError("");
  }, []);

  useEffect(() => {
    if (reviewingCash) cashHeading.current?.focus();
  }, [reviewingCash]);

  const showInQueue = useCallback((code: string, status: string) => {
    clearOrder();
    setMessage(status);
    setQueueOrderCode(code);
    setQueueRevision((revision) => revision + 1);
    refreshOrders();
  }, [clearOrder, refreshOrders]);

  const expireQuote = useCallback(() => {
    if (pending.current) return;
    clearOrder();
    setMessage("The previous quote closed. Present an order QR to continue.");
  }, [clearOrder]);

  const findOrder = useCallback(async (input: Pickup | File, refresh = false, notice = "") => {
    if (pending.current) return;
    const request = new AbortController();
    pending.current = request;
    setPhase("lookup");
    setMessage("");
    setQueueOrderCode("");
    setError("");
    setReviewingCash(false);
    setDelayAccepted(false);
    setVerified(false);
    setPaymentQrUnavailable(false);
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
        showInQueue(result.jobCode, `${result.jobCode} is already paid.`);
        return;
      }
      if (result.collected) {
        clearOrder();
        setMessage(`${result.jobCode} is already complete.`);
        return;
      }
      setOrder({
        jobCode: result.jobCode, total: result.total, shopId: result.shopId,
        priority: result.priority, priorityFeeCents: result.priorityFeeCents,
        qrToken: pickup.qrToken, pickupJobId: result.pickupJobId, quote: result.quote, paymongoEnabled: result.paymongoEnabled,
        settings: result.settings, settingsRevision: result.settingsRevision, presets: result.presets, availableColors: result.availableColors,
        delay: result.delay, hasPaymentQr: result.hasPaymentQr, manualPaymentOpen: result.manualPaymentOpen, checkoutIssue: result.checkoutIssue,
      });
      setPreset("");
      setQuoteNeedsRefresh(false);
      setTender(result.total ?? "");
      setQrPayment(result.qrPayment);
      if (result.qrPayment) setPaymentMethod("qrph");
      else if (result.manualPaymentOpen) setPaymentMethod("gcash");
      if (notice) setMessage(notice);
      else if (refresh && !result.manualPaymentOpen && !result.qrPayment && !result.pickupJobId && !result.checkoutIssue) setMessage("Price updated.");
    } catch (failure) {
      if (pending.current === request) setError(failure instanceof Error ? failure.message : "Could not look up this order.");
    } finally {
      if (pending.current === request) {
        pending.current = null;
        setPhase("ready");
      }
    }
  }, [clearOrder, showInQueue]);

  const handleCameraRead = useCallback((value: string) => {
    const pickup = readPickupQr(value, background);
    if (pickup) {
      void findOrder(pickup);
      return;
    }
    if (background) return;
    if (/^[\w-]{43}$/.test(value)) {
      setQrToken(value);
      setError("This QR needs its job code. Select Enter QR details to look it up.");
      return;
    }
    setError("Use the order QR from your QPrint confirmation.");
  }, [background, findOrder]);

  const camera = useCounterCamera(Boolean(order) || (!background && manual) || phase !== "ready", handleCameraRead, (
    <label className="scanner-upload-button"><ImagePlus /> Upload QR image
      <input type="file" accept="image/*" disabled={phase !== "ready"} onChange={(event) => {
        const file = event.target.files?.[0];
        event.target.value = "";
        if (file) void findOrder(file);
      }} />
    </label>
  ));

  const qrOpen = qrPayment?.state === "pending" || qrPayment?.state === "review";
  const manualOpen = order?.manualPaymentOpen === true;
  const electronicMethod = (order?.paymongoEnabled || qrOpen) && !manualOpen ? "qrph" : "gcash";
  const canTakePayment = !!order && order.total !== null && !order.checkoutIssue && !quoteNeedsRefresh
    && (!order.delay || delayAccepted);
  const tenderedCents = cashInCents(tender);
  const change = cashChange(tenderedCents, Math.round(Number(order?.total) * 100));
  const printSettings = order?.quote ?? order?.settings;
  const currentColor = order?.settings?.color_mode;
  const selectedColor = currentColor && supportsPrintColor(order.availableColors, currentColor)
    ? currentColor === "mixed" ? "keep" : currentColor
    : "";

  const updateQrPayment = useCallback((result: QrPayment | null, jobCode: string) => {
    if (result?.state !== "paid") { setQrPayment(result); return; }
    showInQueue(jobCode, `${jobCode} · ${currency.format(result.totalCents / 100)} paid via QR Ph · Added to queue`);
  }, [showInQueue]);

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
    if (!order || pending.current || qrOpen || !canTakePayment) return;
    const request = new AbortController();
    pending.current = request;
    setPhase("confirming");
    setError("");
    try {
      const payment = await sendQrPayment("start", order, request.signal);
      if (pending.current === request) updateQrPayment(payment, order.jobCode);
    } catch (failure) {
      if (pending.current === request) {
        if (failure instanceof PickupRequestError && failure.code === "quote_changed") setQuoteNeedsRefresh(true);
        setError(failure instanceof Error ? failure.message : "Could not generate the payment QR.");
      }
    } finally {
      if (pending.current === request) { pending.current = null; setPhase("ready"); }
    }
  }

  async function confirmOrder() {
    if (!order || pending.current || quoteNeedsRefresh || qrOpen) return;
    const pickupJobId = order.pickupJobId;
    if (!pickupJobId && (!canTakePayment || paymentMethod === "qrph" || (paymentMethod === "gcash" && !manualOpen))) return;
    if (!pickupJobId && (paymentMethod === "cash" ? change === null : !verified)) return;
    if (!pickupJobId && paymentMethod === "cash" && !reviewingCash) {
      setMessage("");
      setReviewingCash(true);
      return;
    }
    const request = new AbortController();
    pending.current = request;
    setPhase("confirming");
    setError("");
    try {
      let receipt = "";
      if (pickupJobId) {
        const response = await fetch("/api/owner/queue/action", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ jobId: pickupJobId, action: "collect" }), signal: request.signal,
        });
        if (!response.ok) throw new Error((await response.json().catch(() => null))?.error ?? "Could not complete this order.");
      } else {
        if (paymentMethod === "qrph") return;
        const paid = await sendPickupRequest("confirm", {
          jobCode: order.jobCode, qrToken: order.qrToken, paymentMethod,
          ...displayedQuote(order), tenderedCents, verified, cashReceived: paymentMethod === "cash" && reviewingCash,
        }, request.signal);
        receipt = paid.receiptNumber;
      }
      if (pending.current !== request) return;
      if (pickupJobId) {
        clearOrder();
        setMessage(`${order.jobCode} completed. Customer received the prints.`);
        setQueueRevision(revision => revision + 1);
        refreshOrders();
      } else {
        const method = paymentMethod === "cash" ? "cash" : "GCash";
        const extra = method === "cash" ? ` · Change ${currency.format((change ?? 0) / 100)}` : "";
        showInQueue(order.jobCode, `${order.jobCode} · ${currency.format(Number(order.total))} paid via ${method}${extra} · Receipt ${receipt}`);
      }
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

  async function changeCounterOrder(action: "preset" | "counter" | "start" | "cancel", form?: FormData) {
    if (!order || pending.current || qrOpen) return;
    if (action === "start" && !canTakePayment) return;
    if (action === "cancel" && !window.confirm("Cancel this GCash payment? Check that no payment was received first.")) return;
    if (action === "preset" && !preset) return;
    if ((action === "preset" || action === "counter") && (!order.settingsRevision || manualOpen || quoteNeedsRefresh)) return;
    const request = new AbortController();
    pending.current = request;
    setPhase("confirming");
    setError("");
    let refresh = false;
    try {
      if (action === "preset" || action === "counter") {
        const response = await fetch("/api/orders/settings", {
          method: "POST", headers: { "Content-Type": "application/json" }, signal: request.signal,
          body: JSON.stringify({
            action, jobCode: order.jobCode, qrToken: order.qrToken, preset, revision: order.settingsRevision,
            paper: form?.get("paper") ?? order.settings?.paper_size, orientation: form?.get("orientation") ?? order.settings?.orientation, color: form?.get("color"),
          }),
        });
        if (!response.ok) {
          const error = await response.json().catch(() => null);
          throw new PickupRequestError(error?.error ?? "Could not apply the print preset.", response.status === 409 ? "quote_changed" : undefined);
        }
      } else {
        await sendPickupRequest("manual-qr", { jobCode: order.jobCode, qrToken: order.qrToken, action, ...displayedQuote(order) }, request.signal);
      }
      refresh = true;
    } catch (failure) {
      if (pending.current === request) {
        if (failure instanceof PickupRequestError && failure.code === "quote_changed") setQuoteNeedsRefresh(true);
        setError(failure instanceof Error ? failure.message : "Could not update the order.");
      }
    } finally {
      if (pending.current === request) {
        pending.current = null;
        setPhase("ready");
        if (refresh) {
          const notice = action === "preset" || action === "counter" ? "Print settings saved."
            : action === "cancel" ? "GCash payment canceled. Choose how the customer will pay." : "";
          void findOrder(order, true, notice);
        }
      }
    }
  }

  function saveCounterSettings(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void changeCounterOrder("counter", new FormData(event.currentTarget));
  }

  const confirmingPickup = Boolean(order?.pickupJobId);
  const panel = (
    <section className="scanner-panel">
      {queueOrderCode && message && <div className="queue-payment-result scanner-queue-result" key={queueOrderCode}>
        <p role="status"><CheckCircle2 size={18} aria-hidden="true" /> {message}</p>
        <a href={`${counterOnly ? "" : "/owner/queue"}#print-order-${queueOrderCode}`} className="print-lane-download">View in printing queue <ArrowRight size={16} aria-hidden="true" /></a>
      </div>}
      {!queueOrderCode && !order && message && <p className="scanner-success" role="status">{message}</p>}
      {!order && error && <p className="scanner-error" role="alert">{error}</p>}
      {camera.panel}
      <Card className="scanner-card scanner-confirm">
        <CardHeader className="scanner-card-header">
          <div>
            <CardTitle className="scanner-card-title"><WalletCards /> Enter an order manually</CardTitle>
            <CardDescription>Use the job code and QR token if scanning is unavailable.</CardDescription>
          </div>
        </CardHeader>
        <CardContent className="scanner-payment-content">
          {!order && phase === "lookup" && <p role="status">Looking up the order…</p>}
          {!order && <>
            <div className="scanner-button-row">
              <Button type="button" variant="outline" disabled={phase !== "ready"} aria-expanded={manual} onClick={() => { setManual(!manual); setError(""); }}>
                {manual ? "Hide QR details" : "Enter QR details"}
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
        </CardContent>
      </Card>
    </section>
  );
  const notice = phase === "lookup" ? "Looking up the order…" : error || message || camera.error;
  const queueLink = message && queueOrderCode ? `/owner/queue#print-order-${encodeURIComponent(queueOrderCode)}` : undefined;
  const scannerLink = error || (!message && camera.error) ? "/owner/scanner" : undefined;
  return <ScannerContext.Provider value={{
    control: camera.control, panel, queueRevision, pendingOrder: confirmingPickup ? null : order, queueOrderCode,
  }}>
    {children}
    {camera.decoder}
    {background && !order && notice && <ScannerNotice key={notice} text={notice} onDismiss={dismissNotice}
      href={queueLink || scannerLink} action={queueLink ? "View in queue" : "Open scanner"} />}
    {order && <PaymentDialog jobCode={order.jobCode} title={confirmingPickup ? "Complete order" : "Review payment"}
      busy={phase !== "ready"} onDismiss={() => { clearOrder(); setMessage(""); }}>
      {phase === "lookup" && <p role="status">Updating order…</p>}
      {confirmingPickup ? <p>Has the customer received their printed documents?</p> : order.total !== null && <dl className="daily-summary-payments scanner-payment-amount">
        <div className="daily-summary-total"><dt>Total due</dt><dd>{currency.format(Number(order.total))}</dd></div>
      </dl>}
      {order.priority && <p className="scanner-priority-label">Priority printing</p>}
      {printSettings && <p className="scanner-payment-print-spec">{printSettings.paper_sizes?.join(" / ") ?? printSettings.paper_size} · {printColorLabels[printSettings.color_mode]} · {printSettings.per_file_settings
        ? "Layout and copies by file" : `${printSettings.orientation} · ${printSettings.copies} ${printSettings.copies === 1 ? "copy" : "copies"}`}</p>}
      {order.delay && !order.checkoutIssue && !reviewingCash && <div className="counter-delay">
        <strong>{order.delay}</strong>
        <p>Check that the shop can print this job. Explain the wait before taking payment.</p>
        <button type="button" aria-pressed={delayAccepted} disabled={phase !== "ready" || reviewingCash}
          onClick={() => setDelayAccepted(!delayAccepted)}>{delayAccepted && <CheckCircle2 size={17} />} Customer agrees to wait</button>
      </div>}
      {order.checkoutIssue && <p className="scanner-error" role="status">{order.checkoutIssue}</p>}
      {order.quote && <>
        <ul className="scanner-quote-items" aria-label="Print charges">
          {order.quote.items.map(({ paper, mode, quantity, unitPriceCents, subtotalCents }) => <li key={`${paper ?? ""}-${mode}`}>
            <span>{paper && `${paper} · `}{printColorLabels[mode]} · {quantity} × {currency.format(unitPriceCents / 100)}</span>
            <strong>{currency.format(subtotalCents / 100)}</strong>
          </li>)}
          {order.priority && <li><span>Priority fee</span><strong>{currency.format(order.priorityFeeCents / 100)}</strong></li>}
        </ul>
      </>}
      {order.presets.length > 0 && !qrOpen && !manualOpen && !reviewingCash && <div className="scanner-button-row">
        <label className="scanner-field">Print preset
          <select value={preset} onChange={(event) => setPreset(event.target.value)} disabled={phase !== "ready"}>
            <option value="">Choose a preset</option>
            {order.presets.map((item) => <option key={item.name} value={item.name}>{item.name} · {item.paper}</option>)}
          </select>
        </label>
        <Button type="button" variant="outline" disabled={!preset || phase !== "ready" || quoteNeedsRefresh}
          onClick={() => void changeCounterOrder("preset")}>Apply preset</Button>
      </div>}
      {order.settings && !qrOpen && !manualOpen && !reviewingCash && <details className="scanner-payment-settings">
        <summary><SlidersHorizontal size={16} aria-hidden="true" /> Edit print settings</summary>
        <form key={order.settingsRevision + ":" + order.availableColors.join()} className="scanner-payment-content" onSubmit={saveCounterSettings}>
          <div className="scanner-fields">
            {order.settings.paper_sizes ? <p>Paper: {order.settings.paper_sizes.join(" / ")}</p> : <label className="scanner-field">Paper<select name="paper" defaultValue={order.settings.paper_size} disabled={phase !== "ready"}>
              {printPaperSizes.map((size) => <option key={size}>{size}</option>)}
            </select></label>}
            {order.settings.per_file_settings ? <p>Layout and copies use the settings saved for each file.</p> : <label className="scanner-field">Orientation<select name="orientation" defaultValue={order.settings.orientation} disabled={phase !== "ready"}>
              <option value="portrait">Portrait</option><option value="landscape">Landscape</option>
            </select></label>}
            <label className="scanner-field">Color<select name="color" required defaultValue={selectedColor} disabled={phase !== "ready"}>
              {!selectedColor && <option value="" disabled>Choose a printing option</option>}
              {selectedColor === "keep" && <option value="keep">Keep existing page colors</option>}
              {order.availableColors.map((color) => <option key={color} value={color}>{printColorLabels[color]}</option>)}
            </select></label>
          </div>
          <Button type="submit" variant="outline" disabled={phase !== "ready" || quoteNeedsRefresh || !order.availableColors.length}>Save print settings</Button>
        </form>
      </details>}
      {!confirmingPickup && !reviewingCash && !order.checkoutIssue && <>
        <fieldset className="scanner-payment-method" disabled={phase !== "ready" || qrOpen || manualOpen}>
          <legend>Payment method</legend>
          <div className="scanner-payment-choices">
            {([
              { method: "cash", label: "Cash", Icon: Banknote },
              { method: electronicMethod, label: electronicMethod === "qrph" ? "QR Ph" : "GCash", Icon: QrCode },
            ] as const).map(({ method, label, Icon }) => <label key={method}>
              <input className="sr-only" type="radio" name="counter-payment-method" value={method} checked={paymentMethod === method} onChange={() => {
                setPaymentMethod(method);
                setMessage("");
                setError("");
                setQrError("");
                setTender(order.total ?? "");
                setPaymentQrUnavailable(false);
                setReviewingCash(false);
              }} />
              <Icon size={20} aria-hidden="true" /><span>{label}<small>{method === "cash" ? "Count cash" : method === "qrph" ? "Auto-verified" : order.hasPaymentQr ? "Verify in app" : "Printed QR · Verify in app"}</small></span>
            </label>)}
          </div>
        </fieldset>
        {paymentMethod === "cash" && order.total !== null && <div className="counter-cash">
          <label className="scanner-field">Cash received (₱)
            <input inputMode="decimal" autoComplete="off" value={tender} disabled={phase !== "ready"}
              onFocus={event => event.target.select()} onChange={event => setTender(event.target.value)} />
          </label>
          <div aria-live="polite">Change<strong>{change === null ? "—" : currency.format(change / 100)}</strong></div>
          {change === null && <p role="status">{tenderedCents === null ? "Enter a valid cash amount." : "Cash is below the total due."}</p>}
        </div>}
        {paymentMethod === "gcash" && !manualOpen && <p className="counter-help">{order.hasPaymentQr
          ? "Show the shop’s GCash QR." : "Have the shop’s printed GCash QR ready."} Verify the transfer in the shop account before confirming.</p>}
        {paymentMethod === "qrph" && !qrOpen && <p className="counter-help">Generate a payment QR for this amount. PayMongo confirms the transfer automatically.</p>}
        {paymentMethod === "gcash" && manualOpen && <div className="counter-payment-qr">
          {!order.hasPaymentQr ? <p>Ask the customer to scan the shop’s printed GCash QR.</p> : !paymentQrUnavailable ? <>
            <Image unoptimized src="/api/owner/payments/qr" alt="Scan the shop's GCash payment QR" width={220} height={220} className="shop-payment-qr-image" onError={() => setPaymentQrUnavailable(true)} />
          </> : <p role="status">The saved QR is unavailable. Use the shop&apos;s printed GCash QR, or cancel this payment to use cash.</p>}
          <button type="button" className="counter-verify" aria-pressed={verified} disabled={phase !== "ready"} onClick={() => setVerified(!verified)}>{verified && <CheckCircle2 size={18} />} I verified {currency.format(Number(order.total))} in the shop’s GCash account</button>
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
      {phase === "ready" && !confirmingPickup && !qrOpen && !manualOpen && paymentMethod !== "qrph" && <QuoteTimeout key={`${order.jobCode}-${paymentMethod}`}
        waitMs={paymentMethod === "gcash" ? gcashIdleMs : quoteIdleMs} onExpire={expireQuote} />}
      {error && <p className="scanner-error" role="alert">{error}</p>}
      {message && <p className="scanner-success" role="status">{message}</p>}
      {reviewingCash && <div className="scanner-cash-review">
        <p ref={cashHeading} tabIndex={-1}>Received <strong>{currency.format((tenderedCents ?? 0) / 100)}</strong> in cash · Give <strong>{currency.format((change ?? 0) / 100)}</strong> change.</p>
        <div className="scanner-button-row">
          <Button className="scanner-payment-primary" type="button" disabled={phase !== "ready" || !canTakePayment} onClick={() => void confirmOrder()}>
            <CheckCircle2 /> {phase === "confirming" ? "Confirming…" : "Confirm cash payment"}
          </Button>
          <Button type="button" variant="outline" disabled={phase !== "ready"} onClick={() => setReviewingCash(false)}>Back</Button>
        </div>
      </div>}
      <div className="scanner-payment-actions">
        {!reviewingCash && !order.checkoutIssue && (paymentMethod === "qrph" && !confirmingPickup ? !qrOpen &&
          <Button className="scanner-payment-primary" type="button" disabled={phase !== "ready" || !canTakePayment} onClick={() => void generateQr()}>
            {phase === "confirming" ? "Generating QR." : "Generate payment QR"}
          </Button> :
          !confirmingPickup && paymentMethod === "gcash" && !manualOpen ?
            <Button className="scanner-payment-primary" type="button" disabled={phase !== "ready" || !canTakePayment} onClick={() => void changeCounterOrder("start")}>{order.hasPaymentQr ? "Show GCash QR" : "Use printed GCash QR"}</Button> :
          <Button className="scanner-payment-primary" type="button" disabled={phase !== "ready" || (!confirmingPickup && (!canTakePayment || (manualOpen ? !verified : change === null)))} onClick={() => void confirmOrder()}>
            <CheckCircle2 /> {phase === "confirming" ? "Saving." : confirmingPickup ? "Yes, customer received prints" : manualOpen ? "Confirm GCash received" : "Review cash payment"}
          </Button>)}
        {manualOpen && <Button type="button" variant="outline" disabled={phase !== "ready"}
          onClick={() => void changeCounterOrder("cancel")}>Cancel unpaid GCash</Button>}
        {!confirmingPickup && !qrOpen && !manualOpen && (!reviewingCash || quoteNeedsRefresh) && <Button className="scanner-payment-refresh" type="button" variant="ghost" disabled={phase !== "ready"}
          onClick={() => void findOrder({ jobCode: order.jobCode, qrToken: order.qrToken }, true)}>Refresh price</Button>}
      </div>
    </PaymentDialog>}
  </ScannerContext.Provider>;
}
