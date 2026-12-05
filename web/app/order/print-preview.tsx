"use client";

import { useEffect, useRef, useState } from "react";
import { ExternalLink, X } from "lucide-react";
import { appendPrintPages, fitPrintPreview, type PrintOrientation, type PrintRange } from "@/lib/print-pdf";
import PdfPreviewPage, { PreviewPageNavigation, type PdfPreviewNavigation } from "./pdf-preview-page";

export default function PrintPreview({ files, paper, orientation }: {
  files: { file: File; pageRanges: PrintRange[] }[]; paper: string | readonly string[]; orientation: PrintOrientation | readonly PrintOrientation[];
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
  const navigation = useRef<PdfPreviewNavigation>(null);
  useEffect(() => () => controller.current?.abort(), []);

  useEffect(() => {
    const preview = dialog.current;
    if (!url || !preview) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    trigger.current?.focus({ preventScroll: true });
    preview.showModal();
    closeButton.current?.focus({ preventScroll: true });
    return () => {
      if (preview.open) preview.close();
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
        <h2 id="selected-pages-title">Print preview</h2>
        <div className="document-preview-controls">
          <PreviewPageNavigation page={page} count={pageCount} onPage={(next) => navigation.current?.goToPage(next)} />
          <a className="flow-button" href={url} target="_blank" rel="noopener noreferrer"><ExternalLink size={16} aria-hidden="true" /> Open in new tab</a>
          <button ref={closeButton} type="button" className="flow-button" onClick={closePreview}><X size={18} aria-hidden="true" /> Close</button>
        </div>
      </header>
      <p className="print-preview-margin">Printer margins may vary by shop.</p>
      <PdfPreviewPage key={url} source={url} onPageChange={setPage} navigation={navigation} />
    </dialog>}
  </div>;
}
