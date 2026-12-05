import { NextResponse } from "next/server";
import type { RowDataPacket } from "mysql2";
import { printTransaction } from "@/lib/print-dispatch";
import { parsePrintPresets } from "@/lib/print-presets";
import { parseShopHours, shopDays } from "@/lib/shop-hours";
import { missingSettingsColumn } from "@/lib/shop-print-settings";
import { isSameOrigin } from "@/lib/same-origin";
import { getOwnerSession } from "@/lib/session";

export async function POST(request: Request) {
  const session = await getOwnerSession();
  if (session.role !== "shop_owner" || !session.userId || !isSameOrigin(request)) return NextResponse.json({ error: "Sign in as the shop owner." }, { status: 403 });
  const body = await request.json().catch(() => null);
  const hours = parseShopHours(body?.hours);
  const presets = parsePrintPresets(body?.presets);
  if (body?.section !== "hours" && body?.section !== "presets" && body?.section !== "priority") return NextResponse.json({ error: "Choose the settings to save." }, { status: 400 });
  if (body.section === "hours" && body.hours !== null && !hours) return NextResponse.json({ error: "Enter different opening and closing times for each open day." }, { status: 400 });
  if (body.section === "presets" && !presets) return NextResponse.json({ error: "Enter valid print settings and a different name for each preset." }, { status: 400 });
  if (body.section === "priority" && (typeof body.enabled !== "boolean" || typeof body.fee !== "string" || !/^\d{1,8}(?:\.\d{1,2})?$/.test(body.fee))) {
    return NextResponse.json({ error: "Enter a priority fee of zero or more with up to two decimal places." }, { status: 400 });
  }
  try {
    return await printTransaction(async (connection) => {
      const [[shop]] = await connection.query<(RowDataPacket & { id: number })[]>(
        "SELECT id FROM shops WHERE owner_id = ? ORDER BY id LIMIT 1 FOR UPDATE", [session.userId],
      );
      if (!shop) return NextResponse.json({ error: "Shop not found." }, { status: 404 });
      if (body.section === "presets") {
        await connection.execute("UPDATE shops SET print_presets = ? WHERE id = ?", [JSON.stringify(presets), shop.id]);
      } else if (body.section === "priority") {
        await connection.execute(`INSERT INTO shop_priority_settings (shop_id, is_enabled, priority_fee) VALUES (?, ?, ?)
          ON DUPLICATE KEY UPDATE is_enabled = ?, priority_fee = ?`, [shop.id, body.enabled, body.fee, body.enabled, body.fee]);
      } else {
        await connection.execute("DELETE FROM shop_hours WHERE shop_id = ?", [shop.id]);
        if (hours) {
          await connection.query("INSERT INTO shop_hours (shop_id, day_of_week, opening_time, closing_time, is_closed) VALUES ?",
            [shopDays.map((day) => [shop.id, day, hours[day]?.opens ?? null, hours[day]?.closes ?? null, hours[day] ? 0 : 1])]);
        }
      }
      return NextResponse.json({ ok: true });
    });
  } catch (failure) {
    if (missingSettingsColumn(failure)) return NextResponse.json({ error: "Apply the QPrint database update before saving presets." }, { status: 503 });
    console.error("Could not save shop settings", failure);
    return NextResponse.json({ error: "Could not save shop settings." }, { status: 503 });
  }
}
