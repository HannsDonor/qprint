"use client";

import { useEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, ExternalLink, X } from "lucide-react";
import { appendPrintPages, fitPrintPreview, type PrintOrientation, type PrintRange } from "@/lib/print-pdf";
import PdfPreviewPage from "./pdf-preview-page";

export default function PrintPreview({ files, paper, orientation }: {
  files: { file: File; pageRanges: PrintRange[] }[]; paper: string | readonly string[]; orientation: PrintOrientation;
}) {
  const [url, setUrl] = useState("");
  const [page, setPage] = useState(1);
  const [pageCount, setPageCount] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const controller = useRef<AbortController | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  useEffect(() => () => controller.current?.abort(), []);

  useEffect(() => {
    const preview = dialog.current;
    if (!url || !preview) return;
    preview.showModal();
    closeButton.current?.focus();
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      preview.close();
      document.body.style.overflow = previousOverflow;
    };
  }, [url]);

  useEffect(() => () => { if (url) URL.revokeObjectURL(url); }, [url]);

  function closePreview() {
    dialog.current?.close();
    setUrl("");
    trigger.current?.focus({ preventScroll: true });
  }

  async function openPreview() {
    if (controller.current) return;
    const attempt = new AbortController();
    controller.current = attempt;
    setBusy(true);
    setError("");
    try {
      const { PDFDocument } = await import("pdf-lib");
      attempt.signal.throwIfAborted();
      const selected = await PDFDocument.create();
      for (const item of files) {
        attempt.signal.throwIfAborted();
        await appendPrintPages(selected, await item.file.arrayBuffer(), item.pageRanges);
      }
      const preview = await fitPrintPreview(selected, paper, orientation, attempt.signal);
      const bytes = new Uint8Array(await preview.save());
      if (!attempt.signal.aborted) {
        setPage(1);
        setPageCount(preview.getPageCount());
        setUrl(URL.createObjectURL(new Blob([bytes], { type: "application/pdf" })));
      }
    } catch (failure) {
      if (!attempt.signal.aborted) setError(failure instanceof Error ? failure.message : "Could not preview the selected pages.");
    } finally {
      if (!attempt.signal.aborted) setBusy(false);
      if (controller.current === attempt) controller.current = null;
    }
  }

  return <div className="review-print-preview">
    <button ref={trigger} type="button" className="flow-button" disabled={busy} aria-haspopup="dialog" onClick={() => void openPreview()}>
      {busy ? "Preparing preview…" : "Preview on paper"}
    </button>
    {error && <p role="alert" className="inline-error">{error}</p>}
    {url && <dialog
      ref={dialog}
      className="document-preview-dialog"
      aria-labelledby="selected-pages-title"
      onCancel={(event) => { event.preventDefault(); closePreview(); }}
    >
      <header className="document-preview-header">
        <h2 id="selected-pages-title">{typeof paper === "string" ? paper : [...new Set(paper)].join(" / ")} {orientation} print preview</h2>
        <div className="document-preview-controls">
          <div className="preview-page-nav">
            {pageCount > 1 && <button className="flow-button" type="button" disabled={page <= 1} onClick={() => setPage(page - 1)} aria-label="Previous page"><ChevronLeft size={19} aria-hidden="true" /></button>}
            <span className="preview-page-count" aria-live="polite">Page {page} of {pageCount}</span>
            {pageCount > 1 && <button className="flow-button" type="button" disabled={page >= pageCount} onClick={() => setPage(page + 1)} aria-label="Next page"><ChevronRight size={19} aria-hidden="true" /></button>}
          </div>
          <a className="flow-button" href={url} target="_blank" rel="noopener noreferrer"><ExternalLink size={16} aria-hidden="true" /> Open in new tab</a>
          <button ref={closeButton} type="button" className="flow-button" onClick={closePreview}><X size={18} aria-hidden="true" /> Close</button>
        </div>
      </header>
      <p className="print-preview-margin">Printer margins may vary by shop.</p>
      <PdfPreviewPage key={url} source={url} page={page} />
    </dialog>}
  </div>;
}
