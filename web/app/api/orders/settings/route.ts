import { NextResponse } from "next/server";
import { findOrderByPickup, findPickupOrder, paymentConfirmationError, readTrackingLink, trackingExpiry } from "@/lib/pickup-order";
import { buildPrintPdf, printTransaction } from "@/lib/print-dispatch";
import { blocksManualPayment, readPaymongoAttempt } from "@/lib/paymongo-orders";
import { assertEditableFiles, OrderSettingsError, readOrderPrintSettings, saveOrderPrintSettings, settingsEditorData } from "@/lib/order-print-settings";
import { readShopPresets } from "@/lib/shop-print-settings";
import { readShopPrintRates } from "@/lib/print-shops";
import { supportsPrintColor } from "@/lib/print-rates";
import { isSameOrigin } from "@/lib/same-origin";
import { canOperateCounter, getOwnerSession } from "@/lib/session";

const reply = (value: object, status = 200) => NextResponse.json(value, { status, headers: { "Cache-Control": "no-store" } });

export async function POST(request: Request) {
  if (!isSameOrigin(request)) return reply({ error: "Open the order in QPrint." }, 403);
  const body = await request.json().catch(() => null);
  const pickup = readTrackingLink(body);
  if (!pickup || !["read", "save", "preset", "counter"].includes(body.action)) return reply({ error: "Choose a valid order." }, 400);
  try {
    return await printTransaction(async (connection) => {
      let shopId: number | undefined;
      if (body.action === "preset" || body.action === "counter") {
        const session = await getOwnerSession();
        if (!canOperateCounter(session)) return reply({ error: "Sign in to change print settings at the counter." }, 403);
        const { findOwnerShop } = await import("@/lib/owner-data");
        const shop = await findOwnerShop(session.userId);
        if (!shop) return reply({ error: "Shop not found." }, 404);
        shopId = shop.shopId;
      }
      const order = shopId === undefined
        ? await findOrderByPickup(connection, pickup, true)
        : (await findPickupOrder(connection, shopId, pickup, true)).order;
      if (!order || trackingExpiry(order).getTime() <= Date.now()) return reply({ error: "This order is unavailable." }, 404);
      const paymentError = paymentConfirmationError(order);
      if (paymentError || order.shop_id !== null || order.manual_qr_payment
        || blocksManualPayment(await readPaymongoAttempt(connection, order.id))) {
        return reply({ error: paymentError ?? "Print settings are locked for this order." }, 409);
      }
      const current = await readOrderPrintSettings(connection, order.id);
      if (!current) return reply({ error: "This order has no print settings." }, 409);
      assertEditableFiles(current.documents);
      if (body.action === "read") return reply(settingsEditorData(current));
      if (body.revision !== current.revision) return reply({ error: "The order changed. Reopen its print settings and check them first." }, 409);

      if (shopId !== undefined) {
        const edits = body.action === "preset"
          ? (await readShopPresets(connection, shopId)).find(({ name }) => name === body.preset)
          : { paper: body.paper, orientation: body.orientation, color: body.color };
        if (!edits) return reply({ error: "This print preset is unavailable." }, 409);
        const colors = (await readShopPrintRates(shopId, connection)).map(rate => rate.mode);
        if (!supportsPrintColor(colors, edits.color === "keep" ? current.settings.color_mode : edits.color)) {
          return reply({ error: "This printing option is unavailable. Refresh the quote and choose an enabled option." }, 409);
        }
        await saveOrderPrintSettings(connection, order.id, current, { ...edits, copies: current.settings.copies });
      } else {
        const pageSelectionChanged = await saveOrderPrintSettings(connection, order.id, current, body);
        if (pageSelectionChanged) {
          try { await buildPrintPdf(order.id, null, connection); }
          catch { throw new OrderSettingsError("The selected pages could not be prepared. Check the files or choose fewer pages."); }
        }
      }
      return reply({ ok: true });
    });
  } catch (failure) {
    if (failure instanceof OrderSettingsError) return reply({ error: failure.message }, 400);
    console.error("Could not edit QPrint order", failure);
    return reply({ error: "Could not update this order." }, 503);
  }
}
