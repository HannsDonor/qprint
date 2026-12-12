import { createHash } from "node:crypto";
import { NextResponse } from "next/server";
import type { RowDataPacket } from "mysql2";
import { findOrderByPickup, readTrackingLink, trackingExpiry } from "@/lib/pickup-order";
import { printTransaction } from "@/lib/print-dispatch";
import { pickupPushPublicKey, readPickupSubscription, readPushEndpoint } from "@/lib/pickup-web-push";
import { isSameOrigin } from "@/lib/same-origin";

const headers = { "Cache-Control": "private, no-store" };

export async function POST(request: Request) {
  if (!isSameOrigin(request)) return NextResponse.json({ error: "Open the order link to update notifications." }, { status: 403, headers });
  const body = await request.json().catch(() => null);
  const pickup = readTrackingLink(body);
  const subscription = body?.enabled === true ? readPickupSubscription(body.subscription) : null;
  const endpoint = subscription?.endpoint ?? body?.endpoint;
  if (!pickup || !readPushEndpoint(endpoint) || (body?.enabled !== false && !subscription)) {
    return NextResponse.json({ error: "This browser could not set up order notifications." }, { status: 400, headers });
  }
  try {
    return await printTransaction(async (connection) => {
      const job = await findOrderByPickup(connection, pickup, true);
      const expiresAt = job ? trackingExpiry(job) : null;
      const now = new Date();
      if (!job || !expiresAt || expiresAt <= now) {
        return NextResponse.json({ error: "This order link is invalid or expired." }, { status: 404, headers });
      }
      const hash = createHash("sha256").update(endpoint).digest("hex");
      if (body.enabled === false) {
        await connection.execute("DELETE FROM order_pickup_alerts WHERE job_id = ? AND endpoint_hash = ?", [job.id, hash]);
        return NextResponse.json({ ok: true }, { headers });
      }
      if (!pickupPushPublicKey() || !["awaiting_payment", "paid", "queued", "printing"].includes(job.status)
        || (job.status === "awaiting_payment" && job.expires_at && job.expires_at <= now)) {
        return NextResponse.json({ error: "Notifications are unavailable for this order now. Refresh to see its latest status." }, { status: 409, headers });
      }
      await connection.execute("DELETE FROM order_pickup_alerts WHERE job_id = ? AND expires_at <= ?", [job.id, now]);
      const [existing] = await connection.query<(RowDataPacket & { endpoint_hash: string })[]>(
        "SELECT endpoint_hash FROM order_pickup_alerts WHERE job_id = ?", [job.id],
      );
      if (existing.length >= 3 && !existing.some((entry) => entry.endpoint_hash === hash)) {
        return NextResponse.json({ error: "Notifications are already enabled on three devices for this order." }, { status: 409, headers });
      }
      await connection.execute(`INSERT INTO order_pickup_alerts
        (job_id, endpoint_hash, subscription, expires_at, next_attempt_at) VALUES (?, ?, ?, ?, ?) AS incoming
        ON DUPLICATE KEY UPDATE subscription = incoming.subscription, expires_at = incoming.expires_at`,
      [job.id, hash, JSON.stringify(subscription), expiresAt, now]);
      return NextResponse.json({ ok: true, expiresAt: expiresAt.toISOString() }, { headers });
    });
  } catch (error) {
    if ((error as { code?: string }).code !== "ER_NO_SUCH_TABLE") console.error("Could not change pickup alerts", (error as Error).name);
    return NextResponse.json({ error: "Order notifications are unavailable right now. Your tracking link still works." }, { status: 503, headers });
  }
}
