import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { findOwnerShop } from "@/lib/owner-data";
import { paymongoMerchant } from "@/lib/paymongo";
import { blocksManualPayment, counterPaymongoPayment, readPaymongoAttempt, syncPaymongoOrder } from "@/lib/paymongo-orders";
import { findPickupOrder, paymentConfirmationError, readPickupDetails } from "@/lib/pickup-order";
import { PrintQuoteError, printAmount, quotePrintOrder } from "@/lib/print-quote";
import { checkOrderBeforePayment } from "@/lib/print-preflight";
import { isSameOrigin } from "@/lib/same-origin";
import { canOperateCounter, getOwnerSession } from "@/lib/session";

export async function POST(request: Request) {
  const session = await getOwnerSession();
  if (!isSameOrigin(request) || !canOperateCounter(session)) return NextResponse.json({ error: "Sign in to use the counter scanner." }, { status: 403 });

  const pickup = readPickupDetails(await request.json().catch(() => null));
  if (!pickup) return NextResponse.json({ error: "Enter the scanned order details." }, { status: 400 });

  try {
    const shop = await findOwnerShop(session.userId);
    if (!shop) return NextResponse.json({ error: "Shop not found." }, { status: 404 });
    const result = await findPickupOrder(db, shop.shopId, pickup);
    if (!result.order) return NextResponse.json({ error: result.error }, { status: 409 });
    const order = result.order;
    const inQueue = Boolean(order.paid_at && (order.status === "queued" || order.status === "printing"));
    const readyForPickup = Boolean(order.paid_at && order.status === "ready_for_pickup");
    const collected = Boolean(order.paid_at && order.status === "completed");
    const error = inQueue || readyForPickup || collected ? null : paymentConfirmationError(order);
    if (error) return NextResponse.json({ error }, { status: 409 });
    let attempt = order.status === "awaiting_payment" ? await readPaymongoAttempt(db, order.id) : null;
    if (attempt?.state === "pending" && attempt.shop_id !== shop.shopId && (attempt.qr_expires_ms ?? 0) <= Date.now()) {
      const merchant = paymongoMerchant(attempt.shop_id);
      if (merchant) {
        const payment = await syncPaymongoOrder(order.id, attempt.shop_id, merchant, { intentId: attempt.intent_id });
        if (payment?.state === "paid") return NextResponse.json({ error: "This order is already paid at another shop." }, { status: 409 });
        attempt = await readPaymongoAttempt(db, order.id);
      }
    }
    const reserved = attempt && blocksManualPayment(attempt) ? attempt : null;
    if (reserved && reserved.shop_id !== shop.shopId) return NextResponse.json({ error: "This order has a QR Ph payment open at another shop." }, { status: 409 });
    const quote = order.shop_id === null
      ? reserved?.quote_snapshot ?? await quotePrintOrder(db, order.id, shop.shopId)
      : null;
    if (order.status === "awaiting_payment" && !reserved) {
      await checkOrderBeforePayment(db, order.id, shop.shopId, quote?.settings);
    }
    return NextResponse.json({
      jobCode: order.job_code, total: quote ? printAmount(quote.totalCents) : order.total_price,
      quote: quote ? {
        shopId: shop.shopId, totalCents: quote.totalCents, ...quote.settings,
        items: quote.items.map(({ mode, quantity, unitPriceCents, subtotalCents }) => ({ mode, quantity, unitPriceCents, subtotalCents })),
      } : null,
      shopName: shop.shopName, inQueue, collected, pickupJobId: readyForPickup ? order.id : null,
      paymongoEnabled: Boolean(paymongoMerchant(shop.shopId)),
      qrPayment: reserved ? counterPaymongoPayment(reserved) : null,
    }, {
      headers: { "Cache-Control": "no-store" },
    });
  } catch (error) {
    if (error instanceof PrintQuoteError) return NextResponse.json({ error: error.message }, { status: 409 });
    console.error("Could not look up QPrint pickup order", error);
    return NextResponse.json({ error: "Could not look up this order. Try again." }, { status: 500 });
  }
}
