import "server-only";
import type { Pool, RowDataPacket } from "mysql2/promise";
import { printColorLabels, printColors, type PrintColor } from "@/lib/print-colors";
import { readOrderPrintSettings } from "@/lib/order-print-settings";
import { countPrintSheets, paperRatePriority } from "@/lib/paper-runs";
import { nextOpeningMessage, shopAvailability } from "@/lib/shop-hours";
import { readShopHours, readShopPrioritySettings } from "@/lib/shop-print-settings";

export class PrintQuoteError extends Error {}
export class QuoteChangedError extends PrintQuoteError {
  constructor(message = "The order or price changed. Refresh the quote before taking payment.") { super(message); }
}

export function printAmount(cents: number) {
  return (cents / 100).toFixed(2);
}

export async function assertShopAcceptingOrders(connection: Pick<Pool, "query">, shopId: number, lock = false) {
  const [[shop]] = await connection.query<(RowDataPacket & { is_active: number })[]>(
    `SELECT is_active FROM shops WHERE id = ?${lock ? " FOR UPDATE" : ""}`, [shopId],
  );
  const hours = shop?.is_active ? (await readShopHours(connection, [shopId])).get(shopId) : undefined;
  const availability = shopAvailability(Boolean(shop?.is_active), hours ?? null);
  if (!availability.open) throw new PrintQuoteError(availability.opensAt
    ? `This shop is closed. ${nextOpeningMessage(availability.opensAt)}.`
    : "This shop is closed to new orders. Use the same QR at another QPrint shop.");
}

export async function quotePrintOrder(connection: Pick<Pool, "query">, jobId: number, shopId: number, lock = false) {
  const lockRows = lock ? " FOR UPDATE" : "";
  await assertShopAcceptingOrders(connection, shopId, lock);
  const order = await readOrderPrintSettings(connection, jobId);
  if (!order) throw new PrintQuoteError("This order is missing its print settings or files. Ask the customer to start another order.");
  const { settings, documents, revision, paperRuns } = order;
  let priorityFeeCents = 0;
  if (order.priority) {
    const priority = (await readShopPrioritySettings(connection, [shopId], lock)).get(shopId);
    if (!priority?.enabled) throw new PrintQuoteError("This shop doesn’t offer priority printing. Use this QR at a shop that offers it.");
    priorityFeeCents = priority.feeCents;
  }
  const now = new Date();
  if (!documents.length || documents.some((document) => document.deleted_at || (document.expires_at && document.expires_at <= now))) {
    throw new PrintQuoteError("This order’s files have expired or are unavailable. Ask the customer to upload them again.");
  }

  const pages = { black_white: 0, colored: 0 };
  const orderedColors: PrintColor[] = [];
  for (const document of documents) {
    const ranges = document.page_ranges;
    if (!Array.isArray(ranges) || !ranges.length) throw new PrintQuoteError("This order is missing its selected pages.");
    let lastPage = 0;
    for (const range of ranges) {
      const color = settings.color_mode === "mixed" ? range.color : settings.color_mode;
      if (!color || !printColors.includes(color) || !Number.isInteger(range.start) || !Number.isInteger(range.end)
        || range.start <= lastPage || range.end < range.start || range.end > document.page_count) {
        throw new PrintQuoteError("This order has invalid page settings.");
      }
      pages[color] += range.end - range.start + 1;
      if (paperRuns.length) {
        for (let page = range.start; page <= range.end; page++) orderedColors.push(color);
      }
      lastPage = range.end;
    }
  }

  const groups = paperRuns.length
    ? countPrintSheets(paperRuns, orderedColors, settings.copies)
    : [{ paper: settings.paper_size, pages: { black_white: pages.black_white * settings.copies, colored: pages.colored * settings.copies } }];
  const papers = [...new Set(groups.flatMap(({ paper }) => paper === "Letter" || paper === "Short" ? ["Letter", "Short"] : [paper]))];
  const [prices] = await connection.query<(RowDataPacket & {
    service_id: number; service_name: string; price_id: number; color_mode: PrintColor; price: string; paper_size: string | null;
  })[]>(`SELECT ss.id AS service_id, ss.service_name, sp.id AS price_id, sp.color_mode, sp.price, sp.paper_size
    FROM shop_services ss JOIN shop_service_prices sp ON sp.service_id = ss.id
    WHERE ss.shop_id = ? AND ss.service_name = 'Document Printing' AND ss.category = 'printing'
      AND ss.pricing_type = 'per_page' AND ss.is_available = 1 AND ss.is_archived = 0
      AND sp.color_mode IN ('black_white', 'colored') AND sp.is_available = 1 AND sp.price > 0
      AND (sp.paper_size IN (?) OR sp.paper_size IS NULL) AND COALESCE(sp.duplex, 0) = 0
    ORDER BY sp.id${lockRows}`, [shopId, papers]);
  const items = groups.flatMap(({ paper, pages: groupPages }) => printColors.filter((mode) => groupPages[mode] > 0).map((mode) => {
    const price = prices.filter((row) => row.color_mode === mode && paperRatePriority(paper, row.paper_size) < 3)
      .sort((a, b) => paperRatePriority(paper, a.paper_size) - paperRatePriority(paper, b.paper_size))[0];
    if (!price) throw new PrintQuoteError(`This shop has no rate for ${paper} ${printColorLabels[mode].toLowerCase()} printing. The same QR can be used at another QPrint shop.`);
    const quantity = groupPages[mode];
    const unitPriceCents = Math.round(Number(price.price) * 100);
    return { price, mode, paper: paperRuns.length ? paper : undefined, quantity, unitPriceCents, subtotalCents: quantity * unitPriceCents };
  }));
  const totalCents = items.reduce((sum, item) => sum + item.subtotalCents, priorityFeeCents);
  if (!Number.isSafeInteger(totalCents) || totalCents < 1 || totalCents > 9_999_999_999) {
    throw new PrintQuoteError("The order amount is outside the supported range.");
  }
  return { items, totalCents, priorityFeeCents, settings, revision };
}
