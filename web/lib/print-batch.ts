import type { PrinterView } from "./print-queue";

export type BatchOrder = { id: number; paper: string; priority?: boolean };
export const printBatchLookahead = 12;
const maxBatchSize = 4;

export function paperSize(paper: string) {
  return paper === "Short" ? "Letter" : paper;
}

export function planPrintBatch<T extends BatchOrder>(waiting: T[], reserved: number[]) {
  const first = waiting[0];
  if (!first) return [];
  const paper = paperSize(first.paper);
  if (first.priority) {
    const end = waiting.findIndex((job) => !job.priority || paperSize(job.paper) !== paper);
    return waiting.slice(0, end < 0 ? maxBatchSize : Math.min(end, maxBatchSize));
  }
  const available = new Map(waiting.map((job) => [job.id, job]));
  const remainder = reserved.flatMap((id) => {
    const job = available.get(id);
    return job && !job.priority ? [job] : [];
  });
  if (remainder.length) return remainder;
  return waiting.slice(0, printBatchLookahead).filter((job) =>
    !job.priority && paperSize(job.paper) === paper,
  ).slice(0, maxBatchSize);
}

export function paperChangeNeeded(loaded: string | null | undefined, next: string | undefined) {
  return next && (!loaded || paperSize(loaded) !== paperSize(next)) ? next : null;
}

export function printerCanAccept(printer: PrinterView | null): printer is PrinterView {
  return Boolean(printer?.canPrint && !printer.switchingTo && printer.jobs.length === 0 && printer.status === "No issue reported");
}

export function supportsPaper(printer: PrinterView, paper: string) {
  // Older readers validate against the driver while preparing the document.
  return !printer.capabilities || printer.capabilities.paperSizes.some((size) => paperSize(size) === paperSize(paper));
}

export function forgetPaper(previous: PrinterView | null, report: PrinterView) {
  const needsCheck = (status: string) => ["Out of paper", "Paper jam", "Offline", "Status unavailable", "Needs attention"].includes(status);
  return !previous || previous.name !== report.name || previous.readerRunId !== report.readerRunId
    || needsCheck(report.status) || report.jobs.some((job) => needsCheck(job.status));
}
