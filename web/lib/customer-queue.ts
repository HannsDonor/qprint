import "server-only";
import { reportedPrintProgress } from "@/lib/order-tracking";
import { getOwnerQueue } from "@/lib/owner-data";
import { printerDelay } from "@/lib/print-preflight";

export async function customerQueueProgress(shopId: number, jobId: number) {
  const { queue, autoBlocker, printer } = await getOwnerQueue(shopId, { includeFiles: false });
  const job = queue.find((entry) => entry.id === jobId);
  if (!job) return null;
  const progress = reportedPrintProgress(job);
  let status: string = job.status;
  if (job.print?.status === "Printing") status = "printing";
  else if (job.outputCheck) status = "checking_output";
  else if (job.dispatch?.state === "preparing" || job.dispatch?.state === "sending" || job.print?.status === "Spooling") status = "preparing_print";
  if (!job.outputCheck && (job.filesUnavailable || printerDelay(printer) || (autoBlocker && status === "queued"))) {
    const notice = job.filesUnavailable ? "The files are no longer available. Contact the shop about this paid order."
      : "Printing may be delayed. Check with the shop for an updated time.";
    return { ordersAhead: null, status: job.filesUnavailable ? "on_hold" : status, progress, notice };
  }
  if (status !== "queued" || job.dispatch?.held
    || (job.position === null && job.dispatch?.state !== "requested")) return { ordersAhead: null, status, progress };
  const underway = queue.filter((other) => other.id !== jobId && !other.outputCheck && !other.dispatch?.held
    && !["failed", "review"].includes(other.dispatch?.state ?? "")
    && ((other.dispatch?.state === "requested" && !other.filesUnavailable) || ["preparing", "sending"].includes(other.dispatch?.state ?? "")
      || ["Waiting", "Spooling", "Printing", "Paused", "Out of paper", "Offline", "Needs attention"].includes(other.print?.status ?? ""))).length;
  return { ordersAhead: underway + Math.max(0, (job.position ?? 1) - 1), status, progress };
}
