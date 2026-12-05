"use client";

import { ChevronLeft, ChevronRight } from "lucide-react";
import { useEffect, useEffectEvent, useRef, useState, type RefObject } from "react";
import type { PDFDocumentLoadingTask } from "pdfjs-dist";
import type { PDFViewer } from "pdfjs-dist/web/pdf_viewer.mjs";
import "pdfjs-dist/web/pdf_viewer.css";

export type PdfPreviewNavigation = { goToPage: (page: number) => void };

export function PreviewPageNavigation({ page, count, onPage }: { page: number; count: number; onPage: (page: number) => void }) {
  return <div className="preview-page-nav">
    {count > 1 && <button className="flow-button" type="button" disabled={page <= 1} onClick={() => onPage(page - 1)} aria-label="Previous page"><ChevronLeft size={19} aria-hidden="true" /></button>}
    <span className="preview-page-count" aria-live="polite">Page {page} of {count}</span>
    {count > 1 && <button className="flow-button" type="button" disabled={page >= count} onClick={() => onPage(page + 1)} aria-label="Next page"><ChevronRight size={19} aria-hidden="true" /></button>}
  </div>;
}

export default function PdfPreviewPage({ source, initialPage = 1, onPageChange, navigation }: {
  source: string | File;
  initialPage?: number;
  onPageChange: (page: number) => void;
  navigation: RefObject<PdfPreviewNavigation | null>;
}) {
  const container = useRef<HTMLDivElement>(null);
  const [readySource, setReadySource] = useState<string | File>();
  const [failure, setFailure] = useState<{ source: string | File; url: string }>();
  const startPage = useEffectEvent(() => initialPage);
  const notifyPage = useEffectEvent((page: number) => onPageChange(page));

  useEffect(() => {
    const viewport = container.current;
    if (!viewport) return;
    const lifetime = new AbortController();
    const { signal } = lifetime;
    const url = typeof source === "string" ? source : URL.createObjectURL(source);
    let task: PDFDocumentLoadingTask | undefined;
    let viewer: PDFViewer | undefined;

    async function load(container: HTMLDivElement) {
      try {
        const pdfjs = await import("pdfjs-dist");
        const { PDFViewer, EventBus } = await import("pdfjs-dist/web/pdf_viewer.mjs");
        if (signal.aborted) return;
        pdfjs.GlobalWorkerOptions.workerSrc = new URL("pdfjs-dist/build/pdf.worker.min.mjs", import.meta.url).toString();
        task = pdfjs.getDocument({ url, isEvalSupported: false, useSystemFonts: true });
        const pdf = await task.promise;
        if (signal.aborted) return;

        const eventBus = new EventBus();
        const options = { container, eventBus, abortSignal: signal, textLayerMode: 0, annotationMode: pdfjs.AnnotationMode.DISABLE };
        const current = new PDFViewer(options);
        viewer = current;
        eventBus.on("pagesinit", () => {
          current.currentScaleValue = "page-width";
          current.currentPageNumber = Math.min(startPage(), pdf.numPages);
          navigation.current = { goToPage: (page) => { current.currentPageNumber = page; } };
          setReadySource(source);
        }, { signal });
        eventBus.on("pagechanging", ({ pageNumber }: { pageNumber: number }) => notifyPage(pageNumber), { signal });
        current.setDocument(pdf);
      } catch {
        if (!signal.aborted) setFailure({ source, url });
      }
    }

    void load(viewport);
    return () => {
      navigation.current = null;
      lifetime.abort();
      // The viewer uses null to unload pages, although its declaration omits it.
      viewer?.setDocument(null!);
      void task?.destroy().catch(() => undefined);
      if (typeof source !== "string") URL.revokeObjectURL(url);
    };
  }, [source, navigation]);

  const failed = failure?.source === source ? failure : undefined;
  return <div className="pdf-preview-surface">
    <div ref={container} className="pdf-preview-scroll" tabIndex={0} aria-label="Scrollable document preview">
      <div className="pdfViewer" />
    </div>
    {failed ? <div className="pdf-preview-message">
      <p role="status">Preview unavailable.</p>
      <a className="flow-button" href={failed.url} target="_blank" rel="noopener noreferrer">Open PDF in a new tab</a>
    </div> : readySource !== source && <p className="pdf-preview-message" role="status">Loading preview…</p>}
  </div>;
}
