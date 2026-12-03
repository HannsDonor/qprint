import { NextResponse } from "next/server";
import type { RowDataPacket } from "mysql2/promise";
import { findOwnerShop } from "@/lib/owner-data";
import { awaitingSpoolerUpdate, busyDispatchStates, effectivePrintState, printTransaction, type DispatchRow } from "@/lib/print-dispatch";
import { getPrinterMonitor } from "@/lib/printer-monitor";
import { printerTestStatus, readPrinterTest } from "@/lib/printer-test";
import { isSameOrigin } from "@/lib/same-origin";
import { getOwnerSession } from "@/lib/session";

export async function POST(request: Request) {
  const session = await getOwnerSession();
  if (session.role !== "shop_owner" || !session.userId || !isSameOrigin(request)) {
    return NextResponse.json({ error: "Sign in as the shop owner to change printers." }, { status: 403 });
  }
  const body = await request.json().catch(() => null);
  const name = body?.printerName;
  if (typeof name !== "string" || !name.trim() || name.length > 150) {
    return NextResponse.json({ error: "Choose a Windows printer." }, { status: 400 });
  }

  try {
    const shop = await findOwnerShop(session.userId);
    if (!shop) return NextResponse.json({ error: "Shop not found." }, { status: 404 });
    return await printTransaction(async (connection) => {
      const { printer, lastSeen, selectable } = await getPrinterMonitor(shop.shopId, connection, true);
      const reject = (error: string) => NextResponse.json({ error }, { status: 409 });
      if (!selectable || !printer?.installed?.includes(name)) return reject("Connect the updated reader and choose a printer from its Windows list.");
      if (printer.jobs.length) return reject("Wait until the current Windows print job is clear.");
      const [dispatches] = await connection.query<DispatchRow[]>(`SELECT d.state, d.updated_ms
        FROM shop_print_dispatches d JOIN print_jobs j ON j.id = d.job_id
        WHERE d.shop_id = ? AND j.status IN ('queued','printing') AND d.state IN ('requested','preparing','sending','submitted')`, [shop.shopId]);
      const test = await readPrinterTest(shop.shopId, connection);
      if (dispatches.some((row) => busyDispatchStates.includes(effectivePrintState(row)))
        || (test && busyDispatchStates.includes(printerTestStatus(test)))
        || awaitingSpoolerUpdate(test ? [...dispatches, test] : dispatches, lastSeen)) {
        return reject("Wait until the current print request is finished.");
      }
      await connection.execute("UPDATE shop_printer_monitors SET selected_printer_name = ? WHERE shop_id = ?", [name, shop.shopId]);
      if (name !== printer.name) {
        const [[automation]] = await connection.query<(RowDataPacket & { loaded_paper?: string | null })[]>(
          "SELECT * FROM shop_print_automation WHERE shop_id = ?", [shop.shopId],
        );
        if (automation?.loaded_paper !== undefined) {
          await connection.execute("UPDATE shop_print_automation SET loaded_paper = NULL, batch_job_ids = NULL WHERE shop_id = ?", [shop.shopId]);
        }
      }
      return NextResponse.json({ ok: true });
    });
  } catch (error) {
    console.error("Could not select a QPrint printer", error);
    return NextResponse.json({ error: "Could not change printers. Try again shortly." }, { status: 503 });
  }
}
