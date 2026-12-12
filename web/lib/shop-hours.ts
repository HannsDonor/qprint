export const shopDays = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"] as const;
export type ShopDay = typeof shopDays[number];
export type ShopHours = Record<ShopDay, { opens: string; closes: string } | null>;

const clock = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
const minuteMs = 60_000;
const dayMs = 24 * 60 * minuteMs;
const manilaOffsetMs = 8 * 60 * minuteMs;

export function emptyShopHours(value: ShopHours[ShopDay] = null): ShopHours {
  return Object.fromEntries(shopDays.map((day) => [day, value && { ...value }])) as ShopHours;
}

export function applyToWeekdays(hours: ShopHours): ShopHours {
  const next = { ...hours };
  for (const day of shopDays.slice(2, 6)) next[day] = hours.Monday && { ...hours.Monday };
  return next;
}

export function parseShopHours(value: unknown): ShopHours | null {
  if (!value || typeof value !== "object") return null;
  const hours = emptyShopHours();
  for (const day of shopDays) {
    const entry = (value as Record<string, unknown>)[day];
    if (entry === null) continue;
    if (!entry || typeof entry !== "object") return null;
    const { opens, closes } = entry as Record<string, unknown>;
    if (typeof opens !== "string" || typeof closes !== "string" || !clock.test(opens) || !clock.test(closes)
      || opens === closes) return null;
    hours[day] = { opens, closes };
  }
  return hours;
}

function clockMinutes(value: string) {
  return Number(value.slice(0, 2)) * 60 + Number(value.slice(3));
}

export function shopAvailability(enabled: boolean, hours: ShopHours | null, now = new Date()) {
  if (!enabled || !hours) return { open: enabled, opensAt: null };
  const local = new Date(now.getTime() + manilaOffsetMs);
  local.setUTCHours(0, 0, 0, 0);
  const today = local.getUTCDay();
  const todayStart = local.getTime() - manilaOffsetMs;
  for (let offset = -1; offset <= 7; offset++) {
    const hoursForDay = hours[shopDays[(today + offset + 7) % 7]];
    if (!hoursForDay) continue;
    const opens = clockMinutes(hoursForDay.opens);
    const closes = clockMinutes(hoursForDay.closes);
    const dayStart = todayStart + offset * dayMs;
    const start = dayStart + opens * minuteMs;
    const end = dayStart + closes * minuteMs + (closes < opens ? dayMs : 0);
    if (start <= now.getTime() && now.getTime() < end) return { open: true, opensAt: null };
    if (start > now.getTime()) return { open: false, opensAt: new Date(start).toISOString() };
  }
  return { open: false, opensAt: null };
}

export function nextOpeningMessage(opensAt: string | null, now = new Date()) {
  if (!opensAt) return "Closed";
  const open = new Date(opensAt);
  const clockLabel = new Intl.DateTimeFormat("en-PH", { timeZone: "Asia/Manila", hour: "numeric", minute: "2-digit", hour12: true });
  const time = clockLabel.format(open).replace(":00", "");
  const sameDay = Math.floor((now.getTime() + manilaOffsetMs) / dayMs) === Math.floor((open.getTime() + manilaOffsetMs) / dayMs);
  if (sameDay) return `Opens at ${time}`;
  const day = new Intl.DateTimeFormat("en-PH", { timeZone: "Asia/Manila", weekday: "long" }).format(open);
  return `Opens ${day} at ${time}`;
}
