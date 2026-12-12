const hourMs = 60 * 60 * 1000;
const dayMs = 24 * hourMs;
const manilaOffset = 8 * hourMs;

export const dashboardPeriods = ["day", "week", "month"] as const;
export type DashboardPeriod = typeof dashboardPeriods[number];

function dateKey(date: Date) {
  return date.toISOString().slice(0, 10);
}

function adjacentPeriod(start: Date, period: DashboardPeriod, direction: -1 | 1) {
  const date = new Date(start);
  if (period === "month") date.setUTCMonth(date.getUTCMonth() + direction);
  else date.setUTCDate(date.getUTCDate() + direction * (period === "week" ? 7 : 1));
  return date;
}

export function getDashboardPeriod(periodValue: unknown, dateValue: unknown, now: Date) {
  const period: DashboardPeriod = periodValue === "week" || periodValue === "month" ? periodValue : "day";
  const today = new Date(now.getTime() + manilaOffset);
  today.setUTCHours(0, 0, 0, 0);
  const candidate = typeof dateValue === "string" && /^[1-9]\d{3}-\d{2}-\d{2}$/.test(dateValue)
    ? new Date(`${dateValue}T00:00:00Z`) : today;
  const selected = Number.isFinite(candidate.getTime()) && candidate <= today && dateKey(candidate) === dateValue ? candidate : today;
  const start = new Date(selected);
  if (period === "week") start.setUTCDate(start.getUTCDate() - (start.getUTCDay() + 6) % 7);
  if (period === "month") start.setUTCDate(1);
  const end = adjacentPeriod(start, period, 1);
  const isCurrent = end > today;
  const step = period === "day" ? hourMs : dayMs;
  const buckets = Array.from({ length: (end.getTime() - start.getTime()) / step }, (_, index) => {
    const local = new Date(start.getTime() + index * step);
    const key = period === "day" ? local.toISOString().slice(0, 13).replace("T", " ") : dateKey(local);
    return { key, startsAt: new Date(local.getTime() - manilaOffset) };
  });
  return {
    period, date: dateKey(selected), today: dateKey(today), isCurrent,
    start: buckets[0].startsAt, end: new Date(end.getTime() - manilaOffset),
    previousDate: dateKey(adjacentPeriod(start, period, -1)),
    nextDate: isCurrent ? null : dateKey(adjacentPeriod(end, period, 1) > today ? today : end),
    buckets,
  };
}
