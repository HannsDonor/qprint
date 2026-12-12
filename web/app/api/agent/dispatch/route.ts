import { randomBytes } from "node:crypto";
import { NextResponse } from "next/server";
import type { RowDataPacket } from "mysql2";
import { db } from "@/lib/db";
import { printableOrderFilesSql } from "@/lib/document-cleanup";
import { awaitingSpoolerUpdate, blocksAutoPrint, buildPrintPdf, currentPaperSql, effectivePrintState, mixedPageColors, newAttemptId, nextPaidBatch, nextPaidPrint, printerCanAccept, printTransaction, readCurrentPaperRun, readPrintAutomation, reconcileReaderRun, requiredPaperChange, type DispatchRow } from "@/lib/print-dispatch";
import { getPrinterMonitor, printerTokenHash } from "@/lib/printer-monitor";
import { buildPrinterTestPage, printerTestStatus, readPrinterTest } from "@/lib/printer-test";

const empty = () => new Response(null, { status: 204 });
const error = (message: string, status = 409) => NextResponse.json({ error: message }, { status });

export async function POST(request: Request) {
  const token = request.headers.get("authorization")?.match(/^Bearer ([\w-]{43})$/)?.[1];
  if (!token) return error("A printer reader token is required.", 401);
  const body = await request.json().catch(() => null);
  const action = body?.action;
  if (action !== "claim" && (!["pdf", "begin", "finish", "release", "progress", "cancel-result"].includes(action)
    || !/^[a-f\d]{32}$/.test(body?.attemptId ?? "") || (action !== "cancel-result" && !/^[a-f\d]{64}$/.test(body?.lease ?? "")))) {
    return error("Invalid print dispatch request.", 400);
  }
  if (action === "finish" && !["failed", "submitted", "review"].includes(body.state)) return error("Invalid print result.", 400);
  if (action === "cancel-result" && typeof body.canceled !== "boolean") return error("Invalid cancellation result.", 400);

  try {
    if (action === "pdf") {
      if (body.testPrint === true) {
        const [[test]] = await db.query<(RowDataPacket & Pick<DispatchRow, "state" | "updated_ms">)[]>(`SELECT t.state, t.updated_ms
          FROM shop_printer_tests t JOIN shop_printer_monitors m ON t.shop_id = m.shop_id
          WHERE m.token_hash = ? AND t.attempt_id = ? AND t.lease = ?`, [printerTokenHash(token), body.attemptId, body.lease]);
        if (!test || effectivePrintState(test) !== "preparing") return error("This test page is no longer available.");
        return new Response(new Uint8Array(await buildPrinterTestPage()), { headers: { "Content-Type": "application/pdf", "Cache-Control": "no-store" } });
      }
      const [dispatches] = await db.query<DispatchRow[]>(`SELECT d.* FROM shop_print_dispatches d
        JOIN shop_printer_monitors m ON m.shop_id = d.shop_id
        WHERE m.token_hash = ? AND d.attempt_id = ? AND d.lease = ?`, [printerTokenHash(token), body.attemptId, body.lease]);
      const dispatch = dispatches[0];
      if (!dispatch || effectivePrintState(dispatch) !== "preparing") return error("This print attempt is no longer available.");
      const run = await readCurrentPaperRun(db, dispatch.job_id);
      const pdf = await buildPrintPdf(dispatch.job_id, dispatch.reprint_pages ?? run?.pages);
      return new Response(pdf, { headers: { "Content-Type": "application/pdf", "Cache-Control": "no-store" } });
    }

    return await printTransaction(async (connection) => {
      const [monitors] = await connection.query<(RowDataPacket & { shop_id: number; last_seen_ms: number | null })[]>(`SELECT shop_id, last_seen_ms FROM shop_printer_monitors WHERE token_hash = ? FOR UPDATE`, [printerTokenHash(token)]);
      const shopId = monitors[0]?.shop_id;
      if (!shopId) return error("Printer reader token was not recognized.", 401);

      if (action === "cancel-result") {
        const message = body.canceled ? "Print canceled. Check the printed pages before retrying."
          : "Windows could not confirm the cancellation. Check the printer and printed pages.";
        await connection.execute(`UPDATE shop_print_dispatches SET cancellation = ?, state = 'review', lease = NULL, updated_ms = ?, error = ?
          WHERE shop_id = ? AND attempt_id = ? AND cancellation = 'requested'`,
        [body.canceled ? "canceled" : "unconfirmed", Date.now(), message, shopId, body.attemptId]);
        return empty();
      }

      if (action === "claim") {
        const automation = await readPrintAutomation(shopId, connection);
        const runId = typeof body.readerRunId === "string" && /^[a-f\d]{32}$/.test(body.readerRunId) ? body.readerRunId : null;
        if (runId && automation?.batchIds) await reconcileReaderRun(connection, shopId, runId);
        const { printer } = await getPrinterMonitor(shopId, connection);
        if (!printerCanAccept(printer)) return empty();
        const [inFlight] = await connection.query<DispatchRow[]>(`SELECT d.* FROM shop_print_dispatches d
          JOIN print_jobs j ON j.id = d.job_id
          WHERE d.shop_id = ? AND j.status IN ('queued','printing') AND d.state IN ('preparing','sending','failed','review','submitted')`, [shopId]);
        const now = Date.now();
        if (inFlight.some((row) => row.cancellation === "requested" || ["preparing", "sending"].includes(effectivePrintState(row, now)))) return empty();
        const test = await readPrinterTest(shopId, connection);
        const testState = test && printerTestStatus(test, now);
        if (testState === "preparing" || testState === "sending") return empty();
        // Wait for a new idle Windows report after the preceding job was handed to the spooler.
        if (awaitingSpoolerUpdate(test ? [...inFlight, test] : inFlight, monitors[0].last_seen_ms ?? 0, now)) return empty();

        const [candidates] = await connection.query<(DispatchRow & { id: number; job_code: string; paper: string; color: string; copies: number; orientation: string; mixedPaper: number })[]>(`SELECT d.*, d.job_id AS id, j.job_code,
          ${currentPaperSql} AS paper, p.color_mode AS color, p.copies, p.orientation, p.paper_runs IS NOT NULL AS mixedPaper
          FROM shop_print_dispatches d JOIN print_jobs j ON j.id = d.job_id JOIN print_settings p ON p.job_id = j.id
          LEFT JOIN shop_printer_job_links l ON l.job_id = j.id
          WHERE d.shop_id = ? AND d.state = 'requested' AND j.paid_at IS NOT NULL AND j.status IN ('queued','printing') AND l.job_id IS NULL
            AND (${printableOrderFilesSql})
          ORDER BY d.updated_ms, d.job_id LIMIT 1`, [shopId, new Date(now)]);
        const requested = candidates[0];
        if (!requested && test && testState === "requested" && body.testPrint === true && printer?.canTestPrint) {
          const lease = randomBytes(32).toString("hex");
          await connection.execute(`UPDATE shop_printer_tests SET state = 'preparing', lease = ?, updated_ms = ? WHERE shop_id = ?`, [lease, now, shopId]);
          return NextResponse.json({ testPrint: true, attemptId: test.attempt_id, lease, jobCode: "QPrint test page",
            settings: { paper: "A4", color: "black_white", copies: 1, orientation: "portrait" } });
        }
        const currentReader = printer?.mixedColor === true && body.mixedColor === true;
        const canAutoPrint = !requested && currentReader && automation?.enabled
          && !inFlight.some((row) => blocksAutoPrint(row, now));
        const batch = canAutoPrint && automation?.batchIds ? await nextPaidBatch(shopId, connection, automation.batchIds) : null;
        const autoJob = batch ? batch[0] : canAutoPrint ? await nextPaidPrint(shopId, connection) : undefined;
        if (autoJob && requiredPaperChange(automation?.loadedPaper, autoJob)) return empty();
        const job = requested ?? autoJob;
        if (!job || (job.color === "mixed" && !currentReader)) return empty();
        const jobId = job.id;
        const attemptId = requested?.attempt_id ?? newAttemptId();
        const lease = randomBytes(32).toString("hex");
        const selection = requested?.reprint_pages;
        const run = job.mixedPaper ? await readCurrentPaperRun(connection, jobId) : null;
        if (run && requiredPaperChange(automation?.loadedPaper, job)) return empty();
        const selectedPages = selection ?? run?.pages;
        let color = job.color;
        let pageColors;
        let failureMessage = null;
        try {
          if (color === "mixed") {
            pageColors = await mixedPageColors(jobId, connection, selectedPages);
            if (selectedPages && new Set(pageColors).size === 1) {
              color = pageColors[0];
              pageColors = undefined;
            }
          }
        } catch (failure) {
          failureMessage = failure instanceof Error ? failure.message.slice(0, 240) : "Could not read the color pages.";
        }
        const state = failureMessage ? "failed" : "preparing";
        await connection.execute(`INSERT INTO shop_print_dispatches (job_id, shop_id, attempt_id, lease, state, updated_ms, error)
          VALUES (?, ?, ?, ?, ?, ?, ?) ON DUPLICATE KEY UPDATE lease = ?, state = ?, updated_ms = ?, error = ?`,
          [jobId, shopId, attemptId, lease, state, now, failureMessage, lease, state, now, failureMessage]);
        if (automation?.batchIds) {
          await connection.execute("UPDATE shop_print_dispatches SET reader_run_id = ? WHERE job_id = ?", [runId, jobId]);
          if (batch) {
            await connection.execute("UPDATE shop_print_automation SET batch_job_ids = ? WHERE shop_id = ?",
              [JSON.stringify(batch.slice(1).map((entry) => entry.id)), shopId]);
          }
        }
        if (failureMessage) return empty();
        return NextResponse.json({ attemptId, lease, jobCode: job.job_code,
          settings: { paper: job.paper, color, copies: selection ? 1 : run?.copies ?? job.copies,
            orientation: run?.orientation ?? job.orientation, pageColors } });
      }

      if (body.testPrint === true) {
        const test = await readPrinterTest(shopId, connection);
        if (!test || test.attempt_id !== body.attemptId || test.lease !== body.lease) return error("This test print was replaced.");
        const state = printerTestStatus(test);
        const now = Date.now();
        if (action === "release" && state === "preparing") {
          await connection.execute(`UPDATE shop_printer_tests SET state = 'requested', lease = NULL, updated_ms = ? WHERE shop_id = ?`, [now, shopId]);
          return empty();
        }
        if (action === "begin" && state === "preparing") {
          if (!printerCanAccept((await getPrinterMonitor(shopId, connection)).printer)) return error("Wait for the printer to become idle.");
          await connection.execute(`UPDATE shop_printer_tests SET state = 'sending', updated_ms = ? WHERE shop_id = ?`, [now, shopId]);
          return empty();
        }
        if (action !== "finish") return error("This test print can no longer be sent.");
        if (test.state === body.state) return empty();
        if ((body.state === "failed" && test.state !== "preparing") || (body.state !== "failed" && test.state !== "sending")) {
          return error("That test result is out of order.");
        }
        const message = typeof body.message === "string" ? body.message.slice(0, 240) : null;
        await connection.execute(`UPDATE shop_printer_tests SET state = ?, updated_ms = ?, error = ? WHERE shop_id = ?`, [body.state, now, message, shopId]);
        return empty();
      }

      const [attempts] = await connection.query<DispatchRow[]>(`SELECT * FROM shop_print_dispatches
        WHERE shop_id = ? AND attempt_id = ? AND lease = ?`, [shopId, body.attemptId, body.lease]);
      const dispatch = attempts[0];
      if (!dispatch) return error("This print attempt was replaced.");
      const [jobs] = await connection.query<(RowDataPacket & { status: string })[]>(`SELECT status FROM print_jobs
        WHERE id = ? AND paid_at IS NOT NULL FOR UPDATE`, [dispatch.job_id]);
      const job = jobs[0];
      if (!job || !["queued", "printing"].includes(job.status)) return error("This order is no longer in the paid queue.");

      if (action === "progress") {
        const now = Date.now();
        if (dispatch.cancellation === "requested") return NextResponse.json({ cancelPrint: true });
        if (!["preparing", "sending"].includes(effectivePrintState(dispatch, now))) {
          return error("This print attempt is no longer active.");
        }
        await connection.execute("UPDATE shop_print_dispatches SET updated_ms = ? WHERE job_id = ?", [now, dispatch.job_id]);
        return empty();
      }

      if (action === "release") {
        if (effectivePrintState(dispatch) !== "preparing") return error("This attempt cannot be returned to the queue.");
        await connection.execute(`UPDATE shop_print_dispatches SET state = 'requested', lease = NULL, updated_ms = ? WHERE job_id = ?`, [Date.now(), dispatch.job_id]);
        return empty();
      }

      if (action === "begin") {
        if (effectivePrintState(dispatch) !== "preparing") return error("This attempt cannot be sent twice.");
        const [[printable]] = await connection.query<RowDataPacket[]>(`SELECT j.id FROM print_jobs j
          WHERE j.id = ? AND (${printableOrderFilesSql})`, [dispatch.job_id, new Date()]);
        if (!printable) return error("This order’s print files have expired or are unavailable.");
        const { printer } = await getPrinterMonitor(shopId, connection);
        if (!printerCanAccept(printer)) return error("The Windows queue is busy or the printer needs attention.");
        await connection.execute(`UPDATE shop_print_dispatches SET state = 'sending', updated_ms = ? WHERE job_id = ?`, [Date.now(), dispatch.job_id]);
        const automation = await readPrintAutomation(shopId, connection);
        if (automation?.batchIds) {
          await connection.execute(`INSERT INTO shop_print_automation (shop_id, enabled, loaded_paper)
            SELECT ?, FALSE, ${currentPaperSql} FROM print_settings p WHERE job_id = ?
            ON DUPLICATE KEY UPDATE loaded_paper = (SELECT ${currentPaperSql} FROM print_settings p WHERE job_id = ?)`,
            [shopId, dispatch.job_id, dispatch.job_id]);
        }
        if (job.status !== "printing") {
          await connection.execute(`UPDATE print_jobs SET status = 'printing' WHERE id = ?`, [dispatch.job_id]);
          await connection.execute(`INSERT INTO job_status_history (job_id, previous_status, new_status, remarks)
            VALUES (?, ?, 'printing', 'Print reader authorized to send the order batch to Windows.')`, [dispatch.job_id, job.status]);
        }
        return empty();
      }

      if (dispatch.state === body.state) return empty();
      if ((body.state === "failed" && dispatch.state !== "preparing") || (body.state !== "failed" && dispatch.state !== "sending")) {
        return error("That print result is out of order.");
      }
      const message = typeof body.message === "string" ? body.message.slice(0, 240) : null;
      await connection.execute(`UPDATE shop_print_dispatches SET state = ?, updated_ms = ?, error = ? WHERE job_id = ?`, [body.state, Date.now(), message, dispatch.job_id]);
      return empty();
    });
  } catch (failure) {
    if (action === "pdf") return error(failure instanceof Error && !["ENOENT", "EACCES"].includes((failure as NodeJS.ErrnoException).code ?? "") && failure.message.length < 200
      ? failure.message : "Could not prepare the selected PDF.", 422);
    console.error("Could not process print dispatch", failure);
    return error("Could not process print dispatch.", 503);
  }
}
