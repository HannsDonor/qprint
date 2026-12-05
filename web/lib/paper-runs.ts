import { paperSize } from "./print-batch";
import type { PrintColor } from "./print-colors";
import type { PrintOrientation } from "./print-pdf";

export type RunSettings = { copies: number; orientation: PrintOrientation };
export type PaperRun = { paper: string; pages: number[] } & Partial<RunSettings>;

export function planPaperRuns(papers: readonly string[], settings?: readonly RunSettings[]): PaperRun[] {
  const groups = new Map<string, Map<string, PaperRun>>();
  for (const [index, paper] of papers.entries()) {
    const size = paperSize(paper);
    let runs = groups.get(size);
    if (!runs) groups.set(size, runs = new Map());
    const pageSettings = settings?.[index];
    const key = pageSettings ? `${pageSettings.orientation}:${pageSettings.copies}` : "";
    let run = runs.get(key);
    if (!run) {
      run = { paper, pages: [], ...pageSettings };
      runs.set(key, run);
    }
    run.pages.push(index + 1);
  }
  return [...groups.values()].flatMap((runs) => [...runs.values()]);
}

export function readPaperRuns(value: PaperRun[] | string | null | undefined) {
  return (typeof value === "string" ? JSON.parse(value) as PaperRun[] : value) ?? [];
}

export function countRunColors(run: PaperRun, colors: readonly PrintColor[]) {
  const counts = { black_white: 0, colored: 0 };
  for (const page of run.pages) {
    const color = colors[page - 1];
    if (!color) throw new Error("A paper run refers to a page outside the order.");
    counts[color] += 1;
  }
  return counts;
}

export function countPrintSheets(runs: readonly PaperRun[], colors: readonly PrintColor[], defaultCopies = 1) {
  const groups = new Map<string, { paper: string; pages: Record<PrintColor, number> }>();
  for (const run of runs) {
    let group = groups.get(run.paper);
    if (!group) {
      group = { paper: run.paper, pages: { black_white: 0, colored: 0 } };
      groups.set(run.paper, group);
    }
    const counts = countRunColors(run, colors);
    const copies = run.copies ?? defaultCopies;
    group.pages.black_white += counts.black_white * copies;
    group.pages.colored += counts.colored * copies;
  }
  return [...groups.values()];
}

export function paperRatePriority(requested: string, offered: string | null) {
  if (offered === requested) return 0;
  if (offered === null) return 2;
  return paperSize(offered) === paperSize(requested) ? 1 : 3;
}
