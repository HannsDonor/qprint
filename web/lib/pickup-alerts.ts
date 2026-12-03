import "server-only";
import type { ResultSetHeader, RowDataPacket } from "mysql2/promise";
import { db } from "@/lib/db";
import { pickupPushPublicKey, readPickupSubscription, sendPickupPush } from "@/lib/pickup-web-push";

type PendingAlert = RowDataPacket & {
  job_id: number; job_code: string; endpoint_hash: string; expires_at: Date; subscription: unknown;
};

export async function deliverPickupAlerts(jobId?: number) {
  try {
    const now = new Date();
    if (jobId === undefined) {
      await db.execute(`DELETE a FROM order_pickup_alerts a JOIN print_jobs j ON j.id = a.job_id
        WHERE a.expires_at <= ? OR j.status IN ('completed', 'cancelled', 'expired')
          OR (j.status = 'awaiting_payment' AND j.expires_at <= ?)`, [now, now]);
    }
    if (!pickupPushPublicKey()) return;
    const [pending] = await db.query<PendingAlert[]>(`SELECT a.job_id, j.job_code, a.endpoint_hash, a.expires_at, a.subscription
      FROM order_pickup_alerts a JOIN print_jobs j ON j.id = a.job_id
      WHERE j.status = 'ready_for_pickup' AND a.expires_at > ? AND a.next_attempt_at <= ?
        ${jobId === undefined ? "" : "AND a.job_id = ?"}
      ORDER BY a.next_attempt_at LIMIT 12`, jobId === undefined ? [now, now] : [now, now, jobId]);
    await Promise.all(pending.map(async (alert) => {
      const key = [alert.job_id, alert.endpoint_hash];
      const [claim] = await db.execute<ResultSetHeader>(`UPDATE order_pickup_alerts a JOIN print_jobs j ON j.id = a.job_id
        SET a.next_attempt_at = ?
        WHERE a.job_id = ? AND a.endpoint_hash = ? AND a.next_attempt_at <= ? AND j.status = 'ready_for_pickup'`,
      [new Date(now.getTime() + 60_000), ...key, now]);
      if (!claim.affectedRows) return;
      const subscription = readPickupSubscription(alert.subscription);
      const ttl = Math.min(900, Math.max(0, Math.ceil((alert.expires_at.getTime() - Date.now()) / 1_000)));
      const status = subscription && ttl ? await sendPickupPush(subscription, alert.job_code, ttl).catch(() => 503) : 400;
      if ((status >= 200 && status < 300) || (status >= 400 && status < 500 && status !== 429)) {
        await db.execute("DELETE FROM order_pickup_alerts WHERE job_id = ? AND endpoint_hash = ?", key);
      }
    }));
  } catch (error) {
    if ((error as { code?: string }).code !== "ER_NO_SUCH_TABLE") console.error("Could not process QPrint pickup alerts", (error as Error).name);
  }
}
