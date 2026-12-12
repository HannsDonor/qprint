import type { PDFDocument, PDFPage } from "pdf-lib";
import type { PrintRange } from "./print-colors";

export type { PrintRange } from "./print-colors";
export const maxOrderFiles = 20;
export const maxPdfFileMB = 20;
export const maxOrderUploadMB = 50;
export const bytesPerMB = 1024 * 1024;
export const maxAutomaticPdfBytes = 100 * 1024 * 1024;
// Hundredths of an inch, matching the desktop print reader.
const paperSizes: Record<string, [number, number]> = {
  A4: [827, 1169], A3: [1169, 1654], A5: [583, 827], A2: [1654, 2339], A1: [2339, 3311], A0: [3311, 4681],
  Short: [850, 1100], Long: [850, 1300], Letter: [850, 1100], Legal: [850, 1400],
};
export const printPaperSizes = Object.keys(paperSizes);
export function printSheetSize(paper: string, orientation: string) {
  if (!printPaperSizes.includes(paper)) return null;
  const [short, long] = paperSizes[paper];
  return orientation === "landscape" ? [long, short] : [short, long];
}

export type PrintOrientation = "portrait" | "landscape";
export type PrintPageLayout = { paper: string | null; orientation: PrintOrientation | null };
const detectablePaperSizes = Object.entries(paperSizes).filter(([paper]) => paper !== "Short");
const paperMatchTolerancePoints = 3;

function visiblePage(page: PDFPage) {
  const box = page.getCropBox();
  const rotation = ((page.getRotation().angle % 360) + 360) % 360;
  const sideways = rotation === 90 || rotation === 270;
  return { box, rotation, width: sideways ? box.height : box.width, height: sideways ? box.width : box.height };
}

export async function readPrintPageLayouts(pdf: PDFDocument): Promise<PrintPageLayout[]> {
  const { PDFName, PDFNumber } = await import("pdf-lib");
  const userUnit = PDFName.of("UserUnit");
  return pdf.getPages().map((page) => {
    const { width, height } = visiblePage(page);
    const value = page.node.lookup(userUnit);
    const scale = value instanceof PDFNumber ? value.asNumber() : 1;
    const shortSide = Math.min(width, height) * scale;
    const longSide = Math.max(width, height) * scale;
    const paper = detectablePaperSizes.find(([, [short, long]]) =>
      Math.abs(shortSide - short * 0.72) <= paperMatchTolerancePoints
      && Math.abs(longSide - long * 0.72) <= paperMatchTolerancePoints)?.[0] ?? null;
    return { paper, orientation: width === height ? null : width > height ? "landscape" : "portrait" };
  });
}

export async function fitPrintPreview(source: PDFDocument, paper: string | readonly string[], orientation: PrintOrientation | readonly PrintOrientation[], signal?: AbortSignal) {
  const { PDFDocument, degrees } = await import("pdf-lib");
  const preview = await PDFDocument.create();
  for (const [index, page] of source.getPages().entries()) {
    signal?.throwIfAborted();
    const size = typeof paper === "string" ? paper : paper[index];
    const layout = typeof orientation === "string" ? orientation : orientation[index];
    const dimensions = printSheetSize(size, layout);
    if (!dimensions) throw new Error("Choose a paper size to preview.");
    const [width, height] = dimensions.map((dimension) => dimension * 0.72);
    const { box, rotation, width: pageWidth, height: pageHeight } = visiblePage(page);
    const sheet = preview.addPage([width, height]);
    if (!page.node.Contents()) continue;
    const embedded = await preview.embedPage(page, { left: box.x, bottom: box.y, right: box.x + box.width, top: box.y + box.height });
    const scale = Math.min(width / pageWidth, height / pageHeight);
    const x = (width - pageWidth * scale) / 2;
    const y = (height - pageHeight * scale) / 2;
    sheet.drawPage(embedded, {
      x: x + (rotation === 180 || rotation === 270 ? pageWidth * scale : 0),
      y: y + (rotation === 90 || rotation === 180 ? pageHeight * scale : 0),
      xScale: scale,
      yScale: scale,
      rotate: degrees(-rotation),
    });
  }
  return preview;
}

export async function appendPrintPages(target: PDFDocument, input: ArrayBuffer | Uint8Array | PDFDocument, ranges: PrintRange[]) {
  const { PDFDocument } = await import("pdf-lib");
  const source = input instanceof PDFDocument ? input : await PDFDocument.load(input, { updateMetadata: false, throwOnInvalidObject: true });
  const selected: number[] = [];
  let previousEnd = 0;
  for (const { start, end } of ranges) {
    if (!Number.isInteger(start) || !Number.isInteger(end) || start <= previousEnd || end < start || end > source.getPageCount()) {
      throw new Error("A selected page range is invalid.");
    }
    for (let page = start; page <= end; page++) selected.push(page - 1);
    previousEnd = end;
  }
  if (!selected.length) throw new Error("Select at least one page to print.");
  const forms = source.getForm().getFields();
  if (forms.length) source.getForm().flatten();
  for (const page of await target.copyPages(source, selected)) target.addPage(page);
}
