import { NextResponse } from "next/server";
import type { RowDataPacket } from "mysql2";
import { db } from "@/lib/db";
import { findOwnerShop, getOwnerQueue } from "@/lib/owner-data";
import { canOperateCounter, getOwnerSession } from "@/lib/session";

export async function GET() {
  const session = await getOwnerSession();
  if (!canOperateCounter(session)) return NextResponse.json({ error: "Sign in to view the counter display." }, { status: 401 });
  try {
    const shop = await findOwnerShop(session.userId);
    if (!shop) return NextResponse.json({ error: "Shop not found." }, { status: 404 });
    const [data, [ready]] = await Promise.all([
      getOwnerQueue(shop.shopId, { includeFiles: false }),
      db.query<(RowDataPacket & { job_code: string })[]>(`SELECT job_code FROM print_jobs
        WHERE shop_id = ? AND status = 'ready_for_pickup' AND updated_at > ? ORDER BY updated_at DESC, id DESC LIMIT 12`, [shop.shopId, new Date(Date.now() - 24 * 60 * 60 * 1000)]),
    ]);
    const entries = data.queue.filter((job) => !job.filesUnavailable || job.print?.status === "Printing").map((job) => ({ code: job.job_code, status: job.dispatch?.held || job.dispatch?.state === "review" || job.dispatch?.state === "failed"
      ? "Check with the counter" : job.status === "printing" || job.print?.status === "Printing" ? "Printing" : "Waiting to print" }));
    return NextResponse.json({ shopName: shop.shopName, entries, ready: ready.map((job) => job.job_code) }, { headers: { "Cache-Control": "no-store" } });
  } catch (failure) {
    console.error("Could not load counter display", failure);
    return NextResponse.json({ error: "Could not refresh the counter display." }, { status: 503 });
  }
}
