import { NextResponse } from "next/server";
import type { RowDataPacket } from "mysql2";
import { shopBrands } from "@/lib/shop-storefront-data";
import { db } from "@/lib/db";
import { customerQueueProgress } from "@/lib/customer-queue";
import { matchesToken, readTrackingLink, trackingExpiry } from "@/lib/pickup-order";
import { effectivePrintState, type DispatchRow } from "@/lib/print-dispatch";
import { trackedFiles, type TrackedDocument, type TrackedSettings } from "@/lib/tracked-files";
import type { TrackedOrder } from "@/lib/order-tracking";
import { reusableDocuments } from "@/lib/reprint-documents";
import { pickupPushPublicKey } from "@/lib/pickup-web-push";
import { blocksManualPayment, readPaymongoAttempt } from "@/lib/paymongo-orders";
import type { ManualQrPayment } from "@/lib/pickup-order";

const noStore = { "Cache-Control": "private, no-store" };
export async function POST(request: Request) {
  const pickup = readTrackingLink(await request.json().catch(() => null));
  if (!pickup) {
    return NextResponse.json({ error: "This order link is invalid or expired." }, { status: 404, headers: noStore });
  }
  try {
    const [rows] = await db.query<(RowDataPacket & {
      id: number; job_code: string; shop_id: number | null; shop_name: string | null; contact_number: string | null; qr_token_hash: string; status: string; print_type: "standard" | "priority";
      expires_at: Date | null; created_at: Date; total_price: string; paid_at: Date | null;
      manual_qr_payment?: ManualQrPayment | null; priority_fee: string;
    })[]>(`SELECT j.*, s.shop_name, s.contact_number
      FROM print_jobs j LEFT JOIN shops s ON s.id = j.shop_id WHERE j.job_code = ? LIMIT 1`, [pickup.jobCode]);
    const order = rows[0];
    const now = Date.now();
    if (!order || !matchesToken(pickup.qrToken, order.qr_token_hash) || trackingExpiry(order).getTime() <= now) {
      return NextResponse.json({ error: "This order link is invalid or expired." }, { status: 404, headers: noStore });
    }
    let status = order.status === "awaiting_payment" && order.expires_at && order.expires_at.getTime() <= now ? "expired" : order.status;
    let notice: string | null = null;
    if (status === "queued" || status === "printing") {
      try {
        const [[attempt]] = await db.query<DispatchRow[]>("SELECT * FROM shop_print_dispatches WHERE job_id = ?", [order.id]);
        if (attempt?.held_ms) {
          status = "on_hold";
          notice = "The shop is checking your print order.";
        } else if (attempt && ["failed", "review"].includes(effectivePrintState(attempt))) {
          status = "on_hold";
          notice = "The shop needs to check this print job.";
        }
      } catch (failure) {
        if ((failure as { code?: string }).code !== "ER_NO_SUCH_TABLE") throw failure;
      }
    }
    let ordersAhead: number | null = null;
    let progress: TrackedOrder["progress"] = null;
    if ((status === "queued" || status === "printing") && order.shop_id !== null && !notice) {
      const live = await customerQueueProgress(order.shop_id, order.id).catch(() => null);
      if (live) {
        status = live.status;
        ordersAhead = live.ordersAhead;
        progress = live.progress;
        notice = live.notice ?? null;
      }
    }
    const reuse = status === "completed" ? await reusableDocuments(db, order.id).catch((failure: { code?: string }) => {
      if (failure.code === "ER_BAD_FIELD_ERROR") return null;
      throw failure;
    }) : null;
    const awaiting = order.status === "awaiting_payment";
    const attempt = awaiting ? await readPaymongoAttempt(db, order.id) : null;
    const payment = attempt && blocksManualPayment(attempt)
      ? { method: "QR Ph", totalCents: attempt.amount_cents, review: attempt.state === "review" }
      : awaiting && order.manual_qr_payment ? { method: "GCash", totalCents: order.manual_qr_payment.totalCents, review: false } : null;
    const editable = status === "awaiting_payment" && order.shop_id === null && !payment;
    let receipt: TrackedOrder["receipt"] = null;
    if (order.paid_at) {
      const [[paid]] = await db.query<(RowDataPacket & { payment_method: string; amount: string; receipt_number: string | null })[]>(
        `SELECT p.payment_method, p.amount, t.receipt_number FROM payments p
         LEFT JOIN transactions t ON t.job_id = p.job_id
         WHERE p.job_id = ? AND p.payment_status = 'paid' ORDER BY p.id DESC LIMIT 1`, [order.id]);
      if (paid) receipt = { method: paid.payment_method, number: paid.receipt_number, total: paid.amount,
        paidAt: order.paid_at.toISOString(), priorityFee: order.priority_fee };
    }
    const [documents] = await db.query<(RowDataPacket & TrackedDocument)[]>(
      `SELECT id, original_filename, page_count, page_ranges,
        (deleted_at IS NULL AND (expires_at IS NULL OR expires_at > ?)) AS available
        FROM documents WHERE job_id = ? ORDER BY id`, [new Date(now), order.id]);
    const [[settings]] = await db.query<(RowDataPacket & TrackedSettings)[]>(
      "SELECT paper_size, orientation, copies, color_mode, paper_runs FROM print_settings WHERE job_id = ?", [order.id]);
    const files = trackedFiles(documents, settings);
    if (["queued", "printing"].includes(status) && (!files.length || files.length < documents.length)) {
      status = "on_hold";
      notice = "The files are no longer available. Contact the shop about this paid order.";
      ordersAhead = null;
      progress = null;
    }
    return NextResponse.json({
      brand: order.shop_id ? (await shopBrands([order.shop_id])).get(order.shop_id) : undefined,
      shopContact: order.contact_number,
      payment, receipt,
      jobCode: order.job_code, shopName: order.shop_name, total: order.shop_name === null ? null : order.total_price,
      status, notice, editable, ordersAhead, progress, files, priority: order.print_type === "priority", reprintUntil: reuse?.expiresAt.toISOString() ?? null,
      expiresAt: order.expires_at?.toISOString() ?? null,
      pickupAlertKey: ["awaiting_payment", "paid", "queued", "preparing_print", "printing", "checking_output", "on_hold"].includes(status) ? pickupPushPublicKey() : null,
      trackingExpiresAt: trackingExpiry(order).toISOString(),
    } satisfies TrackedOrder, { headers: noStore });
  } catch (failure) {
    console.error("Could not load order tracking", failure);
    return NextResponse.json({ error: "Could not load the order. Try again shortly." }, { status: 503, headers: noStore });
  }
}
