import type { PrintRange } from "./print-colors";

export type WindowsJob = {
  key: string;
  spoolId: number;
  orderCode: string | null;
  attemptId?: string;
  status: string;
  totalPages: number | null;
  pagesPrinted: number | null;
};

export type PrinterCapabilities = { paperSizes: string[]; color: boolean };
export type PrinterView = {
  name: string; status: string; jobs: WindowsJob[]; canPrint?: boolean; mixedColor?: boolean; canTestPrint?: boolean; canCancelPrint?: boolean;
  installed?: string[]; capabilities?: PrinterCapabilities; switchingTo?: string; readerRunId?: string;
};
export type DispatchState = "requested" | "preparing" | "sending" | "submitted" | "failed" | "review";
export type PrintCancellation = "requested" | "canceled" | "unconfirmed";
type PrintAttempt = { attemptId: string; state: DispatchState; cancellation?: PrintCancellation | null };

export type QueueFile = { id: number; name: string; ranges: PrintRange[] };

export type QueueJob = {
  id: number;
  job_code: string;
  totalPrice: number;
  priority?: boolean;
  position: number | null;
  status: "printing" | "queued";
  files: QueueFile[];
  filesUnavailable?: boolean;
  settings: { paper: string; color: string; copies: number; orientation: string } | null;
  print: WindowsJob | null;
  dispatch?: PrintAttempt & { error: string | null; held?: boolean; reprintPages?: number[] | null };
  manualLinked?: boolean;
  outputCheck?: boolean;
  paperRun?: { index: number; total: number; pages?: number[] };
};

// Dispatch indexes the selected pages across all files, starting at one.
export function queuePreviewPages(job: QueueJob) {
  if (job.filesUnavailable || job.files.some((file) => !file.ranges.length)) return [];
  const pages: { fileIndex: number; page: number; color: string | undefined }[] = [];
  for (const [fileIndex, file] of job.files.entries()) {
    for (const { start, end, color } of file.ranges) {
      for (let page = start; page <= end; page++) {
        pages.push({ fileIndex, page, color: job.settings?.color === "mixed" ? color : job.settings?.color });
      }
    }
  }
  const selection = job.dispatch?.reprintPages ?? (job.paperRun ? job.paperRun.pages ?? [] : null);
  if (!selection) return pages;
  if (selection.some((number) => !pages[number - 1])) return [];
  return selection.map((number) => pages[number - 1]);
}

export type PrintQueueData = {
  queue: QueueJob[];
  canceled?: QueueJob[];
  printer: PrinterView | null;
  monitor: "unavailable" | "unpaired" | "offline" | "online";
  automation?: boolean;
  autoPrint?: boolean;
  loadedPaper?: string | null;
  awaitingSpooler?: boolean;
  autoBlocker?: string | null;
  activeBatch?: { paper: string; jobIds: number[]; changePaper: string | null };
  printerSelection?: boolean;
  printerTest?: { state: DispatchState; error: string | null } | null;
};

export type CounterOrder = { jobCode: string; total: string | null; priority?: boolean };
export type QueueSelection = { orderCode: string | null; revision: number };

export function queueOrderSelection(selection: QueueSelection | null, paidOrderCode: string, revision: number) {
  return selection?.revision === revision
    ? { orderCode: selection.orderCode, focus: Boolean(selection.orderCode) }
    : { orderCode: paidOrderCode || null, focus: false };
}

export function counterQueueHandoff(queue: Pick<QueueJob, "job_code">[], pendingOrder: CounterOrder | null,
  paidOrderCode: string, refreshing: boolean) {
  const jobCode = pendingOrder?.jobCode || paidOrderCode;
  if (!jobCode || queue.some((job) => job.job_code === jobCode)) return null;
  if (pendingOrder) return { ...pendingOrder, state: "awaiting-payment" as const };
  return { jobCode, state: refreshing ? "updating" as const : "left-queue" as const };
}

export function isActivePrintJob(job: QueueJob) {
  if (job.dispatch?.cancellation === "canceled") return false;
  if (job.dispatch?.cancellation === "requested") return true;
  if (job.print !== null && !["Waiting", "Canceled"].includes(job.print.status)) return true;
  if (job.dispatch?.held || job.dispatch?.state === "failed" || job.dispatch?.state === "review") return false;
  return job.dispatch?.state === "preparing" || job.dispatch?.state === "sending"
    || (job.status === "printing" && !job.filesUnavailable);
}

// Canceling the attempt does not void the paid order. Staff can still retry it until its files expire.
export function canceledPrints(jobs: QueueJob[]) {
  return jobs.filter((job) => job.dispatch?.cancellation === "canceled" && !job.filesUnavailable);
}

export function visibleQueueJobs(jobs: QueueJob[], autoBlocker?: QueueJob) {
  return jobs.flatMap<QueueJob>((job) => {
    if (job.dispatch?.cancellation === "canceled") return [];
    if (!job.filesUnavailable) return [job];
    // An idle printer can flag an old paper run for checking on reconnect.
    // Keep only live work and the review that must be resolved to resume auto-print.
    if (!isActivePrintJob(job) && job.print?.status !== "Waiting" && job !== autoBlocker) return [];
    // Reader errors can contain filenames.
    const dispatch = job.dispatch && { ...job.dispatch, error: null, reprintPages: null };
    return [{ ...job, files: [], dispatch }];
  });
}

export function canCancelPrint(attempt: PrintAttempt, printer: PrinterView | null) {
  if (attempt.cancellation === "requested" || attempt.cancellation === "canceled") return false;
  if (attempt.state === "requested" || attempt.state === "preparing") return true;
  if (attempt.cancellation === undefined || !printer?.canCancelPrint || printer.switchingTo) return false;
  return attempt.state === "sending" || printer.jobs.some((job) => job.attemptId === attempt.attemptId
    && job.status !== "Driver reports printed" && job.status !== "Canceled");
}

export function isWaitingPrintJob(job: QueueJob) {
  return job.status === "queued" && !job.filesUnavailable && Boolean(job.settings) && !job.dispatch && !job.manualLinked && !job.print;
}

