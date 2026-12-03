import "server-only";
import type { Pool, RowDataPacket } from "mysql2/promise";
import { PDFDocument, PageSizes, StandardFonts } from "pdf-lib";
import { db } from "@/lib/db";
import { effectivePrintState } from "@/lib/print-dispatch";
import type { DispatchState } from "@/lib/print-queue";

type PrinterTestRow = RowDataPacket & {
  attempt_id: string; lease: string | null; state: DispatchState; updated_ms: number; error: string | null;
};

export async function readPrinterTest(shopId: number, connection: Pick<Pool, "query"> = db) {
  try {
    const [[test]] = await connection.query<PrinterTestRow[]>("SELECT * FROM shop_printer_tests WHERE shop_id = ?", [shopId]);
    return test ?? null;
  } catch (error) {
    if ((error as { code?: string }).code !== "ER_NO_SUCH_TABLE") throw error;
    return undefined;
  }
}

export function printerTestStatus(test: PrinterTestRow, now = Date.now()) {
  if (test.state === "requested" && now - test.updated_ms > 120_000) return "failed" as const;
  return effectivePrintState(test, now);
}

export async function buildPrinterTestPage() {
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const page = pdf.addPage(PageSizes.A4);
  page.drawText("QPrint test page", { x: 48, y: 768, size: 24, font });
  page.drawText("The Windows reader received and sent this test page.", { x: 48, y: 728, size: 13, font });
  return pdf.save();
}
