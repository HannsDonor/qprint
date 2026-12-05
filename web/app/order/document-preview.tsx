"use client";

import { X } from "lucide-react";
import { useRef, useState, type FormEvent } from "react";
import { pageNumbers, parseColorPages, printColorLabels, printColors, type PrintColor, type PrintRange } from "@/lib/print-colors";
import OrderSelect from "./order-select";
import PdfPreviewPage, { PreviewPageNavigation, type PdfPreviewNavigation } from "./pdf-preview-page";
import { usePrintDialog } from "./use-print-dialog";

type PreviewFile = { id: string; source: File; file: File; pageCount: number; pageRanges: PrintRange[] };

export default function DocumentPreview({ files, initialFile, initialPage, colors, defaultColors, checkingColors, pageOverrides, onColor, onReset, onClose }: {
  files: PreviewFile[];
  initialFile: string;
  initialPage: number;
  colors: Record<string, Record<number, PrintColor>>;
  defaultColors: Record<string, PrintColor>;
  checkingColors: boolean;
  pageOverrides: Record<string, Record<number, PrintColor>>;
  onColor: (fileId: string, pages: number[], color: PrintColor) => void;
  onReset: (fileId: string) => void;
  onClose: () => void;
}) {
  const [fileId, setFileId] = useState(initialFile);
  const [page, setPage] = useState(initialPage);
  const [showRange, setShowRange] = useState(false);
  const [range, setRange] = useState("");
  const [rangeError, setRangeError] = useState("");
  const dialog = useRef<HTMLDialogElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const navigation = useRef<PdfPreviewNavigation>(null);
  const current = files.find(({ id }) => id === fileId) ?? files[0];
  const selected = current.pageRanges.some(({ start, end }) => page >= start && page <= end);
  const currentColor = colors[current.id]?.[page] ?? defaultColors[current.id];
  const canSetSeveralPages = current.pageRanges.length > 1 || current.pageRanges.some(({ start, end }) => end > start);
  const hasOverrides = Object.keys(pageOverrides[current.id] ?? {}).length > 0;

  usePrintDialog(dialog, closeButton);

  function changeFile(id: string) {
    const file = files.find((item) => item.id === id);
    if (!file) return;
    setFileId(id);
    setPage(file.pageRanges[0]?.start ?? 1);
    setRange("");
    setRangeError("");
    setShowRange(false);
  }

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
      <h2 id="document-preview-title" className={files.length > 1 ? "sr-only" : undefined} title={current.source.name}>{current.source.name}</h2>
      {files.length > 1 && <div className="document-preview-file">
        <OrderSelect label="File" hideLabel portalContainer={dialog} value={current.id}
          options={files.map(({ id, source }) => ({ value: id, label: source.name }))} onChange={changeFile} />
      </div>}
      <button ref={closeButton} type="button" className="flow-button" onClick={onClose}><X size={18} aria-hidden="true" /> Close</button>
    </header>
    <div className="document-color-toolbar">
      <PreviewPageNavigation page={page} count={current.pageCount} onPage={(next) => navigation.current?.goToPage(next)} />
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
    <PdfPreviewPage key={current.id} source={current.file} initialPage={page} onPageChange={setPage} navigation={navigation} />
  </dialog>;
}
