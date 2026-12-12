"use client";

import { X } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";
import type { PDFDocument } from "pdf-lib";
import { pageNumbers, parseColorPages, printColorLabels, printColors, type PrintColor, type PrintRange } from "@/lib/print-colors";
import { appendPrintPages, fitPrintPreview, type PrintOrientation } from "@/lib/print-pdf";
import PdfPreviewPage, { PreviewPageNavigation, type PdfPreviewNavigation } from "./pdf-preview-page";
import { usePrintDialog } from "./use-print-dialog";

type PreviewFile = { id: string; source: File; file: File; pageCount: number; pageRanges: PrintRange[] };

export default function DocumentPreview({ file: current, papers, orientation, colors, defaultColors, checkingColors, pageOverrides, onColor, onReset, onClose }: {
  file: PreviewFile;
  papers: string[];
  orientation: PrintOrientation;
  colors: Record<string, Record<number, PrintColor>>;
  defaultColors: Record<string, PrintColor>;
  checkingColors: boolean;
  pageOverrides: Record<string, Record<number, PrintColor>>;
  onColor: (fileId: string, pages: number[], color: PrintColor) => void;
  onReset: (fileId: string) => void;
  onClose: () => void;
}) {
  const [page, setPage] = useState(current.pageRanges[0]?.start ?? 1);
  const [viewOnPaper, setViewOnPaper] = useState(true);
  const [fittedPage, setFittedPage] = useState<{ page: number; size: string; orientation: PrintOrientation; file: File | null }>();
  const original = useRef<Promise<PDFDocument> | null>(null);
  const [showRange, setShowRange] = useState(false);
  const [range, setRange] = useState("");
  const [rangeError, setRangeError] = useState("");
  const dialog = useRef<HTMLDialogElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const navigation = useRef<PdfPreviewNavigation>(null);
  const paper = papers[pageNumbers(current.pageRanges).indexOf(page)];
  const selected = paper !== undefined;
  const showSheet = viewOnPaper && selected;
  const currentFit = fittedPage?.page === page && fittedPage.size === paper && fittedPage.orientation === orientation ? fittedPage : undefined;
  const currentColor = colors[current.id]?.[page] ?? defaultColors[current.id];
  const canSetSeveralPages = current.pageRanges.length > 1 || current.pageRanges.some(({ start, end }) => end > start);
  const hasOverrides = Object.keys(pageOverrides[current.id] ?? {}).length > 0;

  usePrintDialog(dialog, closeButton);

  useEffect(() => {
    if (!viewOnPaper || !paper) return;
    const controller = new AbortController();
    const { signal } = controller;
    async function prepareSheet() {
      try {
        const { PDFDocument } = await import("pdf-lib");
        if (signal.aborted) return;
        original.current ??= current.file.arrayBuffer().then((bytes) => PDFDocument.load(bytes, { updateMetadata: false }));
        const document = await original.current;
        if (signal.aborted) return;
        const source = await PDFDocument.create();
        await appendPrintPages(source, document, [{ start: page, end: page }]);
        const fit = await fitPrintPreview(source, paper, orientation, signal);
        const bytes = await fit.save();
        if (!signal.aborted) setFittedPage({ page, size: paper, orientation, file: new File([new Uint8Array(bytes)], "sheet.pdf", { type: "application/pdf" }) });
      } catch {
        if (!signal.aborted) setFittedPage({ page, size: paper, orientation, file: null });
      }
    }
    void prepareSheet();
    return () => controller.abort();
  }, [current.file, orientation, page, paper, viewOnPaper]);

  function applyRange(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const color = (event.nativeEvent as SubmitEvent).submitter?.getAttribute("value");
    if (color !== "black_white" && color !== "colored") return;
    try {
      const pages = parseColorPages(range, pageNumbers(current.pageRanges));
      if (!pages.length) return;
      onColor(current.id, pages, color);
      setRange("");
      setRangeError("");
      setShowRange(false);
    } catch (error) {
      setRangeError(error instanceof Error ? error.message : "Check the page numbers.");
    }
  }

  return <dialog ref={dialog} className="document-preview-dialog" aria-labelledby="document-preview-title"
    onCancel={(event) => { event.preventDefault(); onClose(); }}>
    <header className="document-preview-header document-color-header">
      <h2 id="document-preview-title" title={current.source.name}>{current.source.name}</h2>
      <button ref={closeButton} type="button" className="flow-button" onClick={onClose}><X size={18} aria-hidden="true" /> Close</button>
    </header>
    <div className="document-color-toolbar">
      <PreviewPageNavigation page={page} count={current.pageCount} onPage={(next) => {
        if (showSheet) setPage(next);
        else navigation.current?.goToPage(next);
      }} />
      <div className="file-preview-modes" role="group" aria-label="Preview view">
        <button className="flow-button" type="button" aria-pressed={showSheet} disabled={!selected} onClick={() => setViewOnPaper(true)}>On paper</button>
        <button className="flow-button" type="button" aria-pressed={!showSheet} onClick={() => setViewOnPaper(false)}>Original</button>
      </div>
      {selected ? <div className="preview-color-choices" role="group" aria-label={`Print color for page ${page}`}>
        {printColors.map((color) => <button className="flow-button" type="button" key={color} aria-pressed={currentColor === color}
          disabled={checkingColors} onClick={() => { if (color !== currentColor) onColor(current.id, [page], color); }}>
          {printColorLabels[color]}
        </button>)}
      </div> : <span className="preview-color-notice">Page excluded from printing</span>}
      {(canSetSeveralPages || hasOverrides) && <div className="preview-color-extras">
        {canSetSeveralPages && <button type="button" className="flow-button" aria-expanded={showRange} aria-controls="document-color-range"
          onClick={() => setShowRange(!showRange)}>Apply to pages</button>}
        {hasOverrides && <button type="button" className="flow-button" onClick={() => onReset(current.id)}>Reset colors</button>}
      </div>}
      <form className="preview-color-range" id="document-color-range" hidden={!showRange} onSubmit={applyRange}>
        <label>Pages <input type="text" value={range} placeholder="e.g. 2, 5–8" maxLength={1400} aria-invalid={Boolean(rangeError)}
          onChange={(event) => { setRange(event.target.value); setRangeError(""); }} /></label>
        {printColors.map((color) => <button className="flow-button" type="submit" value={color} disabled={!range.trim()} key={color}>
          Set {printColorLabels[color].toLowerCase()}
        </button>)}
        {rangeError && <p className="inline-error" role="alert">{rangeError}</p>}
      </form>
    </div>
    {showSheet ? <>
      <p className="print-preview-margin">{paper} · {orientation === "landscape" ? "Landscape" : "Portrait"} · Printer margins may vary.</p>
      {currentFit?.file ? <div className="file-sheet-preview" data-monochrome={currentColor === "black_white" || undefined}>
        <PdfPreviewPage source={currentFit.file} onPageChange={() => undefined} navigation={navigation} />
      </div> : <p className="file-sheet-message" role="status">{currentFit ? "Paper preview unavailable. Open Original to see the file." : "Preparing paper preview…"}</p>}
    </> : <PdfPreviewPage source={current.file} initialPage={page} onPageChange={setPage} navigation={navigation} />}
  </dialog>;
}
