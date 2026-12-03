import "server-only";
import { stat } from "node:fs/promises";
import path from "node:path";
import type { Pool, RowDataPacket } from "mysql2/promise";
import { getPrinterMonitor } from "@/lib/printer-monitor";
import { PrintQuoteError } from "@/lib/print-quote";
import type { PrinterView } from "@/lib/print-queue";

type PrintSettings = { paper_size: string; color_mode: string };

export function printerSettingsIssue(printer: PrinterView | null, paper: string, color: string) {
  if (printer?.switchingTo) return "The shop is changing printers. Try again once the new printer connects.";
  const capabilities = printer?.capabilities;
  if (!capabilities) return null;
  if (!capabilities.paperSizes.includes(paper)) return `This printer does not support ${paper} paper.`;
  if (color !== "black_white" && !capabilities.color) return "This printer does not support color printing.";
  return null;
}

export async function checkOrderBeforePayment(connection: Pick<Pool, "query">, jobId: number, shopId: number, known?: PrintSettings) {
  const [documents] = await connection.query<(RowDataPacket & {
    file_path: string; deleted_at: Date | null; expires_at: Date | null;
  })[]>("SELECT file_path, deleted_at, expires_at FROM documents WHERE job_id = ?", [jobId]);
  const root = path.resolve(process.cwd(), "storage", "documents") + path.sep;
  const now = new Date();
  const available = await Promise.all(documents.map(async (file) => {
    if (file.deleted_at || (file.expires_at && file.expires_at <= now)) return false;
    const target = path.resolve(process.cwd(), file.file_path);
    if (!target.startsWith(root)) return false;
    return stat(target).then((info) => info.isFile() && info.size > 0, () => false);
  }));
  if (!available.length || available.includes(false)) {
    throw new PrintQuoteError("This order's files are unavailable. Ask the customer to upload them again before paying.");
  }
  const settings = known ?? (await connection.query<(RowDataPacket & PrintSettings)[]>(
    "SELECT paper_size, color_mode FROM print_settings WHERE job_id = ?", [jobId],
  ))[0][0];
  if (!settings) throw new PrintQuoteError("This order is missing its print settings. Ask the customer to place the order again.");
  const monitor = await getPrinterMonitor(shopId, connection).catch((error: { code?: string }) => {
    if (error.code !== "ER_NO_SUCH_TABLE") throw error;
    return null;
  });
  const issue = printerSettingsIssue(monitor?.printer ?? null, settings.paper_size, settings.color_mode);
  if (issue) throw new PrintQuoteError(issue);
}
