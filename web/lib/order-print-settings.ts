import "server-only";
import { createHash } from "node:crypto";
import type { Pool, PoolConnection, RowDataPacket } from "mysql2/promise";
import { colorRanges, formatPages, pageNumbers, pageRangeTextLimit, parseColorPages, printColors, type PrintColor, type PrintColorMode, type PrintRange } from "@/lib/print-colors";
import { printPaperSizes, type PrintOrientation } from "@/lib/print-pdf";
import { readPaperRuns, type PaperRun } from "@/lib/paper-runs";

export class OrderSettingsError extends Error {}

type Settings = { paper_size: string; color_mode: PrintColorMode; copies: number; orientation: PrintOrientation; paper_sizes?: string[]; per_file_settings?: boolean };
type EditableDocument = {
  id: number; original_filename: string; page_count: number; expires_at: Date | null;
  deleted_at: Date | null; page_ranges: PrintRange[];
};

export type PrintSettingsEditorData = {
  revision: string;
  settings: Settings;
  files: { id: number; name: string; pages: number; selection: string }[];
};

export async function readOrderPrintSettings(connection: Pick<Pool, "query">, jobId: number) {
  const [[saved]] = await connection.query<(RowDataPacket & Settings & { paper_runs: PaperRun[] | string | null; priority: number })[]>(
    `SELECT p.paper_size, p.color_mode, p.copies, p.orientation, p.paper_runs, (j.print_type = 'priority') AS priority
      FROM print_settings p JOIN print_jobs j ON j.id = p.job_id WHERE p.job_id = ?`, [jobId],
  );
  const [rows] = await connection.query<(RowDataPacket & Omit<EditableDocument, "page_ranges"> & {
    page_ranges: PrintRange[] | string | null;
  })[]>(`SELECT id, original_filename, page_count, expires_at, deleted_at, page_ranges
    FROM documents WHERE job_id = ? ORDER BY id`, [jobId]);
  if (!saved || !rows.length) return null;
  const paperRuns = readPaperRuns(saved.paper_runs);
  const settings: Settings = {
    paper_size: saved.paper_size, color_mode: saved.color_mode, copies: saved.copies, orientation: saved.orientation,
    ...(paperRuns.length ? { paper_sizes: [...new Set(paperRuns.map((run) => run.paper))] } : {}),
    ...(paperRuns.some((run) => run.copies !== undefined || run.orientation !== undefined) ? { per_file_settings: true } : {}),
  };
  const documents = rows.map((row) => ({
    ...row,
    page_ranges: (typeof row.page_ranges === "string" ? JSON.parse(row.page_ranges) as PrintRange[] | null : row.page_ranges) ?? [],
  }));
  const revision = createHash("sha256").update(JSON.stringify([
    settings.paper_size, settings.orientation, settings.copies, settings.color_mode,
    documents.map(({ id, page_ranges }) => [id, page_ranges.map(({ start, end, color }) => [start, end, color])]),
    ...(paperRuns.length ? [paperRuns] : []),
  ])).digest("hex");
  return { settings, documents, revision, paperRuns, priority: Boolean(saved.priority) };
}

type OrderPrintSettings = NonNullable<Awaited<ReturnType<typeof readOrderPrintSettings>>>;

export function assertEditableFiles(documents: EditableDocument[]) {
  if (documents.some((document) => document.deleted_at || (document.expires_at && document.expires_at.getTime() <= Date.now()))) {
    throw new OrderSettingsError("The files for this order have expired.");
  }
}

export function settingsEditorData(current: OrderPrintSettings): PrintSettingsEditorData {
  return {
    revision: current.revision,
    settings: current.settings,
    files: current.documents.map(({ id, original_filename, page_count, page_ranges }) => ({
      id, name: original_filename, pages: page_count, selection: formatPages(pageNumbers(page_ranges)),
    })),
  };
}

function parseDocumentPages(selection: unknown, maximum: number) {
  if (typeof selection !== "string" || !selection.trim() || selection.length > pageRangeTextLimit(maximum)) {
    throw new OrderSettingsError("Enter the pages to print for each PDF.");
  }
  try { return parseColorPages(selection, Array.from({ length: maximum }, (_, index) => index + 1)); }
  catch (failure) { throw new OrderSettingsError((failure as Error).message); }
}

export async function saveOrderPrintSettings(connection: PoolConnection, jobId: number, current: OrderPrintSettings, edits: {
  paper: unknown; orientation: unknown; copies: unknown; color: unknown; files?: unknown;
}) {
  const { paper, orientation, copies, color, files } = edits;
  if (current.settings.per_file_settings && (copies !== current.settings.copies || orientation !== current.settings.orientation)) {
    throw new OrderSettingsError("To change the layout or copies for individual files, create a new print job.");
  }
  if (current.paperRuns.length && (paper !== current.settings.paper_size || files !== undefined)) {
    throw new OrderSettingsError("To change paper sizes or page ranges, start a new mixed-paper order.");
  }
  if (typeof paper !== "string" || !printPaperSizes.includes(paper)
    || (orientation !== "portrait" && orientation !== "landscape")
    || typeof copies !== "number" || !Number.isInteger(copies) || copies < 1 || copies > 999
    || (color !== "keep" && !printColors.includes(color as PrintColor))) {
    throw new OrderSettingsError("Check the paper size, orientation, color, and copies.");
  }
  if (files !== undefined && (!Array.isArray(files) || files.length !== current.documents.length)) {
    throw new OrderSettingsError("Choose pages for every PDF in the order.");
  }

  let selected = 0;
  let colored = 0;
  let pageSelectionChanged = false;
  const updates = current.documents.map((document, index) => {
    const originalPages = pageNumbers(document.page_ranges);
    const pages = files === undefined ? originalPages : parseDocumentPages(files[index], document.page_count);
    if (!pages.length) throw new OrderSettingsError("Choose at least one page from each PDF.");
    if (pages.length !== originalPages.length || pages.some((page, slot) => page !== originalPages[slot])) pageSelectionChanged = true;
    const mode = color === "keep" ? current.settings.color_mode : color;
    const originalColors = new Set(pageNumbers(document.page_ranges.filter((range) => range.color === "colored")));
    const colorPages = mode === "colored" ? pages : mode === "mixed" ? pages.filter((page) => originalColors.has(page)) : [];
    selected += pages.length;
    colored += colorPages.length;
    return { id: document.id, ranges: colorRanges(pages, colorPages) };
  });
  const colorMode = colored === 0 ? "black_white" : colored === selected ? "colored" : "mixed";
  await connection.execute("UPDATE print_settings SET paper_size = ?, orientation = ?, copies = ?, color_mode = ? WHERE job_id = ?",
    [paper, orientation, copies, colorMode, jobId]);
  for (const update of updates) {
    await connection.execute("UPDATE documents SET page_ranges = ? WHERE id = ? AND job_id = ?", [JSON.stringify(update.ranges), update.id, jobId]);
  }
  return pageSelectionChanged;
}
