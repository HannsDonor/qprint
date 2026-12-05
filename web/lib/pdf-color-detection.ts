import type { PrintColor } from "./print-colors";

const scanSize = 900;

function hasVisibleColor(pixels: Uint8ClampedArray, offset: number) {
  const red = pixels[offset];
  const green = pixels[offset + 1];
  const blue = pixels[offset + 2];
  const difference = Math.max(red, green, blue) - Math.min(red, green, blue);
  return difference * pixels[offset + 3] >= 24 * 255;
}

export function containsColor(pixels: Uint8ClampedArray, width: number) {
  const stride = width * 4;
  let connectedPixels = 0;
  for (let offset = 0; offset < pixels.length; offset += 4) {
    if (!hasVisibleColor(pixels, offset)) continue;
    // A slight tint or isolated pixels from a grayscale scan should not count as color.
    const left = offset % stride !== 0 && hasVisibleColor(pixels, offset - 4);
    const above = offset >= stride && hasVisibleColor(pixels, offset - stride);
    if ((left || above) && ++connectedPixels >= 10) return true;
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
      const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
      const color = containsColor(pixels, canvas.width) ? "colored" : "black_white";
      page.cleanup();
      onPage(number, color);
    }
  } finally {
    canvas.width = canvas.height = 0;
    signal.removeEventListener("abort", abort);
    if (!signal.aborted) await task.destroy();
  }
}
