import { NextResponse } from "next/server";
import type { RowDataPacket } from "mysql2";
import { printableOrderFilesSql } from "@/lib/document-cleanup";
import { findOwnerShop } from "@/lib/owner-data";
import { awaitingSpoolerUpdate, blocksAutoPrint, busyDispatchStates, canceledBeforeSending, clearLoadedPaper, confirmLoadedPaper, effectivePrintState, newAttemptId, nextPaidBatch, nextPaidPrint, nextRequestedPrint, printDispatchBusy, printDocuments, printTransaction, readCurrentPaperRun, readPrintAutomation, type DispatchRow } from "@/lib/print-dispatch";
import { canCancelPrint } from "@/lib/print-queue";
import { paperChangeNeeded, printerCanAccept, supportsPaper } from "@/lib/print-batch";
import { pageRangeTextLimit, parseColorPages, type PrintRange } from "@/lib/print-colors";
import { printPaperSizes } from "@/lib/print-pdf";
import { getPrinterMonitor } from "@/lib/printer-monitor";
import { printerTestStatus, readPrinterTest } from "@/lib/printer-test";
import { isSameOrigin } from "@/lib/same-origin";
import { canOperateCounter, getOwnerSession } from "@/lib/session";

export async function POST(request: Request) {
  const session = await getOwnerSession();
  if (!canOperateCounter(session) || !isSameOrigin(request)) return NextResponse.json({ error: "Sign in to print orders." }, { status: 403 });
  const body = await request.json().catch(() => null);
  const jobId = body?.jobId;
  const command = body?.command;
  const partial = command === "retry" && body.reprintPages !== undefined;
  if (partial && (body.checkedOutput !== true || typeof body.reprintPages !== "string" || !body.reprintPages.trim())) {
    return NextResponse.json({ error: "Check the printout and enter the pages to reprint." }, { status: 400 });
  }
  if (command === "auto" && (session.role !== "shop_owner" || typeof body.enabled !== "boolean")) {
    return NextResponse.json({ error: "Only the shop owner can change auto-print." }, { status: 403 });
  }
  if (command === "test" && session.role !== "shop_owner") return NextResponse.json({ error: "Only the shop owner can send a test page." }, { status: 403 });
  if (command === "paper" && (typeof body.paper !== "string" || !printPaperSizes.includes(body.paper))) {
    return NextResponse.json({ error: "Choose the paper for the next batch." }, { status: 400 });
  }
  if (!["auto", "test", "paper", "clear-paper"].includes(command) && (!Number.isSafeInteger(jobId) || jobId < 1 || !["next", "retry", "cancel", "hold"].includes(command))) {
    return NextResponse.json({ error: "Choose a paid order to print." }, { status: 400 });
  }
  if (command === "cancel" && (typeof body.attemptId !== "string" || !/^[a-f\d]{32}$/.test(body.attemptId))) {
    return NextResponse.json({ error: "Refresh the queue and choose the print attempt to cancel." }, { status: 400 });
  }

  try {
    const shop = await findOwnerShop(session.userId);
    if (!shop) return NextResponse.json({ error: "Shop not found." }, { status: 404 });
    return await printTransaction(async (connection) => {
      const reject = (error: string) => NextResponse.json({ error }, { status: 409 });
      const { printer, lastSeen } = await getPrinterMonitor(shop.shopId, connection, true);
      const samePrinter = printer && body.printerName === printer.name && body.readerRunId === printer.readerRunId;
      if (command === "auto") {
        if (!await readPrintAutomation(shop.shopId, connection)) return reject("Apply the paper change migration first.");
        await connection.execute(`INSERT INTO shop_print_automation (shop_id, enabled) VALUES (?, ?)
          ON DUPLICATE KEY UPDATE enabled = ?`, [shop.shopId, body.enabled, body.enabled]);
        return NextResponse.json({ ok: true, enabled: body.enabled });
      }
      const [dispatches] = await connection.query<(DispatchRow & { expired_request: number })[]>(`SELECT d.*,
          (d.state = 'requested' AND NOT (${printableOrderFilesSql})) AS expired_request
        FROM shop_print_dispatches d JOIN print_jobs j ON j.id = d.job_id
        WHERE d.shop_id = ? AND d.state IN ('requested','preparing','sending','failed','review','submitted')`, [new Date(), shop.shopId]);
      const busy = dispatches.filter((attempt) => (!attempt.expired_request || attempt.cancellation === "requested") && printDispatchBusy(attempt));
      const queueBusy = busy.length > 0;
      if (command === "paper" || command === "clear-paper") {
        const automation = await readPrintAutomation(shop.shopId, connection);
        if (!automation) return reject("Apply the paper change migration first.");
        if (!printerCanAccept(printer)) return reject("Wait until the printer is connected and idle.");
        if (!samePrinter) return reject("The printer changed. Check the tray again.");
        const requested = command === "paper" ? await nextRequestedPrint(shop.shopId, connection) : null;
        const test = await readPrinterTest(shop.shopId, connection);
        if (busy.some((attempt) => attempt.attempt_id !== requested?.attempt_id || attempt.cancellation === "requested")
          || (test && busyDispatchStates.includes(printerTestStatus(test)))
          || awaitingSpoolerUpdate(test ? [...dispatches, test] : dispatches, lastSeen)) {
          return reject("Wait for the current print request before changing paper.");
        }
        if (command === "clear-paper") {
          if (body.paper !== automation.loadedPaper) return reject("The confirmed size changed. Check the tray again.");
          await clearLoadedPaper(connection, shop.shopId);
          return NextResponse.json({ ok: true });
        }
        const next = requested ?? (automation.enabled ? (await nextPaidBatch(shop.shopId, connection, automation.batchIds))[0] : null);
        if (!next || next.id !== jobId || next.paper !== body.paper || requested?.attempt_id !== body.attemptId) {
          return reject("The next batch changed. Check its paper size.");
        }
        if (!supportsPaper(printer, next.paper)) return reject("Choose a printer that supports this paper size.");
        await confirmLoadedPaper(connection, shop.shopId, next.paper);
        return NextResponse.json({ ok: true });
      }
      if (command === "test") {
        if (!printer?.canTestPrint || !printerCanAccept(printer)) return reject("Connect the updated reader and wait for the printer to be idle.");
        if (queueBusy) return reject("Wait for the current print request before sending a test page.");
        const test = await readPrinterTest(shop.shopId, connection);
        if (test === undefined) return reject("Apply the printer test migration first.");
        if (test && busyDispatchStates.includes(printerTestStatus(test))) return NextResponse.json({ ok: true });
        await clearLoadedPaper(connection, shop.shopId);
        const attemptId = newAttemptId();
        const now = Date.now();
        await connection.execute(`INSERT INTO shop_printer_tests (shop_id, attempt_id, state, updated_ms) VALUES (?, ?, 'requested', ?)
          ON DUPLICATE KEY UPDATE attempt_id = ?, state = 'requested', lease = NULL, updated_ms = ?, error = NULL`,
          [shop.shopId, attemptId, now, attemptId, now]);
        return NextResponse.json({ ok: true });
      }
      const current = dispatches.find((row) => row.job_id === jobId);
      if (command === "hold") {
        if (!current) return reject("This order no longer has a print attempt.");
        if (current.held_ms === undefined) return reject("Apply the print order hold migration first.");
        const [[job]] = await connection.query<(RowDataPacket & { id: number })[]>(`SELECT id FROM print_jobs
          WHERE id = ? AND shop_id = ? AND paid_at IS NOT NULL AND status IN ('queued', 'printing') FOR UPDATE`, [jobId, shop.shopId]);
        if (!job) return reject("This order is no longer in the paid queue.");
        if (current.held_ms) return NextResponse.json({ ok: true });
        if (current.cancellation === "requested") return reject("Wait for the printer to respond to the cancellation.");
        if (!blocksAutoPrint(current)) return reject("Only jobs waiting for a print check can be put on hold.");
        await connection.execute("UPDATE shop_print_dispatches SET held_ms = ? WHERE job_id = ? AND shop_id = ?", [Date.now(), jobId, shop.shopId]);
        return NextResponse.json({ ok: true });
      }
      if (command === "cancel") {
        const [[job]] = await connection.query<(RowDataPacket & { id: number })[]>(`SELECT id FROM print_jobs
          WHERE id = ? AND shop_id = ? AND paid_at IS NOT NULL AND status IN ('queued', 'printing') FOR UPDATE`, [jobId, shop.shopId]);
        if (!job || !current || body.attemptId !== current.attempt_id) return reject("This print attempt changed. Check the queue and try again.");
        const cancellation = current.cancellation ?? (current.error === canceledBeforeSending ? "canceled" : undefined);
        if (cancellation === "requested" || cancellation === "canceled") return NextResponse.json({ ok: true, cancellation });
        if (!canCancelPrint({ attemptId: current.attempt_id, state: current.state, cancellation: current.cancellation }, printer)) {
          return reject("This print can no longer be canceled from QPrint. Check the printed pages.");
        }
        if (current.state === "requested" || current.state === "preparing") {
          await connection.execute(`UPDATE shop_print_dispatches SET state = 'failed', lease = NULL, updated_ms = ?, error = ?
            WHERE job_id = ?`, [Date.now(), canceledBeforeSending, jobId]);
          return NextResponse.json({ ok: true, cancellation: "canceled" });
        }
        await connection.execute("UPDATE shop_print_dispatches SET cancellation = 'requested' WHERE job_id = ?", [jobId]);
        return NextResponse.json({ ok: true, cancellation: "requested" });
      }
      if (!printerCanAccept(printer)) return reject("Connect the print-enabled reader and wait until the Windows queue is clear.");
      if (current?.cancellation === "requested") return reject("Wait for the printer to respond to the cancellation.");
      if (current?.expired_request) return reject("This order’s print files have expired or are unavailable.");
      if (current && printDispatchBusy(current)) {
        return partial ? reject("This order already has a print request.") : NextResponse.json({ ok: true });
      }
      if (queueBusy) return reject("Another job is being sent to the printer.");
      const test = await readPrinterTest(shop.shopId, connection);
      if ((test && busyDispatchStates.includes(printerTestStatus(test))) || awaitingSpoolerUpdate(test ? [...dispatches, test] : dispatches, lastSeen)) {
        return reject("Wait for Windows to report on the last print attempt.");
      }

      const [[job]] = await connection.query<(RowDataPacket & { id: number; paper_size: string; color_mode: string; status: string; linked: number })[]>(`SELECT j.id, p.paper_size, p.color_mode, j.status,
        EXISTS (SELECT 1 FROM shop_printer_job_links WHERE job_id = j.id) AS linked
        FROM print_jobs j JOIN print_settings p ON p.job_id = j.id
        WHERE j.id = ? AND j.shop_id = ? AND j.paid_at IS NOT NULL AND j.status IN ('queued','printing','ready_for_pickup')
        FOR UPDATE`, [jobId, shop.shopId]);
      const fromPickup = partial && job?.status === "ready_for_pickup";
      if (!job || (!partial && (job.status === "ready_for_pickup" || job.linked))) return reject("This order is no longer in the paid queue.");
      const run = await readCurrentPaperRun(connection, jobId);
      if (run && partial) return reject("Retry the current paper run from the queue, or use Print again for the whole order.");
      const paper = run?.paper ?? job.paper_size;
      if (!supportsPaper(printer, paper)) return reject(`Choose a printer that supports ${paper} paper.`);

      const automation = await readPrintAutomation(shop.shopId, connection);
      if (command === "next") {
        if (automation?.enabled) return reject("Auto-print is on. Check the queue before printing manually.");
        const next = await nextPaidPrint(shop.shopId, connection);
        if (next?.id !== jobId) return reject("The queue changed. Check the next order and try again.");
        if (automation && paperChangeNeeded(automation.loadedPaper, paper) && body.loadedPaper !== paper) {
          return reject(`Confirm that ${paper} paper is loaded first.`);
        }
      } else if (!fromPickup && !(partial && job.linked && job.status === "printing")) {
        const state = current && effectivePrintState(current);
        if (state !== "failed" && (body.checkedOutput !== true || (state !== "review" && state !== "submitted"))) {
          return reject("Check Windows and the printed output before requesting a retry.");
        }
      }
      if (run && command === "retry") {
        if (run.index !== body.paperRunIndex || body.loadedPaper !== run.paper) return reject("Confirm the paper for the current print run before retrying.");
      }
      if ((command === "next" || body.loadedPaper) && !samePrinter) {
        return reject("The printer changed. Check the tray again.");
      }

      if (job.color_mode === "mixed" && !printer?.mixedColor) return reject("Restart the updated Windows reader to print this mixed-color order.");
      let reprintPages = current?.reprint_pages ?? null;
      try {
        const files = await printDocuments(jobId, connection);
        if (partial) {
          const totalPages = files.reduce((total, file) => {
            const ranges: PrintRange[] | null = typeof file.page_ranges === "string" ? JSON.parse(file.page_ranges) : file.page_ranges;
            return total + (ranges ?? []).reduce((count, { start, end }) => count + end - start + 1, 0);
          }, 0);
          if (!Number.isSafeInteger(totalPages) || totalPages < 1) return reject("Page numbers are unavailable for this order.");
          if (body.reprintPages.length > pageRangeTextLimit(totalPages)) return reject("Use a shorter list of page ranges.");
          reprintPages = parseColorPages(body.reprintPages, Array.from({ length: totalPages }, (_, index) => index + 1));
        }
      } catch (failure) {
        return reject(failure instanceof Error ? failure.message : "The print files are unavailable.");
      }
      const attemptId = newAttemptId();
      const now = Date.now();
      if (automation && body.loadedPaper === paper && (command === "next" || run)) await confirmLoadedPaper(connection, shop.shopId, paper);
      await connection.execute(`INSERT INTO shop_print_dispatches (job_id, shop_id, attempt_id, state, updated_ms)
        VALUES (?, ?, ?, 'requested', ?) ON DUPLICATE KEY UPDATE attempt_id = ?, lease = NULL, state = 'requested', updated_ms = ?, error = NULL`,
        [jobId, shop.shopId, attemptId, now, attemptId, now]);
      if (current?.cancellation) await connection.execute("UPDATE shop_print_dispatches SET cancellation = NULL WHERE job_id = ?", [jobId]);
      if (reprintPages) {
        await connection.execute("UPDATE shop_print_dispatches SET reprint_pages = ? WHERE job_id = ?", [JSON.stringify(reprintPages), jobId]);
      }
      if (partial && job.linked) await connection.execute("DELETE FROM shop_printer_job_links WHERE job_id = ? AND shop_id = ?", [jobId, shop.shopId]);
      if (fromPickup) {
        await connection.execute("UPDATE print_jobs SET status = 'queued' WHERE id = ?", [jobId]);
        await connection.execute(`INSERT INTO job_status_history (job_id, previous_status, new_status, changed_by, remarks)
          VALUES (?, 'ready_for_pickup', 'queued', ?, 'Staff requested replacement pages for the paid order.')`, [jobId, session.userId]);
      }
      if (current?.held_ms) await connection.execute("UPDATE shop_print_dispatches SET held_ms = NULL WHERE job_id = ? AND shop_id = ?", [jobId, shop.shopId]);
      return NextResponse.json({ ok: true });
    });
  } catch (failure) {
    console.error("Could not request automatic printing", failure);
    return NextResponse.json({ error: "Could not request printing. Check the print dispatch migration." }, { status: 503 });
  }
}
