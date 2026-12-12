import { useEffect, useState } from "react";
import { CheckCircle2, Download } from "lucide-react";
import { QRCodeSVG } from "qrcode.react";
import { expirySecondsLeft, formatExpiryCountdown } from "@/lib/expiry-countdown";
import type { TrackedOrder } from "@/lib/order-tracking";

const money = new Intl.NumberFormat("en-PH", { style: "currency", currency: "PHP" });
const phTime = new Intl.DateTimeFormat("en-PH", { timeZone: "Asia/Manila", dateStyle: "medium", timeStyle: "short" });

function download(file: string, url: string) {
  const link = document.createElement("a");
  link.download = file;
  link.href = url;
  link.click();
}

function saveQr(jobCode: string) {
  const svg = document.getElementById("pickup-qr");
  if (!svg) return;
  const image = new Image();
  image.onload = () => {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 736;
    canvas.getContext("2d")?.drawImage(image, 0, 0, 736, 736);
    download(jobCode + ".png", canvas.toDataURL());
  };
  const source = svg.cloneNode(true) as SVGSVGElement;
  source.setAttribute("width", "736");
  source.setAttribute("height", "736");
  image.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(new XMLSerializer().serializeToString(source));
}

type CodeOrder = Pick<TrackedOrder, "jobCode" | "expiresAt" | "status" | "payment" | "total" | "priority">;

export default function OrderCode({ order, token, estimate, stale }: {
  order: CodeOrder; token: string; estimate?: string; stale: boolean;
}) {
  const ready = order.status === "ready_for_pickup";
  const { payment, expiresAt } = order;
  const counting = !ready && !payment;
  const [left, setLeft] = useState(() => expiresAt ? expirySecondsLeft(expiresAt) : null);
  useEffect(() => {
    if (!expiresAt || !counting) return;
    const timer = window.setInterval(() => setLeft(expirySecondsLeft(expiresAt)), 1000);
    return () => window.clearInterval(timer);
  }, [expiresAt, counting]);

  const qr = <QRCodeSVG id="pickup-qr" title="Order QR" value={JSON.stringify({ jobCode: order.jobCode, qrToken: token })} size={184} level="H" marginSize={4} />;
  if (payment) return <div className="track-payment-pending">
    <strong>{money.format(payment.totalCents / 100)} via {payment.method}</strong>
    <p>{payment.review || stale ? "Ask staff to verify the payment." : "Use the shop’s payment QR at the counter. Wait here for confirmation after paying."} If you already paid, do not pay again.</p>
    <details><summary>Show order QR for staff to rescan</summary>{qr}</details>
  </div>;
  if (!ready && left === 0) return <p role="status">Payment window closed. Checking the latest status…</p>;
  return <div className="track-qr">
    {qr}
    <div className="track-qr-copy">
      <strong>{ready ? "Show this QR to receive your prints" : "Show this order QR to staff"}</strong>
      {ready && <p>Already paid · No payment needed</p>}
      {stale ? <p>Check with staff before paying. Live updates are unavailable.</p> : !ready && <>
        <p>{order.total !== null ? `${money.format(Number(order.total))} due at the counter.`
          : order.priority ? "Use any QPrint shop offering priority printing." : "Use any participating QPrint shop."} Staff will confirm the total before you pay.</p>
        {!order.total && estimate && <small>{estimate} · Prices vary by shop.</small>}
        <p>Pay at the counter. Track your prints here automatically.</p>
        {expiresAt && left !== null && <small className={left < 300 ? "track-warning" : ""}>Pay by {phTime.format(new Date(expiresAt))} PH · {formatExpiryCountdown(left)} left</small>}
      </>}
      <button type="button" className="flow-button" onClick={() => saveQr(order.jobCode)}><Download size={16} /> Save QR code</button>
    </div>
  </div>;
}

export function PaymentReceipt({ order, receipt }: { order: TrackedOrder; receipt: NonNullable<TrackedOrder["receipt"]> }) {
  const method = receipt.method === "qrph" ? "QR Ph" : receipt.method === "gcash" ? "GCash" : receipt.method === "cash" ? "Cash" : receipt.method;
  const rows = [
    ["Amount paid", money.format(Number(receipt.total))],
    ...(Number(receipt.priorityFee) > 0 ? [["Includes priority fee", money.format(Number(receipt.priorityFee))]] : []),
    ["Payment method", method],
    ["Paid on", phTime.format(new Date(receipt.paidAt)) + " PH"],
    ...(receipt.number ? [["Receipt no.", receipt.number]] : []),
  ];
  function saveReceipt() {
    const content = ["QPrint payment receipt", order.shopName, order.jobCode, ...rows.map(row => row.join("   "))].join("\n");
    download(order.jobCode + "-receipt.txt", "data:text/plain;charset=utf-8," + encodeURIComponent(content));
  }
  return <section className="track-receipt">
    <h2><CheckCircle2 size={19} aria-hidden="true" /> Payment receipt</h2>
    <dl>{rows.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
    <button type="button" className="flow-button" onClick={saveReceipt}><Download size={16} /> Save receipt</button>
  </section>;
}
