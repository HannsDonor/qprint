import { NextResponse } from "next/server";
import type { RowDataPacket } from "mysql2";
import { db } from "@/lib/db";
import { findOwnerShop } from "@/lib/owner-data";
import { isSameOrigin } from "@/lib/same-origin";
import { canOperateCounter, getOwnerSession } from "@/lib/session";

const maxBytes = 2 * 1024 * 1024;
const pngSignature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

export async function GET() {
  const session = await getOwnerSession();
  if (!canOperateCounter(session)) return new Response(null, { status: 401 });
  try {
    const shop = await findOwnerShop(session.userId);
    if (!shop) return new Response(null, { status: 403 });
    const [rows] = await db.query<(RowDataPacket & { image_data: Buffer; mime_type: string })[]>(
      `SELECT image_data, mime_type FROM shop_payment_qr WHERE shop_id = ?`, [shop.shopId],
    );
    const qr = rows[0];
    if (!qr) return new Response(null, { status: 404, headers: { "Cache-Control": "no-store" } });
    return new Response(new Uint8Array(qr.image_data), {
      headers: { "Content-Type": qr.mime_type, "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" },
    });
  } catch (error) {
    console.error("Could not read shop payment QR", error);
    return new Response(null, { status: 500 });
  }
}

export async function PUT(request: Request) {
  const session = await getOwnerSession();
  if (!isSameOrigin(request) || !session.userId || session.role !== "shop_owner") {
    return NextResponse.json({ error: "Only the shop owner can change the payment QR." }, { status: 403 });
  }
  if (Number(request.headers.get("content-length")) > maxBytes + 16_384) {
    return NextResponse.json({ error: "Choose a QR image up to 2 MB." }, { status: 413 });
  }
  const form = await request.formData().catch(() => null);
  const image = form?.get("image");
  if (!(image instanceof File) || !image.size || image.size > maxBytes) {
    return NextResponse.json({ error: "Choose a PNG or JPG image up to 2 MB." }, { status: 400 });
  }

  const bytes = Buffer.from(await image.arrayBuffer());
  const isPng = bytes.subarray(0, 8).equals(pngSignature);
  const isJpeg = bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff && bytes.at(-2) === 0xff && bytes.at(-1) === 0xd9;
  const mimeType = isPng ? "image/png" : isJpeg ? "image/jpeg" : null;
  if (!mimeType) return NextResponse.json({ error: "Choose a PNG or JPG QR image." }, { status: 400 });

  try {
    const shop = await findOwnerShop(session.userId);
    if (!shop) return NextResponse.json({ error: "No shop is associated with this account." }, { status: 403 });
    await db.execute(`INSERT INTO shop_payment_qr (shop_id, image_data, mime_type) VALUES (?, ?, ?)
      ON DUPLICATE KEY UPDATE image_data = ?, mime_type = ?`, [shop.shopId, bytes, mimeType, bytes, mimeType]);
    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error("Could not save shop payment QR", error);
    return NextResponse.json({ error: "Could not save the payment QR. Try again." }, { status: 500 });
  }
}
