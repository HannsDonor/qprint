"use client";

import dynamic from "next/dynamic";
import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, Check, ChevronDown, ChevronLeft, ChevronRight, Upload, X } from "lucide-react";
import { bytesPerMB, maxOrderFiles, maxOrderUploadMB, maxPdfFileMB, printPaperSizes, readPrintPageLayouts, type PrintOrientation, type PrintPageLayout } from "@/lib/print-pdf";
import { formatPages, oppositePrintColor, pageNumbers, printColorLabels, printColors, type PrintColor, type PrintColorMode } from "@/lib/print-colors";
import { paperSize } from "@/lib/print-batch";
import { countRunColors, planPaperRuns } from "@/lib/paper-runs";
import type { OrderResult } from "./order-confirmation";
import { acceptedUploadTypes, preparePrintUpload, uploadExtension } from "./prepare-upload";
import { usePdfColorDetection } from "./use-pdf-color-detection";

const PageColorPicker = dynamic(() => import("./page-color-picker"));
const PrintEstimates = dynamic(() => import("./print-estimates"));
const PrintPreview = dynamic(() => import("./print-preview"));
const OrderConfirmation = dynamic(() => import("./order-confirmation"), {
  loading: () => <p className="shop-list-message" role="status">Preparing your order QR.</p>,
});

type PageRange = { start: number; end: number };
type DocumentItem = { source: File; file: File; pageCount: number; pageRanges: PageRange[]; previewUrl: string; pageLayouts: PrintPageLayout[] };
type PageOverrides = Record<string, Record<number, PrintColor>>;
const printModes = ["automatic", ...printColors] as const;
type PrintMode = typeof printModes[number];
function selectedPages(ranges: PageRange[]) {
  return ranges.reduce((total, range) => total + range.end - range.start + 1, 0);
}

function describePages(document: DocumentItem) {
  const count = selectedPages(document.pageRanges);
  if (count === document.pageCount) return `All ${count} ${count === 1 ? "page" : "pages"}`;
  const ranges = document.pageRanges.map(({ start, end }) => start === end ? String(start) : `${start}–${end}`);
  return `${count === 1 ? "Page" : "Pages"} ${ranges.join(", ")}`;
}

function rangesAreValid(document: DocumentItem) {
  return document.pageRanges.length > 0
    && document.pageRanges.every((range) => Number.isInteger(range.start) && Number.isInteger(range.end) && range.start >= 1 && range.end >= range.start && range.end <= document.pageCount)
    && document.pageRanges.every((range, index) => index === 0 || range.start > document.pageRanges[index - 1].end);
}

export default function OrderFlow() {
  const [step, setStep] = useState(0);
  const [files, setFiles] = useState<DocumentItem[]>([]);
  const [previewDocument, setPreviewDocument] = useState<DocumentItem | null>(null);
  const [previewPage, setPreviewPage] = useState(1);
  const [error, setError] = useState("");
  const [paperChoice, setPaperChoice] = useState<string | null>(null);
  const [filePapers, setFilePapers] = useState<Record<string, string>>({});
  const [printMode, setPrintMode] = useState<PrintMode>("automatic");
  const [pageOverrides, setPageOverrides] = useState<PageOverrides>({});
  const [showPageColors, setShowPageColors] = useState(false);
  const [copies, setCopies] = useState(1);
  const [orientationChoice, setOrientationChoice] = useState<PrintOrientation | null>(null);
  const [orderResult, setOrderResult] = useState<OrderResult | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isReading, setIsReading] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const readingFiles = useRef(false);
  const dragDepth = useRef(0);
  const previewDialog = useRef<HTMLDialogElement>(null);
  const previewCloseButton = useRef<HTMLButtonElement>(null);
  const stepHeading = useRef<HTMLHeadingElement>(null);
  const moveFocus = useRef(false);
  const selectedPageCount = files.reduce((sum, document) => sum + selectedPages(document.pageRanges), 0);
  const automatic = printMode === "automatic";
  const defaultColor = printMode === "automatic" ? "black_white" : printMode;
  const otherColor = oppositePrintColor(defaultColor);
  const otherLabel = printColorLabels[otherColor].toLowerCase();
  const settingsStarted = step > 0;
  const selectedPagesByFile = useMemo(() => settingsStarted ? files.map((item) => pageNumbers(item.pageRanges)) : [], [files, settingsStarted]);
  const { colors: detectedColors, checking: checkingColors, incomplete: incompleteColors } = usePdfColorDetection(
    files, selectedPagesByFile, automatic && settingsStarted && !orderResult,
  );
  const pagePrintColors = useMemo(() => automatic ? Object.fromEntries(files.map(({ previewUrl }) => [
    previewUrl, { ...detectedColors[previewUrl], ...pageOverrides[previewUrl] },
  ])) : pageOverrides, [files, automatic, detectedColors, pageOverrides]);
  const colorStatus = checkingColors || incompleteColors ? <p className="pdf-color-status" role="status">
    {checkingColors ? "Checking page colors." : "Pages QPrint couldn’t check use black & white. You can change individual pages."}
  </p> : null;
  const layouts = useMemo(() => selectedPagesByFile.flatMap((pages, index) =>
    pages.flatMap((page) => files[index].pageLayouts?.[page - 1] ?? [])), [files, selectedPagesByFile]);
  const selectedPaperSizes = new Set(layouts.flatMap(({ paper }) => paper ? [paperSize(paper)] : []));
  const fallbackPaper = (selectedPaperSizes.size === 1 ? selectedPaperSizes.values().next().value : undefined) ?? "A4";
  const pagePapers = selectedPagesByFile.flatMap((pages, index) => pages.map((page) =>
    paperChoice || filePapers[files[index].previewUrl] || files[index].pageLayouts[page - 1]?.paper || fallbackPaper));
  const paperRuns = planPaperRuns(pagePapers);
  const paper = paperRuns[0]?.paper ?? paperChoice ?? fallbackPaper;
  const orientations = layouts.flatMap(({ orientation }) => orientation ?? []);
  const detectedOrientation = orientations.every((item) => item === orientations[0]) ? orientations[0] : undefined;
  const orientation = orientationChoice ?? detectedOrientation ?? "portrait";
  const paperNote = paperRuns.length > 1
    ? paperRuns.map((run) => `${run.paper} · ${run.pages.length} ${run.pages.length === 1 ? "page" : "pages"}`).join(" / ")
    : `Selected pages will print on ${paper}.`;
  const alternative: PrintOrientation = orientation === "portrait" ? "landscape" : "portrait";
  const mismatch = orientations.filter((choice) => choice === alternative).length;
  const orientationNote = mismatch > 0 && <div className="print-orientation-note" role="status">
    <span>{mismatch === 1 ? "1 selected page uses" : `${mismatch} selected pages use`} {alternative}. The preview shows how {mismatch === 1 ? "it fits" : "they fit"} on {orientation} paper.</span>
    {mismatch === orientations.length && <button className="flow-button" type="button" onClick={() => setOrientationChoice(alternative)}>Use {alternative}</button>}
  </div>;
  const colorPlan = selectedPagesByFile.map((pages, index) =>
    pages.filter((page) => (pagePrintColors[files[index].previewUrl]?.[page] ?? defaultColor) === "colored"));
  const colorCount = colorPlan.reduce((sum, pages) => sum + pages.length, 0);
  const counts = { black_white: selectedPageCount - colorCount, colored: colorCount };
  const orderColor: PrintColorMode = colorCount === 0 ? "black_white" : counts.black_white === 0 ? "colored" : "mixed";
  const orderedColors = selectedPagesByFile.flatMap((pages, index) => pages.map((page): PrintColor =>
    pagePrintColors[files[index].previewUrl]?.[page] ?? defaultColor));
  const paperEstimates = paperRuns.map((run) => ({ paper: run.paper, pages: countRunColors(run, orderedColors) }));
  const validCopies = Number.isInteger(copies) && copies >= 1 && copies <= 999;
  const canMarkPreviewPage = step === 1 && previewDocument?.pageRanges.some(({ start, end }) => previewPage >= start && previewPage <= end);
  const previewPageMarked = previewDocument && pagePrintColors[previewDocument.previewUrl]?.[previewPage] === otherColor;

  useEffect(() => {
    const dialog = previewDialog.current;
    if (!previewDocument || !dialog) return;
    dialog.showModal();
    previewCloseButton.current?.focus();
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      if (dialog.open) dialog.close();
      document.body.style.overflow = previousOverflow;
    };
  }, [previewDocument]);

  useEffect(() => {
    if (!moveFocus.current) return;
    moveFocus.current = false;
    stepHeading.current?.focus();
  }, [step, orderResult]);

  function goToStep(next: number) {
    setError("");
    if (next === step) return;
    dragDepth.current = 0;
    setIsDragging(false);
    moveFocus.current = true;
    setStep(next);
  }

  async function addFiles(incoming: FileList | null) {
    if (!incoming?.length || readingFiles.current) return;
    readingFiles.current = true;
    setError("");
    setIsReading(true);
    const accepted: DocumentItem[] = [];
    let totalBytes = files.reduce((sum, item) => sum + item.source.size, 0);
    let preparedBytes = files.reduce((sum, item) => sum + item.file.size, 0);
    for (const source of Array.from(incoming)) {
      if ([...files, ...accepted].some((item) => item.source.name === source.name && item.source.size === source.size)) continue;
      if (files.length + accepted.length >= maxOrderFiles) {
        setError(`You can upload up to ${maxOrderFiles} files per order.`);
        break;
      }
      const extension = uploadExtension(source.name);
      if (!extension) {
        setError(`${source.name} cannot be opened. Choose a PDF, Word (.docx), JPG, or PNG file.`);
        continue;
      }
      if (source.size < 1 || source.size > maxPdfFileMB * bytesPerMB) {
        setError(`${source.name} must be between 1 byte and ${maxPdfFileMB} MB.`);
        continue;
      }
      if (totalBytes + source.size > maxOrderUploadMB * bytesPerMB) {
        setError(`The total upload limit for an order is ${maxOrderUploadMB} MB.`);
        continue;
      }
      try {
        const file = await preparePrintUpload(source, extension);
        if (file.size < 1 || file.size > maxPdfFileMB * bytesPerMB || preparedBytes + file.size > maxOrderUploadMB * bytesPerMB) {
          throw new Error("The prepared pages are too large. Use a smaller file or split the order.");
        }
        const [{ PDFDocument }, bytes] = await Promise.all([import("pdf-lib"), file.arrayBuffer()]);
        const parsed = await PDFDocument.load(bytes, { updateMetadata: false, throwOnInvalidObject: true }).catch(() => {
          throw new Error("The print pages could not be opened. The file may be damaged or password-protected.");
        });
        const pageCount = parsed.getPageCount();
        if (!pageCount) throw new Error("This file has no pages to print.");
        const pageLayouts = await readPrintPageLayouts(parsed);
        if (extension !== ".pdf" && extension !== ".docx") {
          pageLayouts.forEach((layout) => { layout.paper = null; });
        }
        const previewUrl = URL.createObjectURL(file);
        accepted.push({ source, file, pageCount, pageRanges: [{ start: 1, end: pageCount }], previewUrl, pageLayouts });
        totalBytes += source.size;
        preparedBytes += file.size;
      } catch (failure) {
        setError(`${source.name} · ${failure instanceof Error ? failure.message : "This file could not be prepared."}`);
      }
    }
    setFiles((current) => [...current, ...accepted]);
    if (fileInput.current) fileInput.current.value = "";
    readingFiles.current = false;
    setIsReading(false);
  }

  function continueTo(next: number) {
    setError("");
    if (step === 0 && files.length === 0) return setError("Upload at least one file to continue.");
    if (step === 0 && files.some((document) => !rangesAreValid(document))) return setError("Check each page range. Ranges must be ordered, non-overlapping, and within the file's page count.");
    if (step === 1 && !validCopies) return setError("Copies must be a whole number between 1 and 999.");
    goToStep(next);
  }

  async function createOrder() {
    if (isSubmitting || checkingColors || selectedPageCount < 1 || !validCopies) return;
    setError("");
    setIsSubmitting(true);
    void import("./order-confirmation").catch(() => undefined);
    try {
      const form = new FormData();
      form.set("paperSize", paper);
      form.set("colorMode", orderColor);
      form.set("copies", String(copies));
      form.set("orientation", orientation);
      form.set("pageRanges", JSON.stringify(files.map((document) => document.pageRanges)));
      if (paperRuns.length > 1) form.set("pagePapers", JSON.stringify(pagePapers));
      if (orderColor === "mixed") form.set("colorPages", JSON.stringify(colorPlan));
      for (const document of files) form.append("documents", document.file, document.file.name);
      const response = await fetch("/api/orders", { method: "POST", body: form });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error ?? "Could not create the order.");
      const created = body as OrderResult;
      moveFocus.current = true;
      setOrderResult(created);
      setError("");
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError.message : "Could not create the order.");
    } finally {
      setIsSubmitting(false);
    }
  }

  function changePrintMode(mode: PrintMode) {
    setPrintMode(mode);
    setError("");
  }

  function markPageColor(file: DocumentItem, pages: number[], mode: PrintColor | null) {
    setError("");
    setPageOverrides((previous) => {
      const updatedFile = { ...previous[file.previewUrl] };
      for (const page of pages) {
        if (mode || automatic) updatedFile[page] = mode ?? "black_white";
        else delete updatedFile[page];
      }
      return { ...previous, [file.previewUrl]: updatedFile };
    });
  }

  function startOver() {
    goToStep(0);
    files.forEach((item) => URL.revokeObjectURL(item.previewUrl));
    setFiles([]);
    setPreviewDocument(null);
    setPaperChoice(null);
    setFilePapers({});
    setPrintMode("automatic");
    setPageOverrides({});
    setShowPageColors(false);
    setCopies(1);
    setOrientationChoice(null);
    setOrderResult(null);
    setError("");
  }

  function updatePageRange(documentIndex: number, rangeIndex: number, field: "start" | "end", value: number) {
    setFiles((current) => current.map((document, index) => {
      if (index !== documentIndex) return document;
      const pageRanges = document.pageRanges.map((range, currentRangeIndex) => currentRangeIndex === rangeIndex ? { ...range, [field]: value } : range);
      return { ...document, pageRanges };
    }));
  }

  function addPageRange(documentIndex: number) {
    setFiles((current) => current.map((document, index) => {
      const lastPage = document.pageRanges.at(-1)?.end ?? 0;
      if (index !== documentIndex || lastPage >= document.pageCount) return document;
      return { ...document, pageRanges: [...document.pageRanges, { start: lastPage + 1, end: document.pageCount }] };
    }));
  }

  function removePageRange(documentIndex: number, rangeIndex: number) {
    setFiles((current) => current.map((document, index) => index === documentIndex
      ? { ...document, pageRanges: document.pageRanges.filter((_, currentRangeIndex) => currentRangeIndex !== rangeIndex) }
      : document));
  }

  function previewFile(item: DocumentItem, page = 1) {
    setPreviewPage(page);
    setPreviewDocument(item);
  }

  function closePreview() {
    previewDialog.current?.close();
    setPreviewDocument(null);
  }

  function removeFile(target: DocumentItem) {
    URL.revokeObjectURL(target.previewUrl);
    const next = files.filter((item) => item !== target);
    setFiles(next);
    setPageOverrides((previous) => {
      const kept = { ...previous };
      delete kept[target.previewUrl];
      return kept;
    });
  }

  function clampPageRange(documentIndex: number, rangeIndex: number, field: "start" | "end") {
    setFiles((current) => current.map((document, index) => {
      if (index !== documentIndex) return document;
      const pageRanges = document.pageRanges.map((range, currentRangeIndex) => {
        if (currentRangeIndex !== rangeIndex) return range;
        const value = Math.min(document.pageCount, Math.max(1, Math.trunc(Number(range[field])) || 1));
        return field === "start" ? { start: Math.min(value, range.end), end: range.end } : { start: range.start, end: Math.max(value, range.start) };
      });
      return { ...document, pageRanges };
    }));
  }

  return (
      <div className="order-content">
        <section className="order-main-card order-step-card" key={orderResult ? "confirmation" : step} data-step={step}>
          {step === 0 && <>
            <div className="card-heading">
              <h2 ref={stepHeading} tabIndex={-1}>Upload files</h2>
            </div>
            <div className="upload-zone" aria-busy={isReading} data-dragging={isDragging || undefined}
              onDragOver={(event) => event.preventDefault()}
              onDragEnter={(event) => {
                if (!event.dataTransfer.types.includes("Files")) return;
                dragDepth.current += 1;
                setIsDragging(true);
              }}
              onDragLeave={() => {
                dragDepth.current = Math.max(0, dragDepth.current - 1);
                if (!dragDepth.current) setIsDragging(false);
              }}
              onDrop={(event) => {
                event.preventDefault();
                dragDepth.current = 0;
                setIsDragging(false);
                void addFiles(event.dataTransfer.files);
              }}>
              <input ref={fileInput} type="file" accept={acceptedUploadTypes} multiple hidden onChange={(event) => void addFiles(event.target.files)} />
              <span className="upload-icon"><Upload size={22} aria-hidden="true" /></span>
              <strong aria-live="polite">{isReading ? "Checking your files…" : isDragging ? "Drop to upload" : "Drop files here"}</strong>
              <button className="flow-button" type="button" disabled={isReading} onClick={() => fileInput.current?.click()}>Browse files</button>
              <small>PDF, Word (.docx), JPG, PNG · Up to {maxOrderFiles} files, {maxPdfFileMB} MB each, {maxOrderUploadMB} MB total</small>
            </div>
            {files.length > 0 && <div className="uploaded-files">
              {files.map((item, index) => <div className="uploaded-file" key={item.previewUrl}>
                <div className="uploaded-file-main">
                  <div className="uploaded-file-top">
                    <div className="uploaded-file-info"><strong title={item.source.name}>{item.source.name}</strong><small>{(item.source.size / bytesPerMB).toFixed(2)} MB · {item.pageCount} {item.pageCount === 1 ? "page" : "pages"} · {selectedPages(item.pageRanges)} selected</small></div>
                    <div className="uploaded-file-actions">
                      <button type="button" className="preview-file-button" aria-haspopup="dialog" aria-label={`Preview ${item.source.name}`} onClick={() => previewFile(item)}>Preview</button>
                      <button type="button" className="remove-file-button" aria-label={`Remove ${item.source.name}`} onClick={() => removeFile(item)}><X size={16} aria-hidden="true" /></button>
                    </div>
                  </div>
                  <div className="page-range-editor">
                    <span className="page-range-label">Print pages</span>
                    {item.pageRanges.map((range, rangeIndex) => <span className="page-range-row" key={`${index}-${rangeIndex}`}>
                      <input type="number" min="1" max={item.pageCount} inputMode="numeric" value={range.start} aria-label={`Start page for range ${rangeIndex + 1} of ${item.source.name}`} onFocus={(event) => event.currentTarget.select()} onChange={(event) => updatePageRange(index, rangeIndex, "start", Number(event.target.value))} onBlur={() => clampPageRange(index, rangeIndex, "start")} />
                      <span className="range-sep">–</span>
                      <input type="number" min="1" max={item.pageCount} inputMode="numeric" value={range.end} aria-label={`End page for range ${rangeIndex + 1} of ${item.source.name}`} onFocus={(event) => event.currentTarget.select()} onChange={(event) => updatePageRange(index, rangeIndex, "end", Number(event.target.value))} onBlur={() => clampPageRange(index, rangeIndex, "end")} />
                      {item.pageRanges.length > 1 && <button type="button" onClick={() => removePageRange(index, rangeIndex)} aria-label={`Remove page range ${rangeIndex + 1}`}>×</button>}
                    </span>)}
                    {item.pageCount > 1 && <button type="button" className="add-page-range" disabled={(item.pageRanges.at(-1)?.end ?? 0) >= item.pageCount} title="To add another range, shorten the previous one" onClick={() => addPageRange(index)}>+ Add range</button>}
                  </div>
                </div>
              </div>)}
            </div>}
          </>}

          {previewDocument && <dialog
              ref={previewDialog}
              className="document-preview-dialog"
              aria-labelledby="document-preview-title"
              onCancel={(event) => { event.preventDefault(); closePreview(); }}
            >
              <header className="document-preview-header">
                <h2 id="document-preview-title" title={previewDocument.source.name}>{previewDocument.source.name}</h2>
                <div className="document-preview-controls">
                  <div className="preview-page-nav">
                    {previewDocument.pageCount > 1 && <button type="button" disabled={previewPage <= 1} onClick={() => setPreviewPage((page) => Math.max(1, page - 1))} aria-label="Previous page"><ChevronLeft size={20} aria-hidden="true" /></button>}
                    <span className="preview-page-count" aria-live="polite">Page {previewPage} of {previewDocument.pageCount}</span>
                    {previewDocument.pageCount > 1 && <button type="button" disabled={previewPage >= previewDocument.pageCount} onClick={() => setPreviewPage((page) => Math.min(previewDocument.pageCount, page + 1))} aria-label="Next page"><ChevronRight size={20} aria-hidden="true" /></button>}
                  </div>
                  {step === 1 && <button type="button" className="flow-button preview-page-mark"
                    disabled={!canMarkPreviewPage} aria-pressed={Boolean(previewPageMarked)}
                    onClick={() => markPageColor(previewDocument, [previewPage], previewPageMarked ? null : otherColor)}>
                    {previewPageMarked && <Check size={17} aria-hidden="true" />}
                    {canMarkPreviewPage ? `Print this page in ${otherLabel}` : "Page excluded from order"}
                  </button>}
                  <button ref={previewCloseButton} type="button" className="flow-button" onClick={closePreview}><X size={18} aria-hidden="true" /> Close</button>
                </div>
              </header>
              <iframe
                key={previewPage}
                title={`Preview of ${previewDocument.source.name}`}
                src={`${previewDocument.previewUrl}#page=${previewPage}&view=FitH&toolbar=0&navpanes=0`}
              />
          </dialog>}

          {step === 1 && <>
            <div className="card-heading">
              <h2 ref={stepHeading} tabIndex={-1}>Print settings</h2>
            </div>
            <div className="settings-grid">
              <div className="settings-group">
                <label className="field-label" htmlFor="paper-size">Paper size</label>
                <select id="paper-size" value={paperChoice ?? ""} onChange={(event) => setPaperChoice(event.target.value || null)} aria-describedby="pdf-paper-note">
                  <option value="">Use document sizes</option>
                  {printPaperSizes.map((item) => <option key={item} value={item}>{item}</option>)}
                </select>
              </div>
              <div className="settings-group">
                <label className="field-label" htmlFor="orientation">Orientation</label>
                <select id="orientation" value={orientation} onChange={(event) => setOrientationChoice(event.target.value === "landscape" ? "landscape" : "portrait")}><option value="portrait">Portrait</option><option value="landscape">Landscape</option></select>
              </div>
              <div className="settings-group">
                <label className="field-label" htmlFor="copies">Copies</label>
                <input id="copies" type="number" min="1" max="999" step="1" value={copies || ""} onChange={(event) => setCopies(Number(event.target.value))} />
              </div>
            </div>
            <p id="pdf-paper-note" className="pdf-paper-note">{paperNote}</p>
            {paperChoice === null && <details className="paper-by-file">
              <summary>Paper by file</summary>
              <div className="settings-grid">{files.map((item) => <label className="settings-group" key={item.previewUrl}>
                <span className="field-label">{item.source.name}</span>
                <select aria-label={`Paper size for ${item.source.name}`} value={filePapers[item.previewUrl] ?? ""} onChange={(event) => {
                  const size = event.target.value;
                  setFilePapers((previous) => ({ ...previous, [item.previewUrl]: size }));
                }}>
                  <option value="">Use document sizes</option>
                  {printPaperSizes.map((size) => <option key={size}>{size}</option>)}
                </select>
              </label>)}</div>
            </details>}
            {orientationNote}
            <fieldset className="settings-group color-choices">
              <legend className="field-label">Print mode</legend>
              <div className="choice-row">
                {printModes.map((mode) => <button type="button" key={mode} className={`choice-chip ${printMode === mode ? "chosen" : ""}`}
                  aria-pressed={printMode === mode} onClick={() => changePrintMode(mode)}>
                  <strong>{mode === "automatic" ? "Automatic" : printColorLabels[mode]}</strong>
                </button>)}
              </div>
            </fieldset>
            {colorStatus}
            <section className="page-color-settings" aria-label="Color by page">
              <div className="page-color-tools">
                <button className="flow-button page-color-toggle" type="button" aria-expanded={showPageColors}
                  aria-controls="page-color-options" onClick={() => setShowPageColors(!showPageColors)}>
                  Change color by page <ChevronDown size={17} aria-hidden="true" />
                </button>
              </div>
              <div className="page-color-options" id="page-color-options" hidden={!showPageColors}>
                <p>{automatic ? "Select the pages you want printed in color." : <>Mark the pages you want in {otherLabel}.</>}</p>
                {Object.values(pageOverrides).some((pages) => Object.keys(pages).length > 0) && <button className="flow-button page-color-reset"
                  type="button" onClick={() => { setPageOverrides({}); setError(""); }}>Use {automatic ? "detected colors" : "default settings"}</button>}
                {showPageColors && files.map((item, index) => <PageColorPicker key={item.previewUrl}
                  name={item.source.name} pages={selectedPagesByFile[index]} defaultColor={defaultColor}
                  pageColors={pagePrintColors[item.previewUrl]} initiallyOpen={files.length === 1}
                  onChange={(pages, mode) => markPageColor(item, pages, mode)}
                  onPreview={() => previewFile(item, selectedPagesByFile[index][0])} />)}
              </div>
            </section>
          </>}

          {step === 2 && !orderResult && <>
            <div className="card-heading">
              <h2 ref={stepHeading} tabIndex={-1}>Review order</h2>
            </div>
            <div className="review-files">
              {files.map((item, index) => {
                const colored = colorPlan[index];
                const exceptions = defaultColor === "colored"
                  ? selectedPagesByFile[index].filter((page) => !colored.includes(page)) : colored;
                return <div className="review-file" key={item.previewUrl}>
                  <span title={item.source.name}>{item.source.name}</span>
                  <strong>{describePages(item)}{!checkingColors && orderColor === "mixed" && <small className="review-color-pages">
                    {exceptions.length ? `${printColorLabels[otherColor]} pages ${formatPages(exceptions)}` : `All ${printColorLabels[defaultColor].toLowerCase()}`}
                  </small>}</strong>
                </div>;
              })}
            </div>
            <div className="order-summary">
              <div><strong>{paperRuns.map((run) => run.paper).join(" / ")}{!checkingColors && <> · {printColorLabels[orderColor]}</>} · {orientation} · {copies} {copies === 1 ? "copy" : "copies"}</strong></div>
            </div>
            {colorStatus}
            {validCopies && !checkingColors && <PrintEstimates runs={paperEstimates} copies={copies} />}
            {orientationNote}
            <PrintPreview files={files} paper={pagePapers} orientation={orientation} />
          </>}

          {step === 2 && orderResult && <>
            <div className="card-heading">
              <h2 ref={stepHeading} tabIndex={-1}>Order QR</h2>
            </div>
            <OrderConfirmation order={orderResult} files={files.map(({ source }) => source)} />
            {validCopies && <PrintEstimates runs={paperEstimates} copies={copies} />}
          </>}

          {error && <p className="inline-error" role="alert">{error}</p>}
          <div className="wizard-actions">
            {step > 0 && !orderResult && <button type="button" className="flow-button back-button" disabled={isSubmitting} onClick={() => goToStep(step - 1)}><ArrowLeft size={16} aria-hidden="true" /> Back</button>}
            {step < 2 && <button type="button" className="continue-button" disabled={isReading} onClick={() => continueTo(step + 1)}>
              {["Continue to settings", "Review order"][step]} <ArrowRight size={17} aria-hidden="true" />
            </button>}
            {step === 2 && !orderResult && <button type="button" className="continue-button" disabled={isSubmitting || checkingColors || selectedPageCount < 1 || !validCopies} onClick={createOrder}>
              {isSubmitting ? "Preparing your QR" : "Get order QR"} <ArrowRight size={17} aria-hidden="true" />
            </button>}
            {orderResult && <button type="button" className="continue-button" onClick={startOver}>Start another order <ArrowRight size={17} aria-hidden="true" /></button>}
          </div>
        </section>

        <aside className="order-sidebar" aria-label="Order summary">
          <div className="sidebar-shop-card">
            <div className="sidebar-detail"><span>Pages selected</span><b>{selectedPageCount}</b></div>
            <div className="sidebar-detail"><span>Copies</span><b>{validCopies ? copies : "-"}</b></div>
            {step > 0 && validCopies && !checkingColors && printColors.filter((mode) => counts[mode] > 0).map((mode) => <div className="sidebar-detail" key={mode}>
              <span>{printColorLabels[mode]} pages</span><b>{counts[mode] * copies}</b>
            </div>)}
          </div>
        </aside>
      </div>
  );
}
