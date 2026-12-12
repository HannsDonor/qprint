export const printColors = ["black_white", "colored"] as const;
export type PrintColor = typeof printColors[number];
export type PrintColorMode = PrintColor | "mixed";
export type PrintRange = { start: number; end: number; color?: PrintColor };

export const printColorLabels = { black_white: "Black & white", colored: "Color", mixed: "Mixed color" };
const pageRangePattern = /^\s*(\d+)\s*(?:[-–]\s*(\d+)\s*)?$/;

export function oppositePrintColor(color: PrintColor): PrintColor {
  return color === "colored" ? "black_white" : "colored";
}

export function pageNumbers(ranges: PrintRange[]) {
  return ranges.flatMap(({ start, end }) => Array.from({ length: end - start + 1 }, (_, index) => start + index));
}

export function pageRangeTextLimit(pageCount: number) {
  return Math.max(1600, pageCount * (String(pageCount).length + 2));
}

export function parsePageSelection(input: string, pageCount: number): PrintRange[] {
  if (!input.trim()) return [];
  const ranges = input.split(",").map((part) => {
    const match = pageRangePattern.exec(part);
    if (!match) throw new Error("Use page numbers or ranges, such as 2, 5–8.");
    const start = Number(match[1]);
    const end = Number(match[2] ?? start);
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 1 || end < start || end > pageCount) {
      throw new Error(`Enter pages from 1 to ${pageCount} in ascending ranges.`);
    }
    return { start, end };
  });
  ranges.sort((a, b) => a.start - b.start);

  const selection: PrintRange[] = [];
  for (const range of ranges) {
    const previous = selection.at(-1);
    if (previous && range.start <= previous.end + 1) previous.end = Math.max(previous.end, range.end);
    else selection.push(range);
  }
  return selection;
}

export function parseColorPages(input: string, selected: number[]) {
  const result = new Set<number>();
  const allowed = new Set(selected);
  for (const part of input.trim() ? input.split(",") : []) {
    const match = pageRangePattern.exec(part);
    if (!match) throw new Error("Use page numbers or ranges, such as 2, 5–8.");
    const start = Number(match[1]);
    const end = Number(match[2] ?? start);
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 1 || end < start || end - start >= selected.length) {
      throw new Error("Use a valid range of selected pages.");
    }
    for (let page = start; page <= end; page++) {
      if (!allowed.has(page)) throw new Error(`Page ${page} is outside the selected pages.`);
      result.add(page);
    }
  }
  return [...result].sort((a, b) => a - b);
}

export function colorRanges(selected: number[], colorPages: number[]): Required<PrintRange>[] {
  const colored = new Set(colorPages);
  const ranges: Required<PrintRange>[] = [];
  for (const page of selected) {
    const color = colored.has(page) ? "colored" : "black_white";
    const previous = ranges.at(-1);
    if (previous?.color === color && previous.end + 1 === page) previous.end = page;
    else ranges.push({ start: page, end: page, color });
  }
  return ranges;
}

export function formatPageRanges(ranges: PrintRange[]) {
  return ranges.map(({ start, end }) => start === end ? String(start) : `${start}–${end}`).join(", ");
}

export function formatPages(pages: number[]) {
  return formatPageRanges(colorRanges(pages, []));
}
