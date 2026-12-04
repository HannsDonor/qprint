import { paperSize } from "./print-batch";
import type { PrintColor } from "./print-colors";

export type PaperRun = { paper: string; pages: number[] };

export function planPaperRuns(papers: readonly string[]): PaperRun[] {
  const runs = new Map<string, PaperRun>();
  for (const [index, paper] of papers.entries()) {
    const size = paperSize(paper);
    let run = runs.get(size);
    if (!run) {
      run = { paper, pages: [] };
      runs.set(size, run);
    }
    run.pages.push(index + 1);
  }
  return [...runs.values()];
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

export function paperRatePriority(requested: string, offered: string | null) {
  if (offered === requested) return 0;
  if (offered === null) return 2;
  return paperSize(offered) === paperSize(requested) ? 1 : 3;
}
