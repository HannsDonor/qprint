import { readFile } from "node:fs/promises";
import path from "node:path";
import type { RowDataPacket } from "mysql2";
import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { findOwnerShop } from "@/lib/owner-data";
import { canOperateCounter, getOwnerSession } from "@/lib/session";

export async function GET(request: Request) {
  const session = await getOwnerSession();
  if (!canOperateCounter(session)) return NextResponse.json({ error: "Sign in to open print files." }, { status: 401 });
  const fileId = Number(new URL(request.url).searchParams.get("id"));
  if (!Number.isSafeInteger(fileId) || fileId < 1) return NextResponse.json({ error: "Choose a print file." }, { status: 400 });
  try {
    const shop = await findOwnerShop(session.userId);
    if (!shop) return NextResponse.json({ error: "Shop not found." }, { status: 404 });
    const [rows] = await db.query<(RowDataPacket & { file_path: string; original_filename: string; job_code: string })[]>(`SELECT d.file_path, d.original_filename, j.job_code
      FROM documents d JOIN print_jobs j ON j.id = d.job_id
      WHERE d.id = ? AND j.shop_id = ? AND j.paid_at IS NOT NULL
        AND (j.status IN ('queued', 'printing') OR (? AND j.status = 'ready_for_pickup'))
        AND d.deleted_at IS NULL AND (d.expires_at IS NULL OR d.expires_at > ?)`, [fileId, shop.shopId, session.role === "shop_owner", new Date()]);
    const file = rows[0];
    const storageRoot = path.resolve(process.cwd(), "storage", "documents");
    const location = file ? path.resolve(process.cwd(), file.file_path) : null;
    if (!file || !location?.startsWith(storageRoot + path.sep)) return NextResponse.json({ error: "Print file is unavailable." }, { status: 404 });
    const name = `${file.job_code} ${file.original_filename}`.replace(/[^\w. -]/g, "_");
    return new Response(new Uint8Array(await readFile(location)), { headers: {
      "Content-Type": "application/octet-stream",
      "Content-Disposition": `attachment; filename="${name}"`,
      "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff",
    } });
  } catch (error) {
    if ((error as { code?: string }).code === "ENOENT") return NextResponse.json({ error: "Print file is unavailable." }, { status: 404 });
    console.error("Could not open print file", error);
    return NextResponse.json({ error: "Could not open print file." }, { status: 500 });
  }
}
