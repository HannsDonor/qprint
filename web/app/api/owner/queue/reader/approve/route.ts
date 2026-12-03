import { NextResponse } from "next/server";
import type { RowDataPacket } from "mysql2";
import { db } from "@/lib/db";
import { findOwnerShop } from "@/lib/owner-data";
import { readPrinterApproval } from "@/lib/printer-pairing";
import { isSameOrigin } from "@/lib/same-origin";
import { getOwnerSession } from "@/lib/session";

export async function POST(request: Request) {
  const session = await getOwnerSession();
  if (!request.headers.has("origin") || !isSameOrigin(request) || !session.userId || session.role !== "shop_owner") {
    return NextResponse.json({ error: "Sign in as the shop owner to approve this printer." }, { status: 403 });
  }

  try {
    const body = await request.json().catch(() => null);
    const approval = readPrinterApproval(body?.ticket);
    if (!approval) return NextResponse.json({ error: "This request has expired or is invalid. Start the Windows reader again." }, { status: 400 });
    const shop = await findOwnerShop(session.userId);
    if (!shop) return NextResponse.json({ error: "Register a shop before connecting a printer." }, { status: 404 });

    const hash = Buffer.from(approval.tokenHash, "hex");
    await db.execute("DELETE FROM shop_printer_pairings WHERE shop_id = ? AND expires_at_ms <= ?", [shop.shopId, Date.now()]);
    await db.execute(`INSERT INTO shop_printer_pairings (token_hash, shop_id, previous_token_hash, expires_at_ms)
      SELECT ?, s.id, m.token_hash, ? FROM shops s LEFT JOIN shop_printer_monitors m ON s.id = m.shop_id
      WHERE s.id = ? ON DUPLICATE KEY UPDATE expires_at_ms = shop_printer_pairings.expires_at_ms`,
      [hash, approval.expiresAt, shop.shopId]);
    const [[pairing]] = await db.query<(RowDataPacket & { shop_id: number })[]>("SELECT shop_id FROM shop_printer_pairings WHERE token_hash = ?", [hash]);
    if (pairing?.shop_id !== shop.shopId) return NextResponse.json({ error: "This request already belongs to another shop." }, { status: 409 });
    return NextResponse.json({ ok: true }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("Could not approve printer pairing", error);
    return NextResponse.json({ error: "Printer approval is temporarily unavailable. Try again." }, { status: 503 });
  }
}
