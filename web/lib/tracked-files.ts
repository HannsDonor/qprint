import { readPaperRuns, type PaperRun } from "./paper-runs";
import { formatPageRanges, printColorLabels, type PrintColorMode, type PrintRange } from "./print-colors";

export type TrackedSettings = {
  paper_size: string; orientation: string; copies: number; color_mode: PrintColorMode;
  paper_runs: PaperRun[] | string | null;
};
export type TrackedDocument = {
  id: number; original_filename: string; page_count: number | null;
  page_ranges: PrintRange[] | string | null; available: number;
};

export function trackedFiles(documents: TrackedDocument[], settings?: TrackedSettings) {
  // Paper runs index selected pages across the entire job, even when a file expires.
  const runs = readPaperRuns(settings?.paper_runs);
  let offset = 0;
  return documents.flatMap(({ id, original_filename, page_count, page_ranges, available }) => {
    const ranges = typeof page_ranges === "string" ? JSON.parse(page_ranges) as PrintRange[] | null : page_ranges;
    const first = offset + 1;
    offset += ranges?.length ? ranges.reduce((sum, range) => sum + range.end - range.start + 1, 0) : page_count ?? 0;
    if (!available) return [];
    const pages = ranges?.length ? formatPageRanges(ranges) : page_count === 1 ? "1" : page_count ? `1–${page_count}` : null;
    const file = { id, name: original_filename, pages };
    if (!settings) return [file];
    const parts = runs.filter(run => run.pages.some(page => page >= first && page <= offset));
    const colors = new Set(ranges?.map(range => range.color ?? settings.color_mode));
    const mode = colors.size === 1 ? ranges?.[0].color ?? settings.color_mode : settings.color_mode;
    const papers = [...new Set(parts.map(run => run.paper))].join(" / ") || settings.paper_size;
    const copies = parts[0]?.copies ?? settings.copies;
    const layout = parts[0]?.orientation ?? settings.orientation;
    return [{ ...file, settings: [papers, layout === "landscape" ? "Landscape" : "Portrait", printColorLabels[mode],
      copies === 1 ? "1 copy" : `${copies} copies`].join(" · ") }];
  });
}
