import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { findOwnerShop } from "@/lib/owner-data";
import { paymongoMerchant } from "@/lib/paymongo";
import { PaymongoOrderError, readPaymongoAttempt, reservePaymongoOrder, syncPaymongoOrder } from "@/lib/paymongo-orders";
import { findPickupOrder, readPickupDetails } from "@/lib/pickup-order";
import { PrintQuoteError, QuoteChangedError } from "@/lib/print-quote";
import { isSameOrigin } from "@/lib/same-origin";
import { canOperateCounter, getOwnerSession } from "@/lib/session";

function reply(data: object, status = 200) {
  return NextResponse.json(data, { status, headers: { "Cache-Control": "private, no-store" } });
}

export async function POST(request: Request) {
  const session = await getOwnerSession();
  if (!isSameOrigin(request) || !canOperateCounter(session)) return reply({ error: "Sign in to use the counter scanner." }, 403);
  const body = await request.json().catch(() => null);
  const pickup = readPickupDetails(body);
  if (!pickup || (body.action !== "start" && body.action !== "status")) return reply({ error: "Choose a valid order." }, 400);
  try {
    const shop = await findOwnerShop(session.userId);
    if (!shop) return reply({ error: "Shop not found." }, 404);
    const merchant = paymongoMerchant(shop.shopId);
    if (!merchant) return reply({ error: "QR Ph setup is incomplete for this shop." }, 409);
    if (body.action === "start") {
      const attempt = await reservePaymongoOrder({ merchant, shopId: shop.shopId, pickup, totalCents: body.quotedTotalCents,
        quotedShopId: body.quotedShopId, quotedRevision: body.quotedRevision, acceptedDelay: body.acceptedDelay });
      const payment = await syncPaymongoOrder(attempt.job_id, shop.shopId, merchant, { start: true, intentId: attempt.intent_id });
      return reply({ payment });
    }
    const { order } = await findPickupOrder(db, shop.shopId, pickup);
    if (!order) return reply({ error: "This order is unavailable for this shop." }, 409);
    const attempt = await readPaymongoAttempt(db, order.id);
    const payment = attempt?.shop_id === shop.shopId ? await syncPaymongoOrder(order.id, shop.shopId, merchant, { intentId: attempt.intent_id }) : null;
    return reply({ payment });
  } catch (error) {
    if (error instanceof QuoteChangedError) return reply({ code: "quote_changed", error: error.message }, 409);
    if (error instanceof PaymongoOrderError || error instanceof PrintQuoteError) return reply({ error: error.message }, 409);
    console.error("Could not process QR Ph payment", error);
    return reply({ error: "Could not check QR Ph at the moment. Try again shortly." }, 503);
  }
}
