export type BatchOrder = { id: number; paper: string; color: string; orientation: string };
export const printBatchLookahead = 12;
const maxBatchSize = 4;

function paperSize(paper: string) {
  return paper === "Short" ? "Letter" : paper;
}

export function planPrintBatch<T extends BatchOrder>(waiting: T[], reserved: number[]) {
  const available = new Map(waiting.map((job) => [job.id, job]));
  const remainder = reserved.flatMap((id) => {
    const job = available.get(id);
    return job ? [job] : [];
  });
  if (remainder.length) return remainder;
  const first = waiting[0];
  if (!first) return [];
  return waiting.slice(0, printBatchLookahead).filter((job) =>
    paperSize(job.paper) === paperSize(first.paper) && job.color === first.color && job.orientation === first.orientation,
  ).slice(0, maxBatchSize);
}

export function paperChangeNeeded(loaded: string | null | undefined, next: string | undefined) {
  return loaded && next && paperSize(loaded) !== paperSize(next) ? next : null;
}
