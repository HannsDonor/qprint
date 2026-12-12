"use client";

import { ChevronLeft, ChevronRight } from "lucide-react";
import type { PDFDocumentLoadingTask, PDFDocumentProxy, RenderTask } from "pdfjs-dist";
import { useEffect, useRef, useState } from "react";
import { printSheetSize } from "@/lib/print-pdf";
import { queuePreviewPages, type QueueJob } from "@/lib/print-queue";

function Sheet({ pdf, page, settings, gray }: {
  pdf: PDFDocumentProxy; page: number; settings: QueueJob["settings"]; gray: boolean;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [state, setState] = useState<"loading" | "ready" | "failed">("loading");
  const paper = settings?.paper;
  const orientation = settings?.orientation;

  useEffect(() => {
    let disposed = false;
    let render: RenderTask | undefined;
    async function draw() {
      try {
        const source = await pdf.getPage(page);
        const target = canvas.current;
        if (disposed || !target) return;
        const view = source.getViewport({ scale: 1 });
        const [width, height] = (paper && orientation && printSheetSize(paper, orientation)) || [view.width, view.height];
        const scale = 1200 / Math.max(width, height);
        target.width = Math.round(width * scale);
        target.height = Math.round(height * scale);
        const viewport = source.getViewport({ scale: Math.min(target.width / view.width, target.height / view.height) });
        render = source.render({
          canvas: target, viewport, intent: "print",
          transform: [1, 0, 0, 1, (target.width - viewport.width) / 2, (target.height - viewport.height) / 2],
        });
        await render.promise;
        if (!disposed) setState("ready");
      } catch {
        if (!disposed) setState("failed");
      }
    }
    void draw();
    return () => { disposed = true; render?.cancel(); };
  }, [pdf, page, paper, orientation]);

  return <>
    <canvas ref={canvas} hidden={state !== "ready"} style={{ filter: gray ? "grayscale(1)" : undefined }} />
    {state !== "ready" && <span role="status">{state === "failed" ? "Preview unavailable" : "Loading preview…"}</span>}
  </>;
}

function PreviewFile({ fileId, page, settings, gray }: {
  fileId: number; page: number; settings: QueueJob["settings"]; gray: boolean;
}) {
  const [pdf, setPdf] = useState<PDFDocumentProxy | null>();
  useEffect(() => {
    let disposed = false;
    let task: PDFDocumentLoadingTask | undefined;
    async function load() {
      try {
        const pdfjs = await import("pdfjs-dist");
        if (disposed) return;
        pdfjs.GlobalWorkerOptions.workerSrc = new URL("pdfjs-dist/build/pdf.worker.min.mjs", import.meta.url).toString();
        task = pdfjs.getDocument({
          url: `/api/owner/queue/file?id=${fileId}`, isEvalSupported: false, useSystemFonts: true,
        });
        const document = await task.promise;
        if (!disposed) setPdf(document);
      } catch {
        if (!disposed) setPdf(null);
      }
    }
    void load();
    return () => { disposed = true; void task?.destroy().catch(() => undefined); };
  }, [fileId]);

  if (!pdf) return <span role="status">{pdf === null ? "Preview unavailable" : "Loading preview…"}</span>;
  return <Sheet key={page} pdf={pdf} page={page} settings={settings} gray={gray} />;
}

export default function QueuePreview({ job, counter }: { job: QueueJob; counter: boolean }) {
  const [index, setIndex] = useState(0);
  const [enlarged, setEnlarged] = useState(false);
  const pages = queuePreviewPages(job);
  const current = pages[index];
  if (!current) return null;
  const file = job.files[current.fileIndex];
  const name = counter ? `File ${current.fileIndex + 1}` : file.name;
  const label = `${name} · Page ${current.page}`;

  return <div className="queue-preview">
    <button type="button" className="queue-sheet" aria-label={`${enlarged ? "Reduce" : "Enlarge"} preview of ${label}`}
      aria-pressed={enlarged} onClick={() => setEnlarged(!enlarged)}>
      <PreviewFile key={file.id} fileId={file.id} page={current.page} settings={job.settings} gray={current.color === "black_white"} />
    </button>
    <div className="queue-preview-nav">
      {pages.length > 1 && <button type="button" aria-label="Previous print page" disabled={index === 0} onClick={() => setIndex(index - 1)}><ChevronLeft size={18} /></button>}
      <span aria-live="polite" title={label}><span>{name}</span> · Page {current.page}</span>
      {pages.length > 1 && <button type="button" aria-label="Next print page" disabled={index === pages.length - 1} onClick={() => setIndex(index + 1)}><ChevronRight size={18} /></button>}
    </div>
  </div>;
}
