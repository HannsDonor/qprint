import { after, NextResponse } from "next/server";
import type { RowDataPacket } from "mysql2";
import { db } from "@/lib/db";
import { scheduleCollectedDocumentCleanup } from "@/lib/document-cleanup";
import { findOwnerShop } from "@/lib/owner-data";
import { getPrinterMonitor } from "@/lib/printer-monitor";
import { busyDispatchStates, effectivePrintState, type DispatchRow } from "@/lib/print-dispatch";
import { isSameOrigin } from "@/lib/same-origin";
import { canOperateCounter, getOwnerSession } from "@/lib/session";
import { deliverPickupAlerts } from "@/lib/pickup-alerts";

export async function POST(request: Request) {
  const session = await getOwnerSession();
  if (!isSameOrigin(request) || !canOperateCounter(session)) return NextResponse.json({ error: "Sign in to operate the print queue." }, { status: 403 });
  const body = await request.json().catch(() => null);
  const jobId = body?.jobId;
  const action = body?.action;
  const spoolKey = body?.spoolKey;
  const validLink = action === "link" && typeof spoolKey === "string" && /^[a-f0-9]{32}$/.test(spoolKey);
  if (!Number.isSafeInteger(jobId) || jobId < 1 || (action !== "ready" && action !== "collect" && !validLink)) {
    return NextResponse.json({ error: "Choose a queue action and a valid job." }, { status: 400 });
  }

  try {
    const shop = await findOwnerShop(session.userId);
    if (!shop) return NextResponse.json({ error: "Shop not found." }, { status: 404 });
    const connection = await db.getConnection();
    try {
      await connection.beginTransaction();
      const monitor = action === "link" ? await getPrinterMonitor(shop.shopId, connection, true) : null;
      const [rows] = await connection.query<(RowDataPacket & { status: string; paid_at: Date })[]>(`SELECT status, paid_at FROM print_jobs
        WHERE id = ? AND shop_id = ? AND paid_at IS NOT NULL FOR UPDATE`, [jobId, shop.shopId]);
      const job = rows[0];
      if (action === "collect") {
        if (job?.status === "ready_for_pickup") {
          const collectedAt = new Date();
          await scheduleCollectedDocumentCleanup(connection, jobId, job.paid_at, collectedAt);
          await connection.execute(`UPDATE print_jobs SET status = 'completed', completed_at = ? WHERE id = ?`, [collectedAt, jobId]);
          await connection.execute(`INSERT INTO job_status_history (job_id, previous_status, new_status, changed_by, remarks)
            VALUES (?, 'ready_for_pickup', 'completed', ?, 'Staff handed the printed order to the customer.')`, [jobId, session.userId]);
        } else if (job?.status !== "completed") {
          await connection.rollback();
          return NextResponse.json({ error: "This order must be ready for pickup before it can be marked collected." }, { status: 409 });
        }
        await connection.commit();
        return NextResponse.json({ ok: true });
      }
      if (action === "ready" && job?.status === "ready_for_pickup") {
        await connection.commit();
        return NextResponse.json({ ok: true });
      }
      if (!job || !["queued", "printing"].includes(job.status)) {
        await connection.rollback();
        return NextResponse.json({ error: "This order is no longer in the paid queue." }, { status: 409 });
      }

      if (action === "link") {
        const printer = monitor?.printer;
        if (!printer?.jobs.some((entry) => entry.key === spoolKey)) {
          await connection.rollback();
          return NextResponse.json({ error: "That Windows job is no longer visible. Choose a current job." }, { status: 409 });
        }
        try {
          const [[dispatch]] = await connection.query<DispatchRow[]>(`SELECT state, updated_ms FROM shop_print_dispatches WHERE job_id = ? FOR UPDATE`, [jobId]);
          if (dispatch && busyDispatchStates.includes(effectivePrintState(dispatch))) {
            await connection.rollback();
            return NextResponse.json({ error: "Wait for the current print attempt before linking another Windows job." }, { status: 409 });
          }
        } catch (failure) {
          if ((failure as { code?: string }).code !== "ER_NO_SUCH_TABLE") throw failure;
        }
        // Replace only this order's link. The unique spool key prevents moving another order's link.
        await connection.execute(`DELETE FROM shop_printer_job_links WHERE job_id = ? AND shop_id = ?`, [jobId, shop.shopId]);
        await connection.execute(`INSERT INTO shop_printer_job_links (job_id, shop_id, spool_key) VALUES (?, ?, ?)`, [jobId, shop.shopId, spoolKey]);
      } else {
        try {
          const [dispatches] = await connection.query<DispatchRow[]>(`SELECT state, updated_ms FROM shop_print_dispatches WHERE job_id = ? FOR UPDATE`, [jobId]);
          if (dispatches[0] && busyDispatchStates.includes(effectivePrintState(dispatches[0]))) {
            await connection.rollback();
            return NextResponse.json({ error: "Wait for the print attempt to finish before marking it ready." }, { status: 409 });
          }
        } catch (failure) {
          if ((failure as { code?: string }).code !== "ER_NO_SUCH_TABLE") throw failure;
        }
        await connection.execute(`UPDATE print_jobs SET status = 'ready_for_pickup' WHERE id = ?`, [jobId]);
        await connection.execute(`INSERT INTO job_status_history (job_id, previous_status, new_status, changed_by, remarks)
          VALUES (?, ?, 'ready_for_pickup', ?, 'Staff checked the printed output.')`, [jobId, job.status, session.userId]);
      }
      await connection.commit();
      if (action === "ready") after(() => deliverPickupAlerts(jobId));
      return NextResponse.json({ ok: true });
    } catch (error) {
      await connection.rollback();
      if ((error as { code?: string }).code === "ER_DUP_ENTRY") {
        return NextResponse.json({ error: "This Windows job is already linked to another order." }, { status: 409 });
      }
      throw error;
    } finally {
      connection.release();
    }
  } catch (error) {
    console.error("Could not update print queue", error);
    return NextResponse.json({ error: "Could not update the print queue." }, { status: 500 });
  }
}
