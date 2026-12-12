import "server-only";
import { randomBytes } from "node:crypto";
import { PDFDocument } from "pdf-lib";
import type { Pool, PoolConnection, RowDataPacket } from "mysql2/promise";
import { db } from "@/lib/db";
import { printableOrderFilesSql } from "@/lib/document-cleanup";
import { readOrderDocument } from "@/lib/document-storage";
import { planPrintBatch, printBatchLookahead } from "@/lib/print-batch";
import { readPaperRuns, type PaperRun } from "@/lib/paper-runs";
import { pageNumbers, printColors, type PrintColor } from "@/lib/print-colors";
import { appendPrintPages, maxAutomaticPdfBytes, type PrintRange } from "@/lib/print-pdf";
import type { DispatchState, PrintCancellation, PrinterView } from "@/lib/print-queue";

export type DispatchRow = RowDataPacket & {
  job_id: number; attempt_id: string; lease: string | null; state: DispatchState; updated_ms: number; error: string | null;
  held_ms?: number | null;
  reader_run_id?: string | null;
  reprint_pages?: number[] | null;
  cancellation?: PrintCancellation | null;
};

const printAttemptTimeoutMs = 180_000;

export function effectivePrintState(row: Pick<DispatchRow, "state" | "updated_ms">, now = Date.now()): DispatchState {
  if (row.state === "preparing" && now - row.updated_ms > printAttemptTimeoutMs) return "failed";
  if (row.state === "sending" && now - row.updated_ms > printAttemptTimeoutMs) return "review";
  return row.state;
}

export const canceledBeforeSending = "Print canceled before sending to Windows.";
export const busyDispatchStates: DispatchState[] = ["requested", "preparing", "sending"];

export function printDispatchBusy(row: Pick<DispatchRow, "state" | "updated_ms" | "cancellation">) {
  return row.cancellation === "requested" || busyDispatchStates.includes(effectivePrintState(row));
}

export function blocksAutoPrint(row: Pick<DispatchRow, "state" | "updated_ms" | "held_ms" | "cancellation">, now = Date.now()) {
  return !row.held_ms && row.cancellation !== "canceled" && effectivePrintState(row, now) === "review";
}

export function awaitingSpoolerUpdate(
  attempts: Pick<DispatchRow, "state" | "updated_ms">[], lastSeen: number, now = Date.now(),
) {
  return attempts.some((attempt) => attempt.state === "submitted"
    && (lastSeen <= attempt.updated_ms || now - attempt.updated_ms < 4_000));
}

export async function readPrintAutomation(shopId: number, connection: Pick<Pool, "query"> = db) {
  try {
    const [[row]] = await connection.query<(RowDataPacket & { enabled: number; batch_job_ids: unknown; loaded_paper: string | null })[]>(
      "SELECT enabled, batch_job_ids, loaded_paper FROM shop_print_automation WHERE shop_id = ?", [shopId],
    );
    const saved = row?.batch_job_ids;
    const batchIds = Array.isArray(saved) ? saved.filter((id): id is number => Number.isSafeInteger(id) && id > 0).slice(0, 4) : [];
    return { enabled: Boolean(row?.enabled), batchIds, loadedPaper: row?.loaded_paper ?? null };
  } catch (failure) {
    const { code } = failure as { code?: string };
    if (code === "ER_NO_SUCH_TABLE") return undefined;
    if (code !== "ER_BAD_FIELD_ERROR") throw failure;
    // Without loaded_paper there is no safe way to resume unattended printing.
    return undefined;
  }
}

export const currentPaperSql = "COALESCE(JSON_UNQUOTE(JSON_EXTRACT(p.paper_runs, CONCAT('$[', p.paper_run_index, '].paper'))), p.paper_size)";
export const paidQueueOrderSql = "(j.print_type = 'priority') DESC, j.paid_at ASC, j.id ASC";

export async function readCurrentPaperRun(connection: Pick<Pool, "query">, jobId: number) {
  const [[settings]] = await connection.query<(RowDataPacket & { paper_runs: PaperRun[] | string | null; paper_run_index: number })[]>(
    "SELECT paper_runs, paper_run_index FROM print_settings WHERE job_id = ?", [jobId],
  );
  const runs = readPaperRuns(settings?.paper_runs);
  if (!runs.length) return null;
  const index = settings.paper_run_index;
  const run = runs[index];
  if (!run) throw new Error("The current paper run is missing.");
  return { ...run, index, total: runs.length };
}

export async function confirmLoadedPaper(connection: PoolConnection, shopId: number, paper: string) {
  await connection.execute(`INSERT INTO shop_print_automation (shop_id, enabled, loaded_paper) VALUES (?, FALSE, ?)
    ON DUPLICATE KEY UPDATE loaded_paper = ?`, [shopId, paper, paper]);
}

export async function clearLoadedPaper(connection: PoolConnection, shopId: number) {
  try {
    await connection.execute("UPDATE shop_print_automation SET loaded_paper = NULL, batch_job_ids = NULL WHERE shop_id = ? AND (loaded_paper IS NOT NULL OR batch_job_ids IS NOT NULL)", [shopId]);
  } catch (failure) {
    if (!["ER_NO_SUCH_TABLE", "ER_BAD_FIELD_ERROR"].includes((failure as { code?: string }).code ?? "")) throw failure;
  }
}

export function paperRunCanBeChecked(dispatch: DispatchRow | undefined, printer: PrinterView | null, lastSeen: number) {
  return Boolean(dispatch && dispatch.cancellation !== "requested"
    && (dispatch.state === "submitted" || dispatch.state === "review" || effectivePrintState(dispatch) === "review")
    && printer && ["No issue reported", "Printing"].includes(printer.status)
    && printer.jobs.every((job) => job.status === "Driver reports printed" || job.status === "Canceled")
    && !awaitingSpoolerUpdate([dispatch], lastSeen));
}

async function paidPrintCandidates(shopId: number, connection: Pick<Pool, "query">, limit: number, reserved?: number[]) {
  const [jobs] = await connection.query<(RowDataPacket & {
    id: number; job_code: string; paper: string; color: string; copies: number; orientation: string; mixedPaper: number; priority: number;
  })[]>(`SELECT j.id, j.job_code, ${currentPaperSql} AS paper, p.color_mode AS color, p.copies, p.orientation, (j.print_type = 'priority') AS priority,
      p.paper_runs IS NOT NULL AS mixedPaper
    FROM print_jobs j JOIN print_settings p ON p.job_id = j.id
    LEFT JOIN shop_print_dispatches d ON d.job_id = j.id
    LEFT JOIN shop_printer_job_links l ON l.job_id = j.id
    WHERE j.shop_id = ? AND j.status = 'queued' AND j.paid_at IS NOT NULL AND d.job_id IS NULL AND l.job_id IS NULL
      AND (${printableOrderFilesSql})
    ${reserved ? "AND j.id IN (?)" : ""} ORDER BY ${paidQueueOrderSql} LIMIT ?`,
    reserved ? [shopId, new Date(), reserved, limit] : [shopId, new Date(), limit]);
  return jobs.map((job) => ({ ...job, priority: Boolean(job.priority) }));
}

export async function nextPaidPrint(shopId: number, connection: PoolConnection) {
  const [job] = await paidPrintCandidates(shopId, connection, 1);
  return job;
}

// A retry or a reader returning a job before sending takes precedence over the next batch.
export async function nextRequestedPrint(shopId: number, connection: PoolConnection) {
  const [[request]] = await connection.query<(DispatchRow & {
    id: number; job_code: string; paper: string; color: string; copies: number; orientation: string; mixedPaper: number;
  })[]>(`SELECT d.*, d.job_id AS id, j.job_code,
      ${currentPaperSql} AS paper, p.color_mode AS color, p.copies, p.orientation, p.paper_runs IS NOT NULL AS mixedPaper
    FROM shop_print_dispatches d JOIN print_jobs j ON j.id = d.job_id JOIN print_settings p ON p.job_id = j.id
    LEFT JOIN shop_printer_job_links l ON l.job_id = j.id
    WHERE d.shop_id = ? AND d.state = 'requested' AND j.paid_at IS NOT NULL AND j.status IN ('queued','printing') AND l.job_id IS NULL
      AND (${printableOrderFilesSql})
    ORDER BY d.updated_ms, d.job_id LIMIT 1`, [shopId, new Date()]);
  return request;
}

export async function nextPaidBatch(shopId: number, connection: Pick<Pool, "query">, reserved: number[]) {
  const waiting = await paidPrintCandidates(shopId, connection, printBatchLookahead);
  if (!waiting.length || waiting[0].priority || !reserved.length) return planPrintBatch(waiting, []);
  const remaining = await paidPrintCandidates(shopId, connection, reserved.length, reserved);
  return planPrintBatch([...waiting, ...remaining], reserved);
}

export async function reconcileReaderRun(connection: PoolConnection, shopId: number, runId: string) {
  const now = Date.now();
  const expiredBefore = now - printAttemptTimeoutMs;
  await connection.execute(`UPDATE shop_print_dispatches d JOIN print_jobs j ON j.id = d.job_id
    SET d.state = 'requested', d.lease = NULL, d.reader_run_id = NULL, d.error = NULL, d.updated_ms = ?
    WHERE d.shop_id = ? AND j.status IN ('queued','printing') AND d.state = 'preparing'
      AND (d.reader_run_id <> ? OR (d.reader_run_id IS NULL AND d.updated_ms < ?))`, [now, shopId, runId, expiredBefore]);
  await connection.execute(`UPDATE shop_print_dispatches d JOIN print_jobs j ON j.id = d.job_id
    SET d.state = 'review', d.lease = NULL, d.reader_run_id = NULL,
        d.error = 'The reader restarted after sending began. Check the printed output.', d.updated_ms = ?
    WHERE d.shop_id = ? AND j.status IN ('queued','printing') AND d.state = 'sending'
      AND (d.reader_run_id <> ? OR (d.reader_run_id IS NULL AND d.updated_ms < ?))`, [now, shopId, runId, expiredBefore]);
}

export function newAttemptId() { return randomBytes(16).toString("hex"); }

export async function printTransaction<T>(run: (connection: PoolConnection) => Promise<T>) {
  const connection = await db.getConnection();
  try {
    await connection.beginTransaction();
    const result = await run(connection);
    await connection.commit();
    return result;
  } catch (failure) {
    await connection.rollback();
    throw failure;
  } finally {
    connection.release();
  }
}

export async function printDocuments(jobId: number, connection: Pick<Pool, "query"> = db) {
  const [files] = await connection.query<(RowDataPacket & { file_path: string; original_filename: string; deleted_at: Date | null;
    expires_at: Date | null; page_count: number; page_ranges: PrintRange[] | string | null })[]>(`SELECT original_filename, file_path, deleted_at, expires_at, page_count, page_ranges
    FROM documents WHERE job_id = ? ORDER BY id`, [jobId]);
  const now = new Date();
  if (!files.length || files.some((file) => file.deleted_at || (file.expires_at && file.expires_at <= now))) {
    throw new Error("Original files have expired or are unavailable.");
  }
  if (files.some((file) => !/\.pdf$/i.test(file.original_filename))) throw new Error("Automatic printing needs a PDF for every file.");
  return files;
}

export async function mixedPageColors(jobId: number, connection: PoolConnection, selection?: number[] | null) {
  const files = await printDocuments(jobId, connection);
  const sequence: PrintColor[] = [];
  for (const file of files) {
    const ranges = typeof file.page_ranges === "string" ? JSON.parse(file.page_ranges) as PrintRange[] : file.page_ranges;
    if (!ranges?.length) throw new Error("Color settings are missing for this order.");
    let previousEnd = 0;
    for (const { start, end, color } of ranges) {
      if (!color || !printColors.includes(color) || !Number.isInteger(start) || !Number.isInteger(end)
        || start <= previousEnd || end < start || end > file.page_count) throw new Error("Color settings are invalid for this order.");
      for (let page = start; page <= end; page++) sequence.push(color);
      previousEnd = end;
    }
  }
  if (new Set(sequence).size !== 2) throw new Error("Mixed print settings are incomplete for this order.");
  return selection ? selection.map((page) => sequence[page - 1]) : sequence;
}

export async function buildPrintPdf(jobId: number, selection?: number[] | null, connection: Pick<Pool, "query"> = db) {
  const files = await printDocuments(jobId, connection);
  const output = await PDFDocument.create();
  let offset = 0;
  for (const file of files) {
    const ranges: PrintRange[] | null = typeof file.page_ranges === "string" ? JSON.parse(file.page_ranges) : file.page_ranges;
    let selected = ranges ?? [];
    if (selection) {
      const pages = pageNumbers(ranges ?? []);
      selected = selection.filter((page) => page > offset && page <= offset + pages.length)
        .map((page) => ({ start: pages[page - offset - 1], end: pages[page - offset - 1] }));
      offset += pages.length;
      if (!selected.length) continue;
    }
    const bytes = await readOrderDocument(file.file_path);
    if (!bytes) throw new Error("Original file is unavailable.");
    await appendPrintPages(output, bytes, selected);
  }
  if (selection && output.getPageCount() !== selection.length) throw new Error("The selected reprint pages are unavailable.");
  const data = await output.save();
  if (data.byteLength > maxAutomaticPdfBytes) throw new Error("The selected PDF is too large to send as one batch.");
  return new Uint8Array(data);
}
