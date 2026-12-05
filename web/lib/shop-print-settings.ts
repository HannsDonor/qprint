import "server-only";
import type { Pool, RowDataPacket } from "mysql2/promise";
import { parsePrintPresets } from "@/lib/print-presets";
import { emptyShopHours, shopDays, type ShopDay, type ShopHours } from "@/lib/shop-hours";

export const missingSettingsColumn = (failure: unknown) => (failure as { code?: string }).code === "ER_BAD_FIELD_ERROR";

export async function readShopPrioritySettings(connection: Pick<Pool, "query">, shopIds: number[], lock = false) {
  const settings = new Map<number, { enabled: boolean; feeCents: number }>();
  if (!shopIds.length) return settings;
  try {
    const [rows] = await connection.query<(RowDataPacket & { shop_id: number; is_enabled: number; priority_fee: string })[]>(
      `SELECT shop_id, is_enabled, priority_fee FROM shop_priority_settings WHERE shop_id IN (?)${lock ? " FOR UPDATE" : ""}`, [shopIds],
    );
    for (const row of rows) settings.set(row.shop_id, { enabled: Boolean(row.is_enabled), feeCents: Math.round(Number(row.priority_fee) * 100) });
  } catch (failure) {
    if ((failure as { code?: string }).code !== "ER_NO_SUCH_TABLE") throw failure;
  }
  return settings;
}

export async function readShopHours(connection: Pick<Pool, "query">, shopIds: number[]) {
  const schedules = new Map<number, ShopHours>();
  if (!shopIds.length) return schedules;
  const [rows] = await connection.query<(RowDataPacket & {
    shop_id: number; day_of_week: ShopDay; opening_time: string | null; closing_time: string | null; is_closed: number;
  })[]>(`SELECT shop_id, day_of_week, opening_time, closing_time, is_closed
    FROM shop_hours WHERE shop_id IN (?)`, [shopIds]);
  for (const row of rows) {
    if (!shopDays.includes(row.day_of_week)) continue;
    const hours = schedules.get(row.shop_id) ?? emptyShopHours();
    if (!row.is_closed && row.opening_time && row.closing_time) {
      hours[row.day_of_week] = { opens: row.opening_time.slice(0, 5), closes: row.closing_time.slice(0, 5) };
    }
    schedules.set(row.shop_id, hours);
  }
  return schedules;
}

export async function readShopPresets(connection: Pick<Pool, "query">, shopId: number) {
  try {
    const [[shop]] = await connection.query<(RowDataPacket & { print_presets: unknown })[]>(
      "SELECT print_presets FROM shops WHERE id = ?", [shopId],
    );
    return parsePrintPresets(shop?.print_presets) ?? [];
  } catch (failure) {
    if (missingSettingsColumn(failure)) return [];
    throw failure;
  }
}
