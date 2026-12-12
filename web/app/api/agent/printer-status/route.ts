import { NextResponse } from "next/server";
import type { RowDataPacket } from "mysql2";
import { db } from "@/lib/db";
import { forgetPaper } from "@/lib/print-batch";
import { clearLoadedPaper, printTransaction } from "@/lib/print-dispatch";
import { printerTokenHash, readPrinterReport, type PrinterMonitorRow } from "@/lib/printer-monitor";

const maxReportBytes = 40_000;

export async function POST(request: Request) {
  const token = request.headers.get("authorization")?.match(/^Bearer ([\w-]{43})$/)?.[1];
  if (!token) return NextResponse.json({ error: "A printer reader token is required." }, { status: 401 });
  if (Number(request.headers.get("content-length")) > maxReportBytes) return NextResponse.json({ error: "Printer report is too large." }, { status: 413 });

  const report = await parseReport(request);
  if (report === "too large") return NextResponse.json({ error: "Printer report is too large." }, { status: 413 });
  if (!report) return NextResponse.json({ error: "Invalid printer report." }, { status: 400 });
  try {
    const hash = printerTokenHash(token);
    // Publish the new printer and invalidate the old tray under the same lock as claims.
    const saved = await printTransaction(async (connection) => {
      const [[previous]] = await connection.query<(RowDataPacket & PrinterMonitorRow & { shop_id: number })[]>(
        "SELECT shop_id, snapshot FROM shop_printer_monitors WHERE token_hash = ? FOR UPDATE", [hash]);
      if (!previous) return false;
      if (forgetPaper(previous.snapshot, report)) await clearLoadedPaper(connection, previous.shop_id);
      await connection.execute("UPDATE shop_printer_monitors SET snapshot = ?, last_seen_ms = ? WHERE shop_id = ?",
        [JSON.stringify(report), Date.now(), previous.shop_id]);
      return true;
    });
    if (!saved) return NextResponse.json({ error: "Printer reader token was not recognized." }, { status: 401 });
    const canceled = report.jobs.flatMap((job) => job.status === "Canceled" && job.orderCode ? [job.orderCode] : []);
    if (canceled.length) {
      try {
        await db.query(`UPDATE shop_print_dispatches d
          JOIN print_jobs j ON j.id = d.job_id
          JOIN shop_printer_monitors m ON m.shop_id = d.shop_id
          SET d.state = 'review', d.updated_ms = ?, d.error = 'Windows canceled this print. Check the paper output before retrying.'
          WHERE m.token_hash = ? AND d.state = 'submitted' AND j.status = 'printing' AND j.job_code IN (?)`,
          [Date.now(), hash, canceled]);
      } catch (failure) {
        if ((failure as { code?: string }).code !== "ER_NO_SUCH_TABLE") throw failure;
      }
    }
    const printed = report.jobs.flatMap((job) => job.status === "Driver reports printed" && job.orderCode ? [job.orderCode] : []);
    if (printed.length) {
      try {
        await db.query(`UPDATE shop_print_dispatches d
          JOIN print_jobs j ON j.id = d.job_id JOIN shop_printer_monitors m ON m.shop_id = d.shop_id
          SET d.driver_completed_ms = d.updated_ms
          WHERE m.token_hash = ? AND d.state = 'submitted' AND j.status = 'printing' AND j.job_code IN (?)
            AND (d.driver_completed_ms IS NULL OR d.driver_completed_ms <> d.updated_ms)`, [hash, printed]);
      } catch (failure) {
        if (!["ER_NO_SUCH_TABLE", "ER_BAD_FIELD_ERROR"].includes((failure as { code?: string }).code ?? "")) throw failure;
      }
    }
    let printerName: string | null | undefined;
    if (report.installed) {
      try {
        const [[monitor]] = await db.query<(RowDataPacket & { selected_printer_name: string | null })[]>(
          "SELECT selected_printer_name FROM shop_printer_monitors WHERE token_hash = ?", [hash],
        );
        printerName = monitor?.selected_printer_name;
      } catch (failure) {
        if ((failure as { code?: string }).code !== "ER_BAD_FIELD_ERROR") throw failure;
      }
    }
    let cancelPrint: { attemptId: string; jobCode: string } | undefined;
    if (report.canCancelPrint && (!printerName || report.name === printerName)) {
      try {
        const [[pending]] = await db.query<(RowDataPacket & { attemptId: string; jobCode: string })[]>(`SELECT d.attempt_id AS attemptId, j.job_code AS jobCode
          FROM shop_print_dispatches d JOIN print_jobs j ON j.id = d.job_id
          JOIN shop_printer_monitors m ON m.shop_id = d.shop_id
          WHERE m.token_hash = ? AND d.cancellation = 'requested' AND j.status IN ('queued','printing')
          ORDER BY d.updated_ms, d.job_id LIMIT 1`, [hash]);
        cancelPrint = pending;
      } catch (failure) {
        if (!["ER_NO_SUCH_TABLE", "ER_BAD_FIELD_ERROR"].includes((failure as { code?: string }).code ?? "")) throw failure;
      }
    }
    if (printerName || cancelPrint) return NextResponse.json({ printerName, cancelPrint }, { headers: { "Cache-Control": "no-store" } });
    return new Response(null, { status: 204 });
  } catch (error) {
    console.error("Could not save printer report", error);
    return NextResponse.json({ error: "Could not save printer report." }, { status: 503 });
  }
}

async function parseReport(request: Request) {
  const reader = request.body?.getReader();
  if (!reader) return null;
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > maxReportBytes) {
        await reader.cancel().catch(() => undefined);
        return "too large";
      }
      chunks.push(value);
    }
    return readPrinterReport(JSON.parse(Buffer.concat(chunks, bytes).toString("utf8")));
  } catch {
    return null;
  } finally {
    reader.releaseLock();
  }
}
