import { NextResponse } from "next/server";
import type { RowDataPacket } from "mysql2";
import { db } from "@/lib/db";
import { customerQueueProgress } from "@/lib/customer-queue";
import { matchesToken, readTrackingLink, trackingExpiry } from "@/lib/pickup-order";
import { effectivePrintState, type DispatchRow } from "@/lib/print-dispatch";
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
      id: number; job_code: string; shop_id: number | null; shop_name: string | null; qr_token_hash: string; status: string; print_type: "standard" | "priority";
      expires_at: Date | null; created_at: Date; total_price: string; paid_at: Date | null;
      manual_qr_payment?: ManualQrPayment | null;
    })[]>(`SELECT j.*, s.shop_name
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
          notice = "The shop needs to check this print job.";
        }
      } catch (failure) {
        if ((failure as { code?: string }).code !== "ER_NO_SUCH_TABLE") throw failure;
      }
    }
    let ordersAhead: number | null = null;
    if (status === "queued" && order.shop_id !== null && !notice) {
      const progress = await customerQueueProgress(order.shop_id, order.id).catch(() => null);
      if (progress?.printing) status = "printing";
      else ordersAhead = progress?.ordersAhead ?? null;
    }
    const reuse = status === "completed" ? await reusableDocuments(db, order.id).catch((failure: { code?: string }) => {
      if (failure.code === "ER_BAD_FIELD_ERROR") return null;
      throw failure;
    }) : null;
    const editable = status === "awaiting_payment" && order.shop_id === null && !order.manual_qr_payment
      && !blocksManualPayment(await readPaymongoAttempt(db, order.id));
    return NextResponse.json({
      jobCode: order.job_code, shopName: order.shop_name, total: order.shop_name === null ? null : order.total_price,
      status, notice, editable, ordersAhead, priority: order.print_type === "priority", reprintUntil: reuse?.expiresAt.toISOString() ?? null,
      expiresAt: order.expires_at?.toISOString() ?? null,
      pickupAlertKey: ["awaiting_payment", "paid", "queued", "printing", "on_hold"].includes(status) ? pickupPushPublicKey() : null,
      trackingExpiresAt: trackingExpiry(order).toISOString(),
    }, { headers: noStore });
  } catch (failure) {
    console.error("Could not load order tracking", failure);
    return NextResponse.json({ error: "Could not load the order. Try again shortly." }, { status: 503, headers: noStore });
  }
}
