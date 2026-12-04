import type { PrintRange } from "./print-colors";

export type WindowsJob = {
  key: string;
  spoolId: number;
  orderCode: string | null;
  status: string;
  totalPages: number | null;
  pagesPrinted: number | null;
};

export type PrinterCapabilities = { paperSizes: string[]; color: boolean };
export type PrinterView = {
  name: string; status: string; jobs: WindowsJob[]; canPrint?: boolean; mixedColor?: boolean; canTestPrint?: boolean;
  installed?: string[]; capabilities?: PrinterCapabilities; switchingTo?: string;
};
export type DispatchState = "requested" | "preparing" | "sending" | "submitted" | "failed" | "review";

export type QueueFile = { id: number; name: string; ranges: PrintRange[] };

export type QueueJob = {
  id: number;
  job_code: string;
  totalPrice: number;
  document_name: string | null;
  position: number | null;
  status: "printing" | "queued";
  files: QueueFile[];
  settings: { paper: string; color: string; copies: number; orientation: string } | null;
  print: WindowsJob | null;
  dispatch?: { state: DispatchState; error: string | null; held?: boolean; reprintPages?: number[] | null };
  manualLinked?: boolean;
  outputCheck?: boolean;
  paperRun?: { index: number; total: number };
};

export type PrintQueueData = {
  queue: QueueJob[];
  printer: PrinterView | null;
  monitor: "unavailable" | "unpaired" | "offline" | "online";
  automation?: boolean;
  autoPrint?: boolean;
  autoBlocker?: string | null;
  activeBatch?: { paper: string; jobIds: number[]; changePaper: string | null };
  printerSelection?: boolean;
  printerTest?: { state: DispatchState; error: string | null } | null;
};

export function isActivePrintJob(job: QueueJob) {
  if (job.print !== null && job.print.status !== "Waiting") return true;
  if (job.dispatch?.held || job.dispatch?.state === "failed" || job.dispatch?.state === "review") return false;
  return job.status === "printing"
    || job.dispatch?.state === "preparing" || job.dispatch?.state === "sending";
}

export function isWaitingPrintJob(job: QueueJob) {
  return job.status === "queued" && Boolean(job.settings) && !job.dispatch && !job.manualLinked && !job.print;
}

