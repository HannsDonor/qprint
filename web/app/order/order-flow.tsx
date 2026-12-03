"use client";

import dynamic from "next/dynamic";
import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, Check, ChevronDown, ChevronLeft, ChevronRight, Upload, X } from "lucide-react";
import { bytesPerMB, maxAutomaticPages, maxOrderFiles, maxOrderUploadMB, maxPdfFileMB, printPageOrientation, printPaperSizes, type PrintOrientation } from "@/lib/print-pdf";
import { formatPages, oppositePrintColor, pageNumbers, printColorLabels, printColors, type PrintColor, type PrintColorMode } from "@/lib/print-colors";
import { detectPdfColor } from "@/lib/pdf-color-detection";
import type { OrderResult } from "./order-confirmation";
import PageColorPicker from "./page-color-picker";
import PrintEstimates from "./print-estimates";
import PrintPreview from "./print-preview";

const OrderConfirmation = dynamic(() => import("./order-confirmation"), {
  loading: () => <p className="shop-list-message" role="status">Preparing your order QR.</p>,
});

type PageRange = { start: number; end: number };
type DocumentItem = { file: File; pageCount: number; pageRanges: PageRange[]; previewUrl: string; pageOrientations: (PrintOrientation | null)[] };
type PageOverrides = Record<string, Record<number, PrintColor>>;
const acceptedFileTypes = ".pdf,application/pdf";

function extensionOf(name: string) {
  return name.slice(name.lastIndexOf(".")).toLowerCase();
}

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
  const [paper, setPaper] = useState("A4");
  const [defaultColor, setDefaultColor] = useState<PrintColor>("black_white");
  const [pageOverrides, setPageOverrides] = useState<PageOverrides>({});
  const [showPageColors, setShowPageColors] = useState(false);
  const [scanNotice, setScanNotice] = useState("");
  const [scanBusy, setScanBusy] = useState(false);
  const scan = useRef<AbortController | null>(null);
  const [copies, setCopies] = useState(1);
  const [orientation, setOrientation] = useState<PrintOrientation>("portrait");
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
  const otherColor = oppositePrintColor(defaultColor);
  const otherLabel = printColorLabels[otherColor].toLowerCase();
  const selectedPagesByFile = useMemo(() => step < 1 ? [] : files.map((item) => pageNumbers(item.pageRanges)), [files, step]);
  const orientations = selectedPagesByFile.flatMap((pages, index) => pages.flatMap((page) => files[index].pageOrientations[page - 1] ?? []));
  const alternative: PrintOrientation = orientation === "portrait" ? "landscape" : "portrait";
  const mismatch = orientations.filter((choice) => choice === alternative).length;
  const orientationNote = mismatch > 0 && <div className="print-orientation-note" role="status">
    <span>{mismatch === 1 ? "1 selected page uses" : `${mismatch} selected pages use`} {alternative}. The preview shows how {mismatch === 1 ? "it fits" : "they fit"} on {orientation} paper.</span>
    {mismatch === orientations.length && <button className="flow-button" type="button" onClick={() => setOrientation(alternative)}>Use {alternative}</button>}
  </div>;
  const colorPlan = selectedPagesByFile.map((pages, index) =>
    pages.filter((page) => (pageOverrides[files[index].previewUrl]?.[page] ?? defaultColor) === "colored"));
  const colorCount = colorPlan.reduce((sum, pages) => sum + pages.length, 0);
  const counts = { black_white: selectedPageCount - colorCount, colored: colorCount };
  const orderColor: PrintColorMode = colorCount === 0 ? "black_white" : counts.black_white === 0 ? "colored" : "mixed";
  const validCopies = Number.isInteger(copies) && copies >= 1 && copies <= 999;
  const canMarkPreviewPage = step === 1 && previewDocument?.pageRanges.some(({ start, end }) => previewPage >= start && previewPage <= end);
  const previewPageMarked = previewDocument && pageOverrides[previewDocument.previewUrl]?.[previewPage] === otherColor;
  useEffect(() => () => scan.current?.abort(), []);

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
    if (next < 1) {
      stopColorScan();
      setScanNotice("");
    }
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
    let totalBytes = files.reduce((sum, item) => sum + item.file.size, 0);
    for (const file of Array.from(incoming)) {
      if ([...files, ...accepted].some((item) => item.file.name === file.name && item.file.size === file.size)) continue;
      if (files.length + accepted.length >= maxOrderFiles) {
        setError(`You can upload up to ${maxOrderFiles} PDFs per order.`);
        break;
      }
      const extension = extensionOf(file.name);
      if (extension !== ".pdf") {
        setError(`${file.name} cannot be printed. Export it as a PDF and upload it again.`);
        continue;
      }
      if (file.size < 1 || file.size > maxPdfFileMB * bytesPerMB) {
        setError(`${file.name} must be between 1 byte and ${maxPdfFileMB} MB.`);
        continue;
      }
      if (totalBytes + file.size > maxOrderUploadMB * bytesPerMB) {
        setError(`The total upload limit for an order is ${maxOrderUploadMB} MB.`);
        continue;
      }
      try {
        const [{ PDFDocument }, bytes] = await Promise.all([import("pdf-lib"), file.arrayBuffer()]);
        const parsed = await PDFDocument.load(bytes, { updateMetadata: false, throwOnInvalidObject: true });
        const pageCount = parsed.getPageCount();
        if (!pageCount) throw new Error("This PDF has no pages.");
        const previewUrl = URL.createObjectURL(file);
        accepted.push({ file, pageCount, pageRanges: [{ start: 1, end: pageCount }], previewUrl,
          pageOrientations: parsed.getPages().map(printPageOrientation) });
        totalBytes += file.size;
      } catch {
        setError(`${file.name} could not be opened. It may be damaged or password-protected.`);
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
    if (step === 0 && selectedPageCount > maxAutomaticPages) return setError(`Select up to ${maxAutomaticPages} pages per order.`);
    if (step === 1 && !validCopies) return setError("Copies must be a whole number between 1 and 999.");
    goToStep(next);
  }

  async function createOrder() {
    if (isSubmitting || selectedPageCount < 1 || !validCopies) return;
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

  function stopColorScan() {
    scan.current?.abort();
    scan.current = null;
    setScanBusy(false);
  }

  async function scanColorPages() {
    stopColorScan();
    const controller = new AbortController();
    scan.current = controller;
    setScanBusy(true);
    setScanNotice("Checking selected pages for color…");
    setError("");
    try {
      const suggestions: PageOverrides = {};
      for (const [index, item] of files.entries()) {
        const pages = selectedPagesByFile[index];
        const colored = new Set(await detectPdfColor(item.file, pages, controller.signal));
        const marked = defaultColor === "colored" ? pages.filter((page) => !colored.has(page)) : [...colored];
        suggestions[item.previewUrl] = Object.fromEntries(marked.map((page) => [page, otherColor]));
      }
      if (controller.signal.aborted) return;
      setPageOverrides((previous) => Object.fromEntries(files.map(({ previewUrl }) => [
        previewUrl, { ...suggestions[previewUrl], ...previous[previewUrl] },
      ])));
      setScanNotice("Check the suggested page choices before continuing. Very small or faint colors can be missed.");
    } catch {
      if (!controller.signal.aborted) setScanNotice("Color detection couldn't finish. You can mark pages yourself or try again.");
    } finally {
      if (scan.current === controller) {
        scan.current = null;
        setScanBusy(false);
      }
    }
  }

  function changeDefaultColor(mode: PrintColor) {
    stopColorScan();
    setScanNotice("");
    setDefaultColor(mode);
    setError("");
  }

  function markPageColor(file: DocumentItem, pages: number[], mode: PrintColor | null) {
    setError("");
    setPageOverrides((previous) => {
      const updatedFile = { ...previous[file.previewUrl] };
      for (const page of pages) {
        if (mode) updatedFile[page] = mode;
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
    setPaper("A4");
    setDefaultColor("black_white");
    setPageOverrides({});
    setShowPageColors(false);
    setCopies(1);
    setOrientation("portrait");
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
              <input ref={fileInput} type="file" accept={acceptedFileTypes} multiple hidden onChange={(event) => void addFiles(event.target.files)} />
              <span className="upload-icon"><Upload size={22} aria-hidden="true" /></span>
              <strong aria-live="polite">{isReading ? "Checking your files…" : isDragging ? "Drop to upload" : "Drop files here"}</strong>
              <button className="flow-button" type="button" disabled={isReading} onClick={() => fileInput.current?.click()}>Browse files</button>
              <small>Up to {maxOrderFiles} PDFs and {maxAutomaticPages} selected pages · {maxPdfFileMB} MB per PDF, {maxOrderUploadMB} MB total</small>
            </div>
            {files.length > 0 && <div className="uploaded-files">
              {files.map((item, index) => <div className="uploaded-file" key={`${item.file.name}-${item.file.size}`}>
                <div className="uploaded-file-main">
                  <div className="uploaded-file-top">
                    <div className="uploaded-file-info"><strong title={item.file.name}>{item.file.name}</strong><small>{(item.file.size / bytesPerMB).toFixed(2)} MB · {item.pageCount} {item.pageCount === 1 ? "page" : "pages"} · {selectedPages(item.pageRanges)} selected</small></div>
                    <div className="uploaded-file-actions">
                      <button type="button" className="preview-file-button" aria-haspopup="dialog" aria-label={`Preview ${item.file.name}`} onClick={() => previewFile(item)}>Preview</button>
                      <button type="button" className="remove-file-button" aria-label={`Remove ${item.file.name}`} onClick={() => removeFile(item)}><X size={16} aria-hidden="true" /></button>
                    </div>
                  </div>
                  <div className="page-range-editor">
                    <span className="page-range-label">Print pages</span>
                    {item.pageRanges.map((range, rangeIndex) => <span className="page-range-row" key={`${index}-${rangeIndex}`}>
                      <input type="number" min="1" max={item.pageCount} inputMode="numeric" value={range.start} aria-label={`Start page for range ${rangeIndex + 1} of ${item.file.name}`} onFocus={(event) => event.currentTarget.select()} onChange={(event) => updatePageRange(index, rangeIndex, "start", Number(event.target.value))} onBlur={() => clampPageRange(index, rangeIndex, "start")} />
                      <span className="range-sep">–</span>
                      <input type="number" min="1" max={item.pageCount} inputMode="numeric" value={range.end} aria-label={`End page for range ${rangeIndex + 1} of ${item.file.name}`} onFocus={(event) => event.currentTarget.select()} onChange={(event) => updatePageRange(index, rangeIndex, "end", Number(event.target.value))} onBlur={() => clampPageRange(index, rangeIndex, "end")} />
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
                <h2 id="document-preview-title" title={previewDocument.file.name}>{previewDocument.file.name}</h2>
                <div className="document-preview-controls">
                  <div className="preview-page-nav">
                    {previewDocument.pageCount > 1 && <button type="button" disabled={previewPage <= 1} onClick={() => setPreviewPage((page) => Math.max(1, page - 1))} aria-label="Previous page"><ChevronLeft size={20} aria-hidden="true" /></button>}
                    <span className="preview-page-count" aria-live="polite">Page {previewPage} of {previewDocument.pageCount}</span>
                    {previewDocument.pageCount > 1 && <button type="button" disabled={previewPage >= previewDocument.pageCount} onClick={() => setPreviewPage((page) => Math.min(previewDocument.pageCount, page + 1))} aria-label="Next page"><ChevronRight size={20} aria-hidden="true" /></button>}
                  </div>
                  {step === 1 && <button type="button" className="flow-button preview-page-mark"
                    disabled={scanBusy || !canMarkPreviewPage} aria-pressed={Boolean(previewPageMarked)}
                    onClick={() => markPageColor(previewDocument, [previewPage], previewPageMarked ? null : otherColor)}>
                    {previewPageMarked && <Check size={17} aria-hidden="true" />}
                    {canMarkPreviewPage ? `Print this page in ${otherLabel}` : "Page excluded from order"}
                  </button>}
                  <button ref={previewCloseButton} type="button" className="flow-button" onClick={closePreview}><X size={18} aria-hidden="true" /> Close</button>
                </div>
              </header>
              <iframe
                key={previewPage}
                title={`Preview of ${previewDocument.file.name}`}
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
                <select id="paper-size" value={paper} onChange={(event) => setPaper(event.target.value)}>{printPaperSizes.map((item) => <option key={item} value={item}>{item}</option>)}</select>
              </div>
              <div className="settings-group">
                <label className="field-label" htmlFor="orientation">Orientation</label>
                <select id="orientation" value={orientation} onChange={(event) => setOrientation(event.target.value === "landscape" ? "landscape" : "portrait")}><option value="portrait">Portrait</option><option value="landscape">Landscape</option></select>
              </div>
              <div className="settings-group">
                <label className="field-label" htmlFor="copies">Copies</label>
                <input id="copies" type="number" min="1" max="999" step="1" value={copies || ""} onChange={(event) => setCopies(Number(event.target.value))} />
              </div>
            </div>
            {orientationNote}
            <fieldset className="settings-group color-choices">
              <legend className="field-label">Default print mode</legend>
              <div className="choice-row">
                {printColors.map((mode) => <button type="button" key={mode} className={`choice-chip ${defaultColor === mode ? "chosen" : ""}`}
                  aria-pressed={defaultColor === mode} onClick={() => changeDefaultColor(mode)}>
                  <strong>{printColorLabels[mode]}</strong>
                </button>)}
              </div>
            </fieldset>
            <section className="page-color-settings" aria-label="Color by page">
              <div className="page-color-tools">
                <button className="flow-button page-color-toggle" type="button" aria-expanded={showPageColors}
                  aria-controls="page-color-options" onClick={() => setShowPageColors(!showPageColors)}>
                  Change color by page <ChevronDown size={17} aria-hidden="true" />
                </button>
              </div>
              <div className="page-color-options" id="page-color-options" hidden={!showPageColors}>
                <p>Mark the pages you want in {otherLabel}. The default applies to pages you haven’t marked.</p>
                <div className="page-color-tools">
                  {scanBusy
                    ? <button className="flow-button" type="button" onClick={() => { stopColorScan(); setScanNotice(""); }}>Cancel detection</button>
                    : <button className="flow-button" type="button" onClick={() => void scanColorPages()}>Detect color pages</button>}
                  {Object.values(pageOverrides).some((pages) => Object.keys(pages).length > 0) && <button className="flow-button"
                    type="button" disabled={scanBusy} onClick={() => { setPageOverrides({}); setScanNotice(""); setError(""); }}>Use default for all pages</button>}
                </div>
                <p role="status">{scanNotice}</p>
                {showPageColors && files.map((item, index) => <PageColorPicker key={item.previewUrl}
                  name={item.file.name} pages={selectedPagesByFile[index]} defaultColor={defaultColor}
                  overrides={pageOverrides[item.previewUrl]} initiallyOpen={files.length === 1} disabled={scanBusy}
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
                  <span title={item.file.name}>{item.file.name}</span>
                  <strong>{describePages(item)}{orderColor === "mixed" && <small className="review-color-pages">
                    {exceptions.length ? `${printColorLabels[otherColor]} pages ${formatPages(exceptions)}` : `All ${printColorLabels[defaultColor].toLowerCase()}`}
                  </small>}</strong>
                </div>;
              })}
            </div>
            <div className="order-summary">
              <div><strong>{paper} · {printColorLabels[orderColor]} · {orientation} · {copies} {copies === 1 ? "copy" : "copies"}</strong></div>
            </div>
            {validCopies && <PrintEstimates paper={paper} pages={counts} copies={copies} />}
            {orientationNote}
            <PrintPreview files={files} paper={paper} orientation={orientation} />
          </>}

          {step === 2 && orderResult && <>
            <div className="card-heading">
              <h2 ref={stepHeading} tabIndex={-1}>Order QR</h2>
            </div>
            <OrderConfirmation order={orderResult} files={files.map(({ file }) => file)} />
            {validCopies && <PrintEstimates paper={paper} pages={counts} copies={copies} />}
          </>}

          {error && <p className="inline-error" role="alert">{error}</p>}
          <div className="wizard-actions">
            {step > 0 && !orderResult && <button type="button" className="flow-button back-button" disabled={isSubmitting} onClick={() => goToStep(step - 1)}><ArrowLeft size={16} aria-hidden="true" /> Back</button>}
            {step < 2 && <button type="button" className="continue-button" disabled={isReading || (step === 1 && scanBusy)} onClick={() => continueTo(step + 1)}>
              {["Continue to settings", "Review order"][step]} <ArrowRight size={17} aria-hidden="true" />
            </button>}
            {step === 2 && !orderResult && <button type="button" className="continue-button" disabled={isSubmitting || selectedPageCount < 1 || !validCopies} onClick={createOrder}>
              {isSubmitting ? "Preparing your QR" : "Get order QR"} <ArrowRight size={17} aria-hidden="true" />
            </button>}
            {orderResult && <button type="button" className="continue-button" onClick={startOver}>Start another order <ArrowRight size={17} aria-hidden="true" /></button>}
          </div>
        </section>

        <aside className="order-sidebar" aria-label="Order summary">
          <div className="sidebar-shop-card">
            <div className="sidebar-detail"><span>Pages selected</span><b>{selectedPageCount}</b></div>
            <div className="sidebar-detail"><span>Copies</span><b>{validCopies ? copies : "-"}</b></div>
            {step > 0 && validCopies && printColors.filter((mode) => counts[mode] > 0).map((mode) => <div className="sidebar-detail" key={mode}>
              <span>{printColorLabels[mode]} pages</span><b>{counts[mode] * copies}</b>
            </div>)}
          </div>
        </aside>
      </div>
  );
}
