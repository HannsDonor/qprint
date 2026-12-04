"use client";

import { useEffect, useRef, useState } from "react";
import type { PDFDocumentLoadingTask, PDFDocumentProxy, RenderTask } from "pdfjs-dist";

export default function PdfPreviewPage({ source, page }: { source: string | File; page: number }) {
  const [preview, setPreview] = useState<{ url: string; pdf: PDFDocumentProxy | null }>();

  useEffect(() => {
    let active = true;
    let task: PDFDocumentLoadingTask | undefined;
    const url = typeof source === "string" ? source : URL.createObjectURL(source);
    async function load() {
      try {
        const pdfjs = await import("pdfjs-dist");
        if (!active) return;
        pdfjs.GlobalWorkerOptions.workerSrc = new URL("pdfjs-dist/build/pdf.worker.min.mjs", import.meta.url).toString();
        task = pdfjs.getDocument({ url, isEvalSupported: false, useSystemFonts: true });
        const pdf = await task.promise;
        if (active) setPreview({ url, pdf });
      } catch {
        if (active) setPreview({ url, pdf: null });
      }
    }
    void load();
    return () => {
      active = false;
      void task?.destroy().catch(() => undefined);
      if (typeof source !== "string") URL.revokeObjectURL(url);
    };
  }, [source]);

  return <div className="pdf-preview-surface">
    {!preview ? <p role="status">Loading page preview…</p>
      : preview.pdf ? <PageCanvas key={`${preview.url}#${page}`} pdf={preview.pdf} url={preview.url} page={page} />
        : <PreviewError url={preview.url} page={page} />}
  </div>;
}

function PreviewError({ url, page }: { url: string; page: number }) {
  return <p role="status">Preview unavailable. <a href={`${url}#page=${page}`} target="_blank" rel="noopener noreferrer">Open the PDF in a new tab</a>.</p>;
}

function PageCanvas({ pdf, url, page }: { pdf: PDFDocumentProxy; url: string; page: number }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [status, setStatus] = useState<"loading" | "ready" | "failed">("loading");

  useEffect(() => {
    const surface = canvas.current;
    if (!surface) return;
    let active = true;
    let render: RenderTask | undefined;
    async function draw(pdf: PDFDocumentProxy, target: HTMLCanvasElement) {
      try {
        const sheet = await pdf.getPage(page);
        if (!active) return;
        const size = sheet.getViewport({ scale: 1 });
        const viewport = sheet.getViewport({ scale: 1200 / Math.max(size.width, size.height) });
        target.width = Math.max(1, Math.ceil(viewport.width));
        target.height = Math.max(1, Math.ceil(viewport.height));
        render = sheet.render({ canvas: target, viewport });
        await render.promise;
        if (active) setStatus("ready");
      } catch {
        if (active) setStatus("failed");
      }
    }
    void draw(pdf, surface);
    return () => {
      active = false;
      render?.cancel();
    };
  }, [pdf, page]);

  return <>
    <canvas ref={canvas} role="img" aria-label={`Preview of page ${page}`} hidden={status !== "ready"} />
    {status === "failed" && <PreviewError url={url} page={page} />}
    {status === "loading" && <p role="status">Loading page preview…</p>}
  </>;
}
