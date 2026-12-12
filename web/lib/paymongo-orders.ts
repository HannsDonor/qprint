import "server-only";
import type { Pool, RowDataPacket } from "mysql2/promise";
import { db } from "@/lib/db";
import { DocumentsUnavailableError } from "@/lib/document-cleanup";
import { attachPaymongoQr, createPaymongoIntent, paymongoMerchant, paymongoQrImage, paymongoQrSeconds, retrievePaymongoIntent } from "@/lib/paymongo";
import { findPickupOrder, paymentConfirmationError, type readPickupDetails } from "@/lib/pickup-order";
import { checkOrderBeforePayment, confirmPrinterDelay } from "@/lib/print-preflight";
import { printTransaction } from "@/lib/print-dispatch";
import { assertShopAcceptingOrders, printAmount, QuoteChangedError, quotePrintOrder } from "@/lib/print-quote";
import { PaymentQueueError, queuePayment, type PaymentQuote } from "@/lib/queue-payment";

type Attempt = RowDataPacket & {
  job_id: number; shop_id: number; intent_id: string; live_mode: number; amount_cents: number;
  quote_snapshot: PaymentQuote | null; state: "pending" | "expired" | "paid" | "review";
  qr_image: string | null; qr_expires_ms: number | null; checked_ms: number;
};
type Merchant = NonNullable<ReturnType<typeof paymongoMerchant>>;
const checkIntervalMs = 8_000;
const settlementHoldMs = 24 * 60 * 60_000;
export class PaymongoOrderError extends Error {}

export async function readPaymongoAttempt(connection: Pick<Pool, "query">, jobId: number) {
  try {
    const [[attempt]] = await connection.query<Attempt[]>("SELECT * FROM paymongo_qr_payments WHERE job_id = ?", [jobId]);
    return attempt ?? null;
  } catch (error) {
    if ((error as { code?: string }).code !== "ER_NO_SUCH_TABLE") throw error;
    return null;
  }
}

export function blocksManualPayment(attempt: Attempt | null) {
  return attempt?.state === "pending" || attempt?.state === "review";
}

export function counterPaymongoPayment(attempt: Attempt) {
  const expiresAt = attempt.qr_expires_ms;
  return {
    state: attempt.state, totalCents: attempt.amount_cents, testMode: !attempt.live_mode, expiresAt,
    image: attempt.state === "pending" && expiresAt && expiresAt > Date.now() ? attempt.qr_image : null,
  };
}

export async function reservePaymongoOrder({
  merchant, shopId, pickup, totalCents, quotedShopId, quotedRevision, acceptedDelay,
}: {
  merchant: Merchant; shopId: number; pickup: NonNullable<ReturnType<typeof readPickupDetails>>;
  totalCents: unknown; quotedShopId: unknown; quotedRevision: unknown; acceptedDelay?: unknown;
}) {
  return printTransaction(async (connection) => {
    const result = await findPickupOrder(connection, shopId, pickup, true);
    if (!result.order) throw new PaymongoOrderError(result.error);
    const job = result.order;
    const blocked = paymentConfirmationError(job);
    if (blocked) throw new PaymongoOrderError(blocked);
    if (job.manual_qr_payment) throw new PaymongoOrderError("This order has a GCash payment open.");
    const existing = await readPaymongoAttempt(connection, job.id);
    if (blocksManualPayment(existing)) {
      if (existing!.shop_id !== shopId) throw new PaymongoOrderError("This order has a QR Ph payment open at another shop.");
      return existing!;
    }
    if (job.expires_at && job.expires_at.getTime() <= Date.now() + (paymongoQrSeconds + 15) * 1000) {
      throw new PaymongoOrderError("This order expires too soon for QR Ph. Use cash or create a new order.");
    }
    const quote = job.shop_id === null ? await quotePrintOrder(connection, job.id, shopId, true) : null;
    if (!quote) await assertShopAcceptingOrders(connection, shopId, true);
    confirmPrinterDelay(await checkOrderBeforePayment(connection, job.id, shopId, quote?.settings), acceptedDelay);
    const amount = quote?.totalCents ?? Math.round(Number(job.total_price) * 100);
    if (quotedShopId !== shopId || totalCents !== amount || (quote && quotedRevision !== quote.revision)) throw new QuoteChangedError();
    if (amount < 100) throw new PaymongoOrderError("QR Ph requires a total of at least ₱1.00.");

    // Reserve the PDFs so a payment received near the order deadline can still be printed.
    const [documents] = await connection.query<(RowDataPacket & {
      deleted_at: Date | null; expires_at: Date | null; source_document_id?: number | null;
    })[]>(
      "SELECT * FROM documents WHERE job_id = ? FOR UPDATE", [job.id],
    );
    const now = new Date();
    if (!documents.length || documents.some((doc) => doc.deleted_at || (doc.expires_at && doc.expires_at <= now))) {
      throw new PaymongoOrderError("The order files have expired. Ask the customer to upload them again.");
    }
    if (!documents.some((doc) => doc.source_document_id)) {
      const holdUntil = new Date(now.getTime() + settlementHoldMs);
      await connection.execute("UPDATE documents SET expires_at = GREATEST(expires_at, ?) WHERE job_id = ?", [holdUntil, job.id]);
    }

    // An intent without an attached QR cannot be paid. Persist it before attaching a QR.
    const intent = await createPaymongoIntent(merchant, amount, job.job_code);
    const params = [shopId, intent.id, merchant.live, amount, quote ? JSON.stringify(quote) : null];
    await connection.execute(`INSERT INTO paymongo_qr_payments (job_id, shop_id, intent_id, live_mode, amount_cents, quote_snapshot)
      VALUES (?, ?, ?, ?, ?, ?) ON DUPLICATE KEY UPDATE shop_id = ?, intent_id = ?, live_mode = ?, amount_cents = ?,
      quote_snapshot = ?, state = 'pending', qr_image = NULL, qr_expires_ms = NULL, checked_ms = 0`, [job.id, ...params, ...params]);
    const attempt = await readPaymongoAttempt(connection, job.id);
    if (!attempt) throw new Error("Could not save the payment intent.");
    return attempt;
  });
}

export async function syncPaymongoOrder(jobId: number, shopId: number, merchant: Merchant, options: { intentId?: string; start?: boolean; force?: boolean } = {}) {
  return printTransaction(async (connection) => {
    const [[job]] = await connection.query<(RowDataPacket & { status: string; shop_id: number | null; expires_at: Date | null })[]>(
      "SELECT status, shop_id, expires_at FROM print_jobs WHERE id = ? FOR UPDATE", [jobId],
    );
    if (!job) return null;
    const attempt = await readPaymongoAttempt(connection, jobId);
    if (!attempt || attempt.shop_id !== shopId || (options.intentId && options.intentId !== attempt.intent_id)) return null;
    if (attempt.state !== "pending") return counterPaymongoPayment(attempt);
    if (Boolean(attempt.live_mode) !== merchant.live) throw new Error("The PayMongo account mode changed during payment.");
    if (!options.force && !options.start && Date.now() - attempt.checked_ms < checkIntervalMs) return counterPaymongoPayment(attempt);
    const intent = await retrievePaymongoIntent(merchant, attempt.intent_id);
    if (intent.id !== attempt.intent_id || intent.attributes.amount !== attempt.amount_cents
      || intent.attributes.currency !== "PHP" || intent.attributes.livemode !== merchant.live) {
      throw new Error("PayMongo returned unexpected intent details.");
    }

    const status = intent.attributes.status;
    if (status === "succeeded") {
      const payment = intent.attributes.payments?.find(({ id, attributes }) => /^pay_[\w-]{1,76}$/.test(id)
        && attributes.status === "paid" && attributes.amount === attempt.amount_cents && attributes.currency === "PHP");
      if (!payment) throw new Error("PayMongo has not supplied a matching paid payment.");
      let state: Attempt["state"] = "paid";
      try {
        if (job.status !== "awaiting_payment" || (job.shop_id !== null && job.shop_id !== shopId)) {
          throw new PaymentQueueError("The order changed while its QR Ph payment was pending.");
        }
        await queuePayment(connection, {
          jobId, shopId, quote: attempt.quote_snapshot, total: printAmount(attempt.amount_cents), method: "qrph",
          confirmedBy: null, reference: payment.id,
        });
      } catch (error) {
        if (!(error instanceof PaymentQueueError) && !(error instanceof DocumentsUnavailableError)) throw error;
        console.error("Paid PayMongo order needs attention", jobId, error.message);
        state = "review";
      }
      await connection.execute("UPDATE paymongo_qr_payments SET state = ?, payment_id = ?, qr_image = NULL WHERE job_id = ?", [state, payment.id, jobId]);
      return counterPaymongoPayment({ ...attempt, state });
    }

    const canAttach = options.start && job.status === "awaiting_payment"
      && (!job.expires_at || job.expires_at.getTime() > Date.now() + paymongoQrSeconds * 1000);
    if (status === "awaiting_payment_method" && canAttach) {
      const attached = await attachPaymongoQr(merchant, intent);
      const image = paymongoQrImage(attached);
      if (!image || attached.attributes.status !== "awaiting_next_action") throw new Error("PayMongo did not return a payment QR.");
      const expiresAt = Date.now() + paymongoQrSeconds * 1000;
      await connection.execute("UPDATE paymongo_qr_payments SET qr_image = ?, qr_expires_ms = ?, checked_ms = ? WHERE job_id = ?",
        [image, expiresAt, Date.now(), jobId]);
      return counterPaymongoPayment({ ...attempt, qr_image: image, qr_expires_ms: expiresAt });
    }
    if (status === "awaiting_payment_method" || status === "cancelled") {
      await connection.execute("UPDATE paymongo_qr_payments SET state = 'expired', qr_image = NULL WHERE job_id = ?", [jobId]);
      return counterPaymongoPayment({ ...attempt, state: "expired" });
    }
    if (status === "awaiting_next_action" && !attempt.qr_image) {
      const image = paymongoQrImage(intent);
      // A retry can recover an attachment accepted by PayMongo before a local response was saved.
      const expiresAt = Date.now() + paymongoQrSeconds * 1000;
      await connection.execute("UPDATE paymongo_qr_payments SET qr_image = ?, qr_expires_ms = ?, checked_ms = ? WHERE job_id = ?",
        [image, expiresAt, Date.now(), jobId]);
      return counterPaymongoPayment({ ...attempt, qr_image: image, qr_expires_ms: expiresAt });
    }
    await connection.execute("UPDATE paymongo_qr_payments SET checked_ms = ? WHERE job_id = ?", [Date.now(), jobId]);
    return counterPaymongoPayment(attempt);
  });
}

export async function reconcilePaymongoWebhook(shopId: number, intentId: string, merchant: Merchant) {
  const [[attempt]] = await db.query<(RowDataPacket & { job_id: number })[]>(
    "SELECT job_id FROM paymongo_qr_payments WHERE intent_id = ? AND shop_id = ?", [intentId, shopId],
  );
  if (!attempt) return;
  const result = await syncPaymongoOrder(attempt.job_id, shopId, merchant, { intentId, force: true });
  if (result?.state === "pending") throw new Error("The PayMongo payment is still settling.");
}
