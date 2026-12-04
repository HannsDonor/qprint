import { NextResponse } from "next/server";
import type { ResultSetHeader, RowDataPacket } from "mysql2";
import { findOrderByPickup, newPickupDetails, readTrackingLink, trackingExpiry } from "@/lib/pickup-order";
import { paymentDeadline } from "@/lib/order-retention";
import { printTransaction } from "@/lib/print-dispatch";
import { reusableDocuments } from "@/lib/reprint-documents";
import { isSameOrigin } from "@/lib/same-origin";

const headers = { "Cache-Control": "private, no-store" };

export async function POST(request: Request) {
  if (!isSameOrigin(request)) return NextResponse.json({ error: "Open the original tracking link to print again." }, { status: 403, headers });
  const pickup = readTrackingLink(await request.json().catch(() => null));
  const invalid = () => NextResponse.json({ error: "This order link is invalid or expired." }, { status: 404, headers });
  if (!pickup) return invalid();

  try {
    return await printTransaction(async (connection) => {
      const original = await findOrderByPickup(connection, pickup, true);
      if (!original || trackingExpiry(original).getTime() <= Date.now()) return invalid();
      const saved = original.status === "completed" ? await reusableDocuments(connection, original.id, true) : null;
      const [[settings]] = saved ? await connection.query<(RowDataPacket & {
        paper_size: string; color_mode: string; copies: number; orientation: string; paper_runs: unknown;
      })[]>("SELECT paper_size, color_mode, copies, orientation, paper_runs FROM print_settings WHERE job_id = ?", [original.id]) : [[]];
      if (!saved || !settings || saved.expiresAt.getTime() <= Date.now()) {
        return NextResponse.json({ error: "These files are unavailable for reprinting. Upload your own copies to start a new order." }, { status: 409, headers });
      }

      const { jobCode, qrToken, qrTokenHash } = newPickupDetails();
      const expiresAt = new Date(Math.min(saved.expiresAt.getTime(), paymentDeadline(new Date()).getTime()));
      const [job] = await connection.execute<ResultSetHeader>(`INSERT INTO print_jobs
        (job_code, customer_id, shop_id, status, qr_token_hash, expires_at)
        VALUES (?, NULL, NULL, 'awaiting_payment', ?, ?)`, [jobCode, qrTokenHash, expiresAt]);
      for (const file of saved.files) {
        const ranges = typeof file.page_ranges === "string" ? file.page_ranges : JSON.stringify(file.page_ranges);
        await connection.execute(`INSERT INTO documents
          (job_id, original_filename, stored_filename, file_path, file_size, mime_type, page_count, page_ranges, expires_at, source_document_id)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, [
          job.insertId, file.original_filename, file.stored_filename, file.file_path, file.file_size,
          file.mime_type, file.page_count, ranges, expiresAt, file.source_document_id ?? file.id,
        ]);
      }
      await connection.execute(`INSERT INTO print_settings (job_id, paper_size, color_mode, copies, orientation)
        VALUES (?, ?, ?, ?, ?)`, [job.insertId, settings.paper_size, settings.color_mode, settings.copies, settings.orientation]);
      if (settings.paper_runs) {
        const paperRuns = typeof settings.paper_runs === "string" ? settings.paper_runs : JSON.stringify(settings.paper_runs);
        await connection.execute("UPDATE print_settings SET paper_runs = ? WHERE job_id = ?", [paperRuns, job.insertId]);
      }
      await connection.execute(`INSERT INTO job_status_history (job_id, previous_status, new_status, remarks)
        VALUES (?, NULL, 'awaiting_payment', 'Customer requested a reprint while files were still available.')`, [job.insertId]);
      return NextResponse.json({ jobCode, qrToken, expiresAt: expiresAt.toISOString() }, { status: 201, headers });
    });
  } catch (error) {
    if ((error as { code?: string }).code !== "ER_BAD_FIELD_ERROR") console.error("Could not create QPrint reprint", error);
    return NextResponse.json({ error: "Could not create a reprint. You can upload your files to start a new order." }, { status: 503, headers });
  }
}
