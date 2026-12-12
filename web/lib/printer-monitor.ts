import "server-only";
import { createHash } from "node:crypto";
import type { Pool, RowDataPacket } from "mysql2/promise";
import { db } from "@/lib/db";
import { printPaperSizes } from "@/lib/print-pdf";
import type { PrinterView, WindowsJob } from "@/lib/print-queue";

export const printerReportLifetimeMs = 15_000;
export type PrinterMonitorRow = {
  snapshot: PrinterView | null; last_seen_ms: number | null; selected_printer_name?: string | null;
};
const printerStates = ["No issue reported", "Printing", "Offline", "Out of paper", "Paper jam", "Paused", "Busy", "Needs attention", "Status unavailable"];
const jobStates = ["Waiting", "Spooling", "Printing", "Paused", "Out of paper", "Offline", "Needs attention", "Sent to printer", "Driver reports printed", "Canceled"];

function wholeNumber(value: unknown, max: number): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 && value <= max;
}

export function printerTokenHash(token: string) {
  return createHash("sha256").update(token).digest();
}

export function readPrinterReport(value: unknown): PrinterView | null {
  if (!value || typeof value !== "object") return null;
  const data = value as Record<string, unknown>;
  if (typeof data.name !== "string" || !data.name.trim() || data.name.length > 150) return null;
  if (typeof data.status !== "string" || !printerStates.includes(data.status)) return null;
  if (!Array.isArray(data.jobs) || data.jobs.length > 50) return null;

  const jobs: WindowsJob[] = [];
  const keys = new Set<string>();
  for (const entry of data.jobs) {
    if (!entry || typeof entry !== "object" || !wholeNumber(entry.spoolId, 0xffff_ffff) || typeof entry.submitted !== "string") return null;
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(entry.submitted)) return null;
    if (typeof entry.status !== "string" || !jobStates.includes(entry.status)) return null;
    const key = createHash("sha256").update(JSON.stringify([data.name, entry.spoolId, entry.submitted])).digest("hex").slice(0, 32);
    if (keys.has(key)) return null;
    keys.add(key);
    const totalPages = wholeNumber(entry.totalPages, 100_000_000) && entry.totalPages > 0 ? entry.totalPages : null;
    // Windows may report zero when a driver supplies no count.
    const pagesPrinted = wholeNumber(entry.pagesPrinted, 100_000_000) && entry.pagesPrinted > 0
      && (totalPages === null || entry.pagesPrinted <= totalPages) ? entry.pagesPrinted : null;
    const orderCode = typeof entry.orderCode === "string" && /^QP-[A-F\d]{10}$/.test(entry.orderCode) ? entry.orderCode : null;
    const attemptId = orderCode && typeof entry.attemptId === "string" && /^[a-f\d]{32}$/.test(entry.attemptId) ? entry.attemptId : undefined;
    jobs.push({ key, spoolId: entry.spoolId, status: entry.status, totalPages, pagesPrinted, orderCode, attemptId });
  }
  return {
    name: data.name, status: data.status, jobs, canPrint: data.canPrint === true, mixedColor: data.mixedColor === true,
    readerRunId: typeof data.readerRunId === "string" && /^[a-f\d]{32}$/.test(data.readerRunId) ? data.readerRunId : undefined,
    canTestPrint: data.canTestPrint === true, canCancelPrint: data.canCancelPrint === true,
    installed: Array.isArray(data.installed) ? [...new Set(data.installed.filter((name): name is string =>
      typeof name === "string" && name.length <= 150 && Boolean(name.trim()) && !/[\u0000-\u001f\u007f]/.test(name),
    ))].slice(0, 32) : undefined,
    capabilities: readCapabilities(data.capabilities),
  };
}

function readCapabilities(value: unknown): PrinterView["capabilities"] {
  if (!value || typeof value !== "object") return undefined;
  const { paperSizes, color } = value as Record<string, unknown>;
  if (!Array.isArray(paperSizes) || typeof color !== "boolean") return undefined;
  return { paperSizes: printPaperSizes.filter((paper) => paperSizes.includes(paper)), color };
}

export async function getPrinterMonitor(shopId: number, connection: Pick<Pool, "query"> = db, lock = false) {
  const [rows] = await connection.query<(RowDataPacket & PrinterMonitorRow)[]>(
    `SELECT * FROM shop_printer_monitors WHERE shop_id = ?${lock ? " FOR UPDATE" : ""}`, [shopId],
  );
  return currentPrinterMonitor(rows[0]);
}

export function currentPrinterMonitor(row?: PrinterMonitorRow) {
  const snapshot = row?.snapshot && row.last_seen_ms !== null && Date.now() - row.last_seen_ms <= printerReportLifetimeMs ? row.snapshot : null;
  const selected = row?.selected_printer_name;
  const printer = snapshot && selected && selected !== snapshot.name ? { ...snapshot, switchingTo: selected } : snapshot;
  return {
    paired: Boolean(row), printer, lastSeen: row?.last_seen_ms ?? 0,
    selectable: selected !== undefined && Boolean(snapshot?.installed?.length),
  };
}
