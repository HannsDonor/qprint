import { useEffect, useRef, useState } from "react";
import type { PrintColor } from "@/lib/print-colors";

type PageColors = Record<string, Record<number, PrintColor>>;
const emptyColors: PageColors = {};

export function usePdfColorDetection(
  files: { file: File; previewUrl: string }[],
  selectedPages: number[][],
  enabled: boolean,
) {
  const cache = useRef(new WeakMap<File, Map<number, PrintColor | null>>());
  const [result, setResult] = useState<{ selectedPages: number[][]; colors: PageColors; incomplete: boolean } | null>(null);
  const current = result?.selectedPages === selectedPages ? result : null;

  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    const { signal } = controller;
    const cachedFiles = cache.current;

    async function scan() {
      const colors: PageColors = {};
      let incomplete = false;
      for (const [index, { file, previewUrl }] of files.entries()) {
        if (signal.aborted) return;
        const cachedPages = cachedFiles.get(file) ?? new Map<number, PrintColor | null>();
        cachedFiles.set(file, cachedPages);
        const pages = selectedPages[index];
        const pending = pages.filter((page) => !cachedPages.has(page));
        if (pending.length) {
          try {
            const { detectPdfColor } = await import("@/lib/pdf-color-detection");
            signal.throwIfAborted();
            await detectPdfColor(file, pending, signal, (page, color) => cachedPages.set(page, color));
          } catch {
            if (signal.aborted) return;
            for (const page of pending) {
              if (!cachedPages.has(page)) cachedPages.set(page, null);
            }
          }
        }
        const fileColors: Record<number, PrintColor> = {};
        for (const page of pages) {
          const color = cachedPages.get(page);
          if (color) fileColors[page] = color;
          else incomplete = true;
        }
        colors[previewUrl] = fileColors;
      }
      return { selectedPages, colors, incomplete };
    }

    void scan().then((scanResult) => {
      if (!signal.aborted && scanResult) setResult(scanResult);
    });
    return () => controller.abort();
  }, [files, selectedPages, enabled]);

  return {
    colors: current?.colors ?? emptyColors,
    checking: enabled && !current,
    incomplete: enabled && current?.incomplete === true,
  };
}
