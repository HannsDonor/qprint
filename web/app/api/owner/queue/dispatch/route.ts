import { NextResponse } from "next/server";
import type { RowDataPacket } from "mysql2";
import { findOwnerShop } from "@/lib/owner-data";
import { awaitingSpoolerUpdate, blocksAutoPrint, busyDispatchStates, effectivePrintState, newAttemptId, nextPaidBatch, nextPaidPrint, printDocuments, printerCanAccept, printTransaction, readPrintAutomation, type DispatchRow } from "@/lib/print-dispatch";
import { paperChangeNeeded } from "@/lib/print-batch";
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
  if (command === "auto" && (session.role !== "shop_owner" || typeof body.enabled !== "boolean")) {
    return NextResponse.json({ error: "Only the shop owner can change auto-print." }, { status: 403 });
  }
  if (command === "test" && session.role !== "shop_owner") return NextResponse.json({ error: "Only the shop owner can send a test page." }, { status: 403 });
  if (command === "paper" && (typeof body.paper !== "string" || !printPaperSizes.includes(body.paper))) {
    return NextResponse.json({ error: "Choose the paper for the next batch." }, { status: 400 });
  }
  if (!["auto", "test", "paper"].includes(command) && (!Number.isSafeInteger(jobId) || jobId < 1 || !["next", "retry", "cancel", "hold"].includes(command))) {
    return NextResponse.json({ error: "Choose a paid order to print." }, { status: 400 });
  }

  try {
    const shop = await findOwnerShop(session.userId);
    if (!shop) return NextResponse.json({ error: "Shop not found." }, { status: 404 });
    return await printTransaction(async (connection) => {
      const reject = (error: string) => NextResponse.json({ error }, { status: 409 });
      const { printer, lastSeen } = await getPrinterMonitor(shop.shopId, connection, true);
      if (command === "auto") {
        await connection.execute(`INSERT INTO shop_print_automation (shop_id, enabled) VALUES (?, ?)
          ON DUPLICATE KEY UPDATE enabled = ?`, [shop.shopId, body.enabled, body.enabled]);
        return NextResponse.json({ ok: true, enabled: body.enabled });
      }
      const [dispatches] = await connection.query<DispatchRow[]>(`SELECT *
        FROM shop_print_dispatches WHERE shop_id = ? AND state IN ('requested','preparing','sending','failed','review','submitted')`, [shop.shopId]);
      if (command === "paper") {
        const automation = await readPrintAutomation(shop.shopId, connection);
        if (!automation?.enabled || !automation.batchIds) return reject("Turn on auto-print to confirm paper for a batch.");
        const [next] = await nextPaidBatch(shop.shopId, connection, automation.batchIds);
        if (next?.paper !== body.paper) return reject("The next batch changed. Check its paper size.");
        if (!printerCanAccept(printer)) return reject("Wait until the printer is connected and idle.");
        const test = await readPrinterTest(shop.shopId, connection);
        if (dispatches.some((row) => busyDispatchStates.includes(effectivePrintState(row)))
          || (test && busyDispatchStates.includes(printerTestStatus(test)))
          || awaitingSpoolerUpdate(test ? [...dispatches, test] : dispatches, lastSeen)) {
          return reject("Wait for the current print request before changing paper.");
        }
        await connection.execute("UPDATE shop_print_automation SET loaded_paper = ? WHERE shop_id = ?", [body.paper, shop.shopId]);
        return NextResponse.json({ ok: true });
      }
      if (command === "test") {
        if (!printer?.canTestPrint || !printerCanAccept(printer)) return reject("Connect the updated reader and wait for the printer to be idle.");
        if (dispatches.some((row) => busyDispatchStates.includes(effectivePrintState(row)))) return reject("Wait for the current print request before sending a test page.");
        const test = await readPrinterTest(shop.shopId, connection);
        if (test === undefined) return reject("Apply the printer test migration first.");
        if (test && busyDispatchStates.includes(printerTestStatus(test))) return NextResponse.json({ ok: true });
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
        if (!blocksAutoPrint(current)) return reject("Only jobs waiting for a print check can be put on hold.");
        await connection.execute("UPDATE shop_print_dispatches SET held_ms = ? WHERE job_id = ? AND shop_id = ?", [Date.now(), jobId, shop.shopId]);
        return NextResponse.json({ ok: true });
      }
      if (command === "cancel") {
        if (!current || !["requested", "preparing"].includes(current.state)) return reject("The printer may have received this job already. Check Windows first.");
        await connection.execute(`UPDATE shop_print_dispatches SET state = 'failed', lease = NULL, updated_ms = ?, error = 'Print request canceled before sending.'
          WHERE job_id = ? AND shop_id = ?`, [Date.now(), jobId, shop.shopId]);
        return NextResponse.json({ ok: true });
      }
      if (!printerCanAccept(printer)) return reject("Connect the print-enabled reader and wait until the Windows queue is clear.");
      if (current && busyDispatchStates.includes(effectivePrintState(current))) return NextResponse.json({ ok: true });
      if (dispatches.some((row) => busyDispatchStates.includes(effectivePrintState(row)))) return reject("Another job is being sent to the printer.");

      let remainingBatch: number[] | null = null;
      if (command === "next") {
        const automation = await readPrintAutomation(shop.shopId, connection);
        const batch = automation?.enabled && automation.batchIds
          ? await nextPaidBatch(shop.shopId, connection, automation.batchIds) : null;
        const next = batch ? batch[0] : await nextPaidPrint(shop.shopId, connection);
        if (next?.id !== jobId) return reject("The queue changed. Check the next order and try again.");
        if (batch && paperChangeNeeded(automation?.loadedPaper, next.paper)) return reject("Load the correct paper and confirm it first.");
        if (batch) remainingBatch = batch.slice(1).map((entry) => entry.id);
      } else {
        const state = current && effectivePrintState(current);
        if (state !== "failed" && (body.checkedOutput !== true || (state !== "review" && state !== "submitted"))) {
          return reject("Check Windows and the printed output before requesting a retry.");
        }
      }

      const [jobs] = await connection.query<(RowDataPacket & { id: number; color_mode: string })[]>(`SELECT j.id, p.color_mode
        FROM print_jobs j JOIN print_settings p ON p.job_id = j.id
        WHERE j.id = ? AND j.shop_id = ? AND j.paid_at IS NOT NULL AND j.status IN ('queued','printing')
          AND NOT EXISTS (SELECT 1 FROM shop_printer_job_links WHERE job_id = j.id) FOR UPDATE`, [jobId, shop.shopId]);
      if (!jobs.length) return reject("This order is no longer in the paid queue.");
      if (jobs[0].color_mode === "mixed" && !printer?.mixedColor) return reject("Restart the updated Windows reader to print this mixed-color order.");
      try { await printDocuments(jobId, connection); } catch (failure) {
        return reject(failure instanceof Error ? failure.message : "The print files are unavailable.");
      }
      const attemptId = newAttemptId();
      const now = Date.now();
      await connection.execute(`INSERT INTO shop_print_dispatches (job_id, shop_id, attempt_id, state, updated_ms)
        VALUES (?, ?, ?, 'requested', ?) ON DUPLICATE KEY UPDATE attempt_id = ?, lease = NULL, state = 'requested', updated_ms = ?, error = NULL`,
        [jobId, shop.shopId, attemptId, now, attemptId, now]);
      if (current?.held_ms) await connection.execute("UPDATE shop_print_dispatches SET held_ms = NULL WHERE job_id = ? AND shop_id = ?", [jobId, shop.shopId]);
      if (remainingBatch) {
        await connection.execute("UPDATE shop_print_automation SET batch_job_ids = ? WHERE shop_id = ?",
          [JSON.stringify(remainingBatch), shop.shopId]);
      }
      return NextResponse.json({ ok: true });
    });
  } catch (failure) {
    console.error("Could not request automatic printing", failure);
    return NextResponse.json({ error: "Could not request printing. Check the print dispatch migration." }, { status: 503 });
  }
}
