import "server-only";

import type { RowDataPacket } from "mysql2";
import { db } from "@/lib/db";
import { printPaperSizes } from "@/lib/print-pdf";
import { currentPrinterMonitor, type PrinterMonitorRow } from "@/lib/printer-monitor";
import type { PrinterCapabilities } from "@/lib/print-queue";
import { readShopHours, readShopPrioritySettings } from "@/lib/shop-print-settings";
import { shopAvailability } from "@/lib/shop-hours";
import { printColors } from "@/lib/print-colors";
import type { ShopPrintRate } from "@/lib/shop-storefront";

type PrintPrice = {
  serviceId: number;
  serviceName: string;
  priceId: number;
  colorMode: "black_white" | "colored";
  paperSize: string | null;
  price: number;
};

export type PrintShop = {
  id: number;
  name: string;
  description: string | null;
  address: string;
  contactNumber: string | null;
  paperSizes: string[];
  prices: PrintPrice[];
  availability: ReturnType<typeof shopAvailability>;
  priorityFeeCents: number | null;
  live?: { orders: number; printer: PrinterCapabilities | null; available: boolean };
  services: {
    id: number;
    name: string;
    category: string;
    description: string | null;
    pricingType: string;
    options: { optionName: string | null; colorMode: PrintPrice["colorMode"]; price: number }[];
  }[];
};

async function printCatalog(shopId?: number, connection: Pick<typeof db, "query"> = db) {
  const [rows] = await connection.query<(RowDataPacket & {
    shop_id: number; shop_name: string; description: string | null; address: string; contact_number: string | null; is_active: number;
    service_id: number; service_name: string; price_id: number; color_mode: PrintPrice["colorMode"]; paper_size: string | null; price: string;
  })[]>(`SELECT s.id AS shop_id, s.shop_name, s.description, s.address, s.contact_number, s.is_active,
      ss.id AS service_id, ss.service_name, sp.id AS price_id, sp.color_mode, sp.paper_size, sp.price
    FROM shops s
    JOIN shop_services ss ON ss.shop_id = s.id
    JOIN shop_service_prices sp ON sp.service_id = ss.id
    WHERE ${shopId === undefined ? "" : "s.id = ? AND "}ss.is_available = 1 AND ss.is_archived = 0
      AND ss.category = 'printing' AND ss.service_name = 'Document Printing' AND ss.pricing_type = 'per_page'
      AND sp.color_mode IN ('black_white', 'colored') AND sp.is_available = 1 AND sp.price > 0 AND COALESCE(sp.duplex, 0) = 0
    ORDER BY s.shop_name, s.id, sp.id`, shopId === undefined ? [] : [shopId]);
  return rows;
}

export function summarizePrintRates(prices: Pick<PrintPrice, "colorMode" | "price">[]): ShopPrintRate[] {
  return printColors.flatMap((mode) => {
    const amounts = prices.filter(({ colorMode }) => colorMode === mode).map(({ price }) => price);
    if (!amounts.length) return [];
    const price = Math.min(...amounts);
    return [{ mode, price, varies: amounts.some((amount) => amount !== price) }];
  });
}

export async function readShopPrintRates(shopId: number, connection: Pick<typeof db, "query"> = db) {
  return summarizePrintRates((await printCatalog(shopId, connection)).map((row) => ({ colorMode: row.color_mode, price: Number(row.price) })));
}

export async function listPrintShops(includeLive = false): Promise<PrintShop[]> {
  const rows = await printCatalog();
  const shopIds = [...new Set(rows.map((row) => row.shop_id))];
  const [schedules, prioritySettings] = await Promise.all([readShopHours(db, shopIds), readShopPrioritySettings(db, shopIds)]);
  const shops = new Map<number, PrintShop>();
  for (const row of rows) {
    let shop = shops.get(row.shop_id);
    if (!shop) {
      const priority = prioritySettings.get(row.shop_id);
      shop = {
        id: row.shop_id, name: row.shop_name, description: row.description, address: row.address,
        contactNumber: row.contact_number, paperSizes: printPaperSizes, prices: [],
        availability: shopAvailability(Boolean(row.is_active), schedules.get(row.shop_id) ?? null),
        priorityFeeCents: priority?.enabled ? priority.feeCents : null,
        services: [{
          id: row.service_id, name: "Document Printing", category: "printing",
          description: "Basic document printing.", pricingType: "per_page", options: [],
        }],
      };
      shops.set(shop.id, shop);
    }
    const price = Number(row.price);
    shop.prices.push({
      serviceId: row.service_id, serviceName: row.service_name, priceId: row.price_id, colorMode: row.color_mode,
      paperSize: row.paper_size, price,
    });
    shop.services[0].options.push({ optionName: row.color_mode, colorMode: row.color_mode, price });
  }
  const result = [...shops.values()].sort((a, b) => Number(b.availability.open) - Number(a.availability.open));
  if (!includeLive || !result.length) return result;

  const ids = result.map(({ id }) => id);
  const [[queues], [monitors]] = await Promise.all([
    db.query<(RowDataPacket & { shop_id: number; orders: number })[]>(`SELECT shop_id, COUNT(*) AS orders FROM print_jobs
      WHERE shop_id IN (?) AND paid_at IS NOT NULL AND status IN ('paid', 'queued', 'printing') GROUP BY shop_id`, [ids]),
    db.query<(RowDataPacket & PrinterMonitorRow & { shop_id: number })[]>(
      "SELECT * FROM shop_printer_monitors WHERE shop_id IN (?)", [ids],
    ).catch((error: { code?: string }) => {
      if (error.code === "ER_NO_SUCH_TABLE") return [[]] as const;
      throw error;
    }),
  ]);
  const depths = new Map(queues.map((entry) => [entry.shop_id, Number(entry.orders)]));
  const printers = new Map(monitors.map((row) => [row.shop_id, currentPrinterMonitor(row).printer]));
  return result.map((shop) => {
    const printer = printers.get(shop.id);
    return { ...shop, live: {
      orders: depths.get(shop.id) ?? 0,
      printer: printer?.switchingTo ? null : printer?.capabilities ?? null,
      available: Boolean(printer && !printer.switchingTo && ["No issue reported", "Printing", "Busy"].includes(printer.status)),
    } };
  });
}
