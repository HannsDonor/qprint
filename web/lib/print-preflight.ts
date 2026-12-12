import "server-only";
import type { Pool, RowDataPacket } from "mysql2/promise";
import { orderDocumentExists } from "@/lib/document-storage";
import { getPrinterMonitor } from "@/lib/printer-monitor";
import { PrintQuoteError, QuoteChangedError } from "@/lib/print-quote";
import { readPaperRuns, type PaperRun } from "@/lib/paper-runs";
import type { PrinterView } from "@/lib/print-queue";

type PrintSettings = { paper_size: string; color_mode: string; paper_sizes?: string[]; paper_runs?: PaperRun[] | string | null; per_file_settings?: boolean };

export function printerSettingsIssue(printer: PrinterView | null, paper: string, color: string) {
  if (printer?.switchingTo) return "The shop is changing printers. Try again once the new printer connects.";
  const capabilities = printer?.capabilities;
  if (!capabilities) return null;
  if (!capabilities.paperSizes.includes(paper)) return `This printer does not support ${paper} paper.`;
  if (color !== "black_white" && !capabilities.color) return "This printer does not support color printing.";
  return null;
}

export function printerDelay(printer: PrinterView | null | undefined) {
  if (!printer) return "No live printer connection";
  if (printer.switchingTo) return "Changing printers";
  if (!["No issue reported", "Printing", "Busy"].includes(printer.status)) return `Printer reports “${printer.status}”`;
  if (!printer.canPrint) return "Automatic printing is unavailable";
  return null;
}

export function confirmPrinterDelay(delay: string | null, accepted: unknown) {
  if (delay && delay !== accepted) {
    throw new QuoteChangedError(`${delay}. Refresh the price and confirm the delay with the customer before payment.`);
  }
}

export async function checkOrderBeforePayment(connection: Pick<Pool, "query">, jobId: number, shopId: number, known?: PrintSettings) {
  const [documents] = await connection.query<(RowDataPacket & {
    file_path: string; deleted_at: Date | null; expires_at: Date | null;
  })[]>("SELECT file_path, deleted_at, expires_at FROM documents WHERE job_id = ?", [jobId]);
  const now = new Date();
  const available = await Promise.all(documents.map(async (file) => {
    if (file.deleted_at || (file.expires_at && file.expires_at <= now)) return false;
    return orderDocumentExists(file.file_path);
  }));
  if (!available.length || available.includes(false)) {
    throw new PrintQuoteError("This order's files are unavailable. Ask the customer to upload them again before paying.");
  }
  const settings = known ?? (await connection.query<(RowDataPacket & PrintSettings)[]>(
    "SELECT paper_size, color_mode, paper_runs FROM print_settings WHERE job_id = ?", [jobId],
  ))[0][0];
  if (!settings) throw new PrintQuoteError("This order is missing its print settings. Ask the customer to place the order again.");
  const monitor = await getPrinterMonitor(shopId, connection).catch((error: { code?: string }) => {
    if (error.code !== "ER_NO_SUCH_TABLE") throw error;
    return null;
  });
  const runs = settings.paper_sizes ?? readPaperRuns(settings.paper_runs).map((run) => run.paper);
  if ((runs.length > 1 || settings.per_file_settings) && !monitor?.printer?.canPrint) {
    throw new PrintQuoteError("Connect a print-enabled reader before accepting payment for this multi-part print job.");
  }
  for (const paper of runs.length ? runs : [settings.paper_size]) {
    const issue = printerSettingsIssue(monitor?.printer ?? null, paper, settings.color_mode);
    if (issue) throw new PrintQuoteError(issue);
  }
  return printerDelay(monitor?.printer);
}
