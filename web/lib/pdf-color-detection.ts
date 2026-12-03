import type { PrintColor } from "./print-colors";

const scanSize = 900;

export function containsColor(pixels: Uint8ClampedArray) {
  let coloredPixels = 0;
  for (let offset = 0; offset < pixels.length; offset += 4) {
    const max = Math.max(pixels[offset], pixels[offset + 1], pixels[offset + 2]);
    const min = Math.min(pixels[offset], pixels[offset + 1], pixels[offset + 2]);
    if (max - min >= 12 && ++coloredPixels >= 6) return true;
  }
  return false;
}

export async function detectPdfColor(file: File, pages: number[], signal: AbortSignal, onPage: (page: number, color: PrintColor) => void) {
  const pdfjs = await import("pdfjs-dist");
  signal.throwIfAborted();
  pdfjs.GlobalWorkerOptions.workerSrc = new URL("pdfjs-dist/build/pdf.worker.min.mjs", import.meta.url).toString();
  const data = await file.arrayBuffer();
  signal.throwIfAborted();
  const task = pdfjs.getDocument({ data, isEvalSupported: false, stopAtErrors: true, useSystemFonts: true });
  const abort = () => { void task.destroy().catch(() => undefined); };
  signal.addEventListener("abort", abort, { once: true });
  const canvas = document.createElement("canvas");
  try {
    const pdf = await task.promise;
    const context = canvas.getContext("2d", { willReadFrequently: true });
    if (!context) throw new Error("Color detection is unavailable in this browser.");
    for (const number of pages) {
      signal.throwIfAborted();
      const page = await pdf.getPage(number);
      const size = page.getViewport({ scale: 1 });
      const viewport = page.getViewport({ scale: scanSize / Math.max(size.width, size.height) });
      canvas.width = Math.max(1, Math.ceil(viewport.width));
      canvas.height = Math.max(1, Math.ceil(viewport.height));
      await page.render({ canvas, canvasContext: context, viewport, intent: "print" }).promise;
      signal.throwIfAborted();
      const color = containsColor(context.getImageData(0, 0, canvas.width, canvas.height).data) ? "colored" : "black_white";
      page.cleanup();
      onPage(number, color);
    }
  } finally {
    canvas.width = canvas.height = 0;
    signal.removeEventListener("abort", abort);
    if (!signal.aborted) await task.destroy();
  }
}
