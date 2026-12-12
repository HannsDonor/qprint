import "server-only";
import { reportedPrintProgress } from "@/lib/order-tracking";
import { getOwnerQueue } from "@/lib/owner-data";

export async function customerQueueProgress(shopId: number, jobId: number) {
  const { queue, autoBlocker } = await getOwnerQueue(shopId, { includeFiles: false });
  const job = queue.find((entry) => entry.id === jobId);
  if (!job) return null;
  const progress = reportedPrintProgress(job);
  let status: string = job.status;
  if (job.print?.status === "Printing") status = "printing";
  else if (job.outputCheck) status = "checking_output";
  else if (job.dispatch?.state === "preparing" || job.dispatch?.state === "sending" || job.print?.status === "Spooling") status = "preparing_print";
  if (status !== "queued" || autoBlocker || job.dispatch?.held
    || (job.position === null && job.dispatch?.state !== "requested")) return { ordersAhead: null, status, progress };
  const underway = queue.filter((other) => other.id !== jobId && !other.outputCheck && !other.dispatch?.held
    && !["failed", "review"].includes(other.dispatch?.state ?? "")
    && ((other.dispatch?.state === "requested" && !other.filesUnavailable) || ["preparing", "sending"].includes(other.dispatch?.state ?? "")
      || ["Waiting", "Spooling", "Printing", "Paused", "Out of paper", "Offline", "Needs attention"].includes(other.print?.status ?? ""))).length;
  return { ordersAhead: underway + Math.max(0, (job.position ?? 1) - 1), status, progress };
}
