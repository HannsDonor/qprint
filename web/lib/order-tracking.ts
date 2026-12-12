import type { QueueJob } from "./print-queue";

export type LivePrintProgress = {
  pages: { printed: number; total: number } | null;
  batch: { number: number; total: number } | null;
};

export type TrackedOrder = {
  jobCode: string;
  shopName: string | null;
  shopContact?: string | null;
  brand?: { logo?: string; accent: string };
  total: string | null;
  status: string;
  notice: string | null;
  ordersAhead: number | null;
  progress: LivePrintProgress | null;
  files: { id: number; name: string; pages: string | null; settings?: string }[];
  payment?: { method: string; totalCents: number; review: boolean } | null;
  receipt?: { number: string | null; method: string; paidAt: string; total: string; priorityFee: string } | null;
  reprintUntil: string | null;
  expiresAt: string | null;
  pickupAlertKey: string | null;
  trackingExpiresAt: string;
  editable: boolean;
  priority: boolean;
};

export function orderTrackingPath(jobCode: string, qrToken: string) {
  return `/track#${new URLSearchParams({ jobCode, token: qrToken })}`;
}

export function createOrderReference() {
  const code = Array.from(crypto.getRandomValues(new Uint8Array(5)), (byte) => byte.toString(16).padStart(2, "0")).join("");
  const qrToken = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32))))
    .replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
  return { jobCode: `QP-${code.toUpperCase()}`, qrToken };
}

export function reportedPrintProgress({ print, paperRun, dispatch }: Pick<QueueJob, "print" | "paperRun" | "dispatch">): LivePrintProgress | null {
  if (print?.status !== "Printing" || dispatch?.cancellation || dispatch?.held) return null;
  const pages = print.pagesPrinted !== null && print.totalPages !== null
    ? { printed: print.pagesPrinted, total: print.totalPages } : null;
  const batch = paperRun && paperRun.total > 1 && paperRun.index >= 0 && paperRun.index < paperRun.total
    ? { number: paperRun.index + 1, total: paperRun.total } : null;
  return pages || batch ? { pages, batch } : null;
}
