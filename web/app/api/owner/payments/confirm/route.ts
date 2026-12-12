import { NextResponse } from "next/server";
import { cashChange } from "@/lib/counter-cash";
import { DocumentsUnavailableError } from "@/lib/document-cleanup";
import { findOwnerShop } from "@/lib/owner-data";
import { paymongoMerchant } from "@/lib/paymongo";
import { blocksManualPayment, readPaymongoAttempt } from "@/lib/paymongo-orders";
import { findPickupOrder, paymentConfirmationError, readPickupDetails } from "@/lib/pickup-order";
import { printTransaction } from "@/lib/print-dispatch";
import { assertShopAcceptingOrders, PrintQuoteError, printAmount, QuoteChangedError, quotePrintOrder } from "@/lib/print-quote";
import { checkOrderBeforePayment, confirmPrinterDelay } from "@/lib/print-preflight";
import { PaymentQueueError, queuePayment } from "@/lib/queue-payment";
import { isSameOrigin } from "@/lib/same-origin";
import { canOperateCounter, getOwnerSession } from "@/lib/session";

export async function POST(request: Request) {
  const session = await getOwnerSession();
  if (!isSameOrigin(request) || !canOperateCounter(session)) return NextResponse.json({ error: "Sign in to use the counter scanner." }, { status: 403 });
  const body = await request.json().catch(() => null);
  const pickup = readPickupDetails(body);
  const method = body?.paymentMethod === "gcash" ? "gcash" : body?.paymentMethod === "cash" ? "cash" : "";
  if (!pickup || !method) return NextResponse.json({ error: "A valid QR token and payment method are required." }, { status: 400 });

  try {
    const shop = await findOwnerShop(session.userId);
    if (!shop) return NextResponse.json({ error: "No shop is associated with this counter." }, { status: 404 });
    return await printTransaction(async (connection) => {
      const result = await findPickupOrder(connection, shop.shopId, pickup, true);
      if (!result.order) throw new PaymentQueueError(result.error);
      const job = result.order;
      const paymentError = paymentConfirmationError(job);
      if (paymentError) throw new PaymentQueueError(paymentError);
      if (blocksManualPayment(await readPaymongoAttempt(connection, job.id))) {
        throw new PaymentQueueError("This order has a QR Ph payment open. Check it in the counter scanner.");
      }
      if (method === "gcash" && paymongoMerchant(shop.shopId) && !job.manual_qr_payment) {
        throw new PaymentQueueError("This shop uses QR Ph for electronic payments.");
      }
      const manual = job.manual_qr_payment;
      if (manual && (manual.shopId !== shop.shopId || method !== "gcash")) {
        throw new PaymentQueueError("A GCash payment is open for this order.");
      }
      if (method === "gcash" && !manual) throw new PaymentQueueError("Open the GCash payment before confirming it.");
      if (method === "cash" && body.cashReceived !== true) throw new PaymentQueueError("Confirm the cash received before printing.");
      const quote = manual ? manual.quote : job.shop_id === null ? await quotePrintOrder(connection, job.id, shop.shopId, true) : null;
      if (!quote && !manual) await assertShopAcceptingOrders(connection, shop.shopId, true);
      const total = quote ? printAmount(quote.totalCents) : manual ? printAmount(manual.totalCents) : job.total_price;
      if (body.quotedShopId !== shop.shopId || body.quotedTotalCents !== Math.round(Number(total) * 100)
        || (quote && body.quotedRevision !== quote.revision)) throw new QuoteChangedError();
      if (method === "cash" && cashChange(body.tenderedCents, body.quotedTotalCents) === null) {
        throw new PaymentQueueError("Enter the full amount of cash received.");
      }
      if (manual && body.verified !== true) throw new PaymentQueueError("Verify the GCash payment in the shop account.");
      const delay = await checkOrderBeforePayment(connection, job.id, shop.shopId, quote?.settings);
      // Manual QR checkout already checked the delay before showing the payment code.
      if (!manual) confirmPrinterDelay(delay, body.acceptedDelay);
      const receiptNumber = await queuePayment(connection, {
        jobId: job.id, shopId: shop.shopId, quote, total,
        method, confirmedBy: session.userId, reference: null, expiresAt: job.expires_at,
      });
      if (manual) await connection.execute("UPDATE print_jobs SET manual_qr_payment = NULL WHERE id = ?", [job.id]);
      return NextResponse.json({ ok: true, jobCode: job.job_code, status: "queued", receiptNumber });
    });
  } catch (error) {
    if (error instanceof QuoteChangedError) return NextResponse.json({ code: "quote_changed", error: error.message }, { status: 409 });
    if (error instanceof PrintQuoteError || error instanceof PaymentQueueError || error instanceof DocumentsUnavailableError) {
      return NextResponse.json({ error: error.message }, { status: 409 });
    }
    console.error("Could not confirm QPrint payment", error);
    return NextResponse.json({ error: "Could not confirm this payment." }, { status: 503 });
  }
}
