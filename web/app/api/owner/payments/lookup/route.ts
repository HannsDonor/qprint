import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { findOwnerShop } from "@/lib/owner-data";
import { paymongoMerchant } from "@/lib/paymongo";
import { blocksManualPayment, counterPaymongoPayment, readPaymongoAttempt, syncPaymongoOrder } from "@/lib/paymongo-orders";
import { findPickupOrder, paymentConfirmationError, readPickupDetails } from "@/lib/pickup-order";
import { assertShopAcceptingOrders, PrintQuoteError, printAmount, quotePrintOrder } from "@/lib/print-quote";
import { readOrderPrintSettings } from "@/lib/order-print-settings";
import { readShopPresets } from "@/lib/shop-print-settings";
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
    const manual = order.manual_qr_payment ?? null;
    if (manual && manual.shopId !== shop.shopId) return NextResponse.json({ error: "This order has a GCash payment open at another shop." }, { status: 409 });
    let quote = reserved?.quote_snapshot ?? manual?.quote ?? null;
    let checkoutIssue: string | null = null;
    const editable = order.status === "awaiting_payment" && order.shop_id === null && !reserved && !manual;
    const settings = editable ? await readOrderPrintSettings(db, order.id) : null;
    if (order.status === "awaiting_payment" && !reserved && !manual) {
      try {
        if (order.shop_id === null) quote = await quotePrintOrder(db, order.id, shop.shopId);
        else await assertShopAcceptingOrders(db, shop.shopId);
        await checkOrderBeforePayment(db, order.id, shop.shopId, quote?.settings);
      } catch (failure) {
        if (!(failure instanceof PrintQuoteError)) throw failure;
        checkoutIssue = failure.message;
      }
    }
    return NextResponse.json({
      jobCode: order.job_code, shopId: shop.shopId, priority: order.print_type === "priority",
      priorityFeeCents: quote?.priorityFeeCents ?? Math.round(Number(order.priority_fee) * 100),
      total: quote ? printAmount(quote.totalCents) : manual ? printAmount(manual.totalCents)
        : order.shop_id === null ? null : order.total_price,
      quote: quote ? {
        shopId: shop.shopId, totalCents: quote.totalCents, revision: quote.revision, ...quote.settings,
        items: quote.items.map(({ paper, mode, quantity, unitPriceCents, subtotalCents }) => ({ paper, mode, quantity, unitPriceCents, subtotalCents })),
      } : null,
      settings: settings?.settings ?? null, settingsRevision: settings?.revision ?? null,
      presets: settings && !settings.paperRuns.length ? await readShopPresets(db, shop.shopId) : [],
      manualPaymentOpen: Boolean(manual), checkoutIssue,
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
