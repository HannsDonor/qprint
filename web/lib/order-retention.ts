export const paymentWindowHours = 72;
export const paidFileRetentionDays = 7;
export const collectedFileRetentionHours = 24;

const hourMs = 60 * 60 * 1000;
export const trackingLifetimeMs = paidFileRetentionDays * 24 * hourMs;

export function paymentDeadline(submittedAt: Date) {
  return new Date(submittedAt.getTime() + paymentWindowHours * hourMs);
}

export function paidFilesDeadline(paidAt: Date) {
  return new Date(paidAt.getTime() + paidFileRetentionDays * 24 * hourMs);
}

export function collectedFilesDeadline(paidAt: Date, collectedAt: Date) {
  return new Date(Math.min(
    paidFilesDeadline(paidAt).getTime(),
    collectedAt.getTime() + collectedFileRetentionHours * hourMs,
  ));
}
