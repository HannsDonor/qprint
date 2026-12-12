import { NextResponse } from "next/server";
import { findOwnerShop } from "@/lib/owner-data";
import { paymongoMerchant } from "@/lib/paymongo";
import { blocksManualPayment, readPaymongoAttempt } from "@/lib/paymongo-orders";
import { findPickupOrder, paymentConfirmationError, readPickupDetails } from "@/lib/pickup-order";
import { printTransaction } from "@/lib/print-dispatch";
import { checkOrderBeforePayment, confirmPrinterDelay } from "@/lib/print-preflight";
import { assertShopAcceptingOrders, PrintQuoteError, QuoteChangedError, quotePrintOrder } from "@/lib/print-quote";
import { isSameOrigin } from "@/lib/same-origin";
import { canOperateCounter, getOwnerSession } from "@/lib/session";
import { missingSettingsColumn } from "@/lib/shop-print-settings";

const reply = (value: object, status = 200) => NextResponse.json(value, { status, headers: { "Cache-Control": "no-store" } });

export async function POST(request: Request) {
  const session = await getOwnerSession();
  if (!canOperateCounter(session) || !isSameOrigin(request)) return reply({ error: "Sign in to use the counter scanner." }, 403);
  const body = await request.json().catch(() => null);
  const pickup = readPickupDetails(body);
  if (!pickup || !["start", "cancel"].includes(body.action)) return reply({ error: "Choose a valid order." }, 400);
  try {
    const shop = await findOwnerShop(session.userId);
    if (!shop) return reply({ error: "Shop not found." }, 404);
    return await printTransaction(async (connection) => {
      const { order } = await findPickupOrder(connection, shop.shopId, pickup, true);
      if (!order || order.status !== "awaiting_payment") return reply({ error: "This order is unavailable for payment." }, 409);
      const manual = order.manual_qr_payment;
      if (manual && manual.shopId !== shop.shopId) return reply({ error: "Another shop has a GCash payment open." }, 409);
      if (body.action === "cancel") {
        if (manual) await connection.execute("UPDATE print_jobs SET manual_qr_payment = NULL WHERE id = ?", [order.id]);
        return reply({ ok: true });
      }
      const error = paymentConfirmationError(order);
      if (error) return reply({ error }, 409);
      if (manual) return reply({ ok: true });
      if (paymongoMerchant(shop.shopId) || blocksManualPayment(await readPaymongoAttempt(connection, order.id))) {
        return reply({ error: "Use the order's QR Ph payment." }, 409);
      }
      const quote = order.shop_id === null ? await quotePrintOrder(connection, order.id, shop.shopId, true) : null;
      if (!quote) await assertShopAcceptingOrders(connection, shop.shopId, true);
      const totalCents = quote?.totalCents ?? Math.round(Number(order.total_price) * 100);
      if (body.quotedShopId !== shop.shopId || body.quotedTotalCents !== totalCents || (quote && body.quotedRevision !== quote.revision)) {
        throw new QuoteChangedError();
      }
      confirmPrinterDelay(await checkOrderBeforePayment(connection, order.id, shop.shopId, quote?.settings), body.acceptedDelay);
      await connection.execute("UPDATE print_jobs SET manual_qr_payment = ? WHERE id = ?",
        [JSON.stringify({ shopId: shop.shopId, totalCents, quote }), order.id]);
      return reply({ ok: true });
    });
  } catch (failure) {
    if (failure instanceof QuoteChangedError) return reply({ code: "quote_changed", error: failure.message }, 409);
    if (failure instanceof PrintQuoteError) return reply({ error: failure.message }, 409);
    if (missingSettingsColumn(failure)) return reply({ error: "Apply the QPrint database update to open GCash payments." }, 503);
    console.error("Could not start or cancel manual GCash payment", failure);
    return reply({ error: "Could not update the GCash payment." }, 503);
  }
}
