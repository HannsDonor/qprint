"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { formatExpiryCountdown } from "@/lib/expiry-countdown";
import ReprintPagesForm from "@/components/reprint-pages-form";

type Order = {
  id: number; job_code: string; status: string;
  document_name: string | null; payment_status: string | null; created_at: string;
  totalPrice: number; expires_at: string | null;
  retainedFiles: { id: number; name: string }[];
  mixedPaper: number;
};

function money(amount: number) {
  return new Intl.NumberFormat("en-PH", { style: "currency", currency: "PHP" }).format(amount);
}

function titleStatus(status: string) {
  if (status === "completed") return "Collected";
  return status.replaceAll("_", " ").replace(/\b\w/g, (letter) => letter.toUpperCase());
}

export default function OrdersList({ initialOrders, manualGcash }: { initialOrders: Order[]; manualGcash: boolean }) {
  const [orders, setOrders] = useState(initialOrders);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [now, setNow] = useState(0);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  function countdown(expiresAt: string | null) {
    if (!expiresAt) return "No expiry";
    if (!now) return "…";
    const seconds = Math.max(0, Math.ceil((new Date(expiresAt).getTime() - now) / 1000));
    return formatExpiryCountdown(seconds);
  }

  async function updatePayment(order: Order, status: "paid" | "failed", paymentMethod?: "cash" | "gcash") {
    if (busyId !== null) return;
    const method = paymentMethod === "gcash" ? "GCash" : "cash";
    if (status === "paid" && !window.confirm(`Confirm ${money(order.totalPrice)} received in ${method} for ${order.job_code}? This adds the order to the printing queue.`)) return;
    const jobId = order.id;
    setBusyId(jobId);
    setError("");
    setNotice("");
    try {
      const response = await fetch("/api/owner/orders/payment", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ jobId, status, paymentMethod, cashReceived: status === "paid" && paymentMethod === "cash" }),
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error ?? "Could not update payment status.");
      setOrders((current) => current.map((order) => order.id === jobId
        ? { ...order, payment_status: status, status: status === "paid" ? "queued" : "failed" }
        : order));
      if (status === "paid") setNotice(`${order.job_code} is paid and in the printing queue.`);
    } catch (updateError) {
      setError(updateError instanceof Error ? updateError.message : "Could not update payment status.");
    } finally {
      setBusyId(null);
    }
  }

  async function markCollected(order: Order) {
    if (busyId !== null || !window.confirm(`Confirm that the customer has collected ${order.job_code}?`)) return;
    setBusyId(order.id);
    setError("");
    setNotice("");
    try {
      const response = await fetch("/api/owner/queue/action", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ jobId: order.id, action: "collect" }),
      });
      if (!response.ok) throw new Error((await response.json().catch(() => null))?.error ?? "Could not confirm pickup.");
      setOrders((current) => current.map((item) => item.id === order.id
        ? { ...item, status: "completed", document_name: null, retainedFiles: [] } : item));
      setNotice(`${order.job_code} marked collected.`);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Could not confirm pickup.");
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div>
      {error && <p className="inline-error" role="alert">{error}</p>}
      {notice && <p className="scanner-success" role="status">{notice}</p>}
      <div className="owner-table-wrap">
        <table className="owner-table orders-table">
          <thead>
            <tr><th>Order</th><th>Document</th><th>Status</th><th>Payment</th><th>Amount</th><th>Payment deadline</th><th>Action</th></tr>
          </thead>
          <tbody>
            {orders.map((order) => {
              const awaitingPayment = order.status === "awaiting_payment";
              const expired = awaitingPayment && order.expires_at !== null && new Date(order.expires_at).getTime() <= now;
              const inQueue = order.status === "queued" || order.status === "printing";
              return (
                <tr key={order.id}>
                  <td><strong className="job-code">{order.job_code}</strong></td>
                  <td>
                    <span className="document-cell"><span>PDF</span>{order.document_name ?? "Document"}</span>
                    {order.retainedFiles.length > 0 && <details>
                      <summary>Download PDFs</summary>
                      <ul className="print-lane-files">{order.retainedFiles.map((file) => <li key={file.id}>
                        <a className="print-lane-download" href={`/api/owner/queue/file?id=${file.id}`} download>{file.name}</a>
                      </li>)}</ul>
                    </details>}
                  </td>
                  <td><span className={`job-status ${order.status.replaceAll("_", "-")}`}>{titleStatus(order.status)}</span></td>
                  <td>{order.payment_status ? titleStatus(order.payment_status) : "Pending"}</td>
                  <td><strong>{money(order.totalPrice)}</strong></td>
                  <td><span className={`order-countdown ${expired ? "expired" : ""}`}>{awaitingPayment ? (expired ? "Expired" : countdown(order.expires_at)) : "—"}</span></td>
                  <td>
                    {awaitingPayment && order.payment_status === "pending" && !expired && <div className="payment-actions">
                      <button type="button" disabled={busyId !== null} onClick={() => void updatePayment(order, "paid", "cash")}>Cash paid</button>
                      {manualGcash && <button type="button" disabled={busyId !== null} onClick={() => void updatePayment(order, "paid", "gcash")}>GCash paid</button>}
                      <button type="button" className="payment-fail-button" disabled={busyId !== null} onClick={() => void updatePayment(order, "failed")}>Mark failed</button>
                    </div>}
                    {inQueue && <Link className="owner-secondary-link" href={`/owner/queue#print-order-${encodeURIComponent(order.job_code)}`}>View in queue</Link>}
                    {order.status === "ready_for_pickup" && <div className="payment-actions">
                      <button type="button" disabled={busyId !== null} onClick={() => void markCollected(order)}>Mark collected</button>
                      {!order.mixedPaper && order.retainedFiles.length > 0 && <ReprintPagesForm jobId={order.id} disabled={busyId !== null} onChange={() => {
                        setOrders((current) => current.map((item) => item.id === order.id ? { ...item, status: "queued" } : item));
                        setNotice("Replacement pages sent to the print queue.");
                      }} />}
                    </div>}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
