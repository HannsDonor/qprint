import "server-only";
import type { PoolConnection, RowDataPacket } from "mysql2/promise";
import { retainDocumentsForPrinting } from "@/lib/document-cleanup";
import { printColorLabels } from "@/lib/print-colors";
import { printAmount, type quotePrintOrder } from "@/lib/print-quote";

export type PaymentQuote = Awaited<ReturnType<typeof quotePrintOrder>>;
export class PaymentQueueError extends Error {}

// The caller locks the order and commits payment, queue entry, and accounting together.
export async function queuePayment(connection: PoolConnection, {
  jobId, shopId, quote, total, method, confirmedBy, reference, expiresAt,
}: {
  jobId: number; shopId: number; quote: PaymentQuote | null; total: string;
  method: "gcash" | "cash" | "qrph"; confirmedBy: number | null; reference: string | null; expiresAt?: Date | null;
}) {
  const [[existing]] = quote ? [[]] : await connection.query<(RowDataPacket & { id: number; payment_status: string; amount: string })[]>(`SELECT id, payment_status, amount
    FROM payments WHERE job_id = ? ORDER BY id LIMIT 1 FOR UPDATE`, [jobId]);
  if (!quote && (!existing || existing.payment_status !== "pending" || Number(existing.amount) !== Number(total))) {
    throw new PaymentQueueError("The order payment record changed. Check it before confirming payment.");
  }
  const now = await retainDocumentsForPrinting(connection, jobId);
  if (expiresAt && expiresAt <= now) throw new PaymentQueueError("This print order has expired.");
  if (quote) {
    for (const item of quote.items) {
      await connection.execute(`INSERT INTO print_job_items (job_id, service_id, service_price_id, service_name, option_name, quantity, unit_price, subtotal)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)`, [jobId, item.price.service_id, item.price.price_id, item.price.service_name,
        item.paper ? `${item.paper} · ${printColorLabels[item.mode]}` : printColorLabels[item.mode],
        item.quantity, printAmount(item.unitPriceCents), printAmount(item.subtotalCents)]);
    }
    await connection.execute(`INSERT INTO payments (job_id, amount, payment_method, payment_status, paid_at, confirmed_by, reference_number)
      VALUES (?, ?, ?, 'paid', ?, ?, ?)`, [jobId, total, method, now, confirmedBy, reference]);
    const priorityFeeCents = quote.priorityFeeCents ?? 0;
    await connection.execute("UPDATE print_jobs SET shop_id = ?, base_price = ?, priority_fee = ?, total_price = ? WHERE id = ?",
      [shopId, printAmount(quote.totalCents - priorityFeeCents), printAmount(priorityFeeCents), total, jobId]);
  } else {
    await connection.execute(`UPDATE payments SET payment_status = 'paid', payment_method = ?, paid_at = ?, confirmed_by = ?, reference_number = COALESCE(?, reference_number)
      WHERE id = ?`, [method, now, confirmedBy, reference, existing.id]);
  }
  await connection.execute("UPDATE print_jobs SET status = 'queued', paid_at = ?, queued_at = ? WHERE id = ?", [now, now, jobId]);
  const receipt = `QP-${jobId}-${now.getTime().toString(36).toUpperCase()}`;
  await connection.execute(`INSERT INTO transactions (job_id, shop_id, receipt_number, subtotal, priority_fee, total_amount)
    SELECT id, shop_id, ?, base_price, priority_fee, total_price FROM print_jobs WHERE id = ?`, [receipt, jobId]);
  const label = method === "qrph" ? "PayMongo QR Ph" : method.toUpperCase();
  await connection.execute(`INSERT INTO job_status_history (job_id, previous_status, new_status, changed_by, remarks)
    VALUES (?, 'awaiting_payment', 'queued', ?, ?)`, [jobId, confirmedBy, `${label} payment confirmed; job entered the paid queue.`]);
  return receipt;
}
