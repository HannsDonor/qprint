"use client";

import dynamic from "next/dynamic";
import { useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, Check, ChevronDown, ChevronLeft, ChevronRight, LoaderCircle, Upload, X } from "lucide-react";
import { bytesPerMB, maxOrderFiles, maxOrderUploadMB, maxPdfFileMB, printPaperSizes, readPrintPageLayouts, type PrintOrientation, type PrintPageLayout } from "@/lib/print-pdf";
import { formatPages, oppositePrintColor, pageNumbers, printColorLabels, printColors, type PrintColor, type PrintColorMode } from "@/lib/print-colors";
import type { OrderResult } from "./order-confirmation";
import { acceptedFileTypes, takeOrderUpload } from "./order-upload";
import { usePdfColorDetection } from "./use-pdf-color-detection";

const PageColorPicker = dynamic(() => import("./page-color-picker"));
const PdfPreviewPage = dynamic(() => import("./pdf-preview-page"));
const PrintEstimates = dynamic(() => import("./print-estimates"));
const PrintPreview = dynamic(() => import("./print-preview"));
const OrderConfirmation = dynamic(() => import("./order-confirmation"), {
  loading: () => <p className="shop-list-message" role="status">Loading your order QR…</p>,
});

type PageRange = { start: number; end: number };
type DocumentItem = { id: string; file: File; pageCount: number; pageRanges: PageRange[]; rangeInput: string | null; pageLayouts: PrintPageLayout[] };
type PageOverrides = Record<string, Record<number, PrintColor>>;
const printModes = ["automatic", ...printColors] as const;
type PrintMode = typeof printModes[number];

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

function parsePageRanges(input: string, pageCount: number): PageRange[] {
  const ranges: PageRange[] = [];
  for (const part of input.split(",")) {
    const match = /^\s*(\d+)\s*(?:[-–]\s*(\d+)\s*)?$/.exec(part);
    if (!match) return [];
    const start = Number(match[1]);
    const end = Number(match[2] ?? match[1]);
    if (start < 1 || end < start || end > pageCount) return [];
    ranges.push({ start, end });
  }
  ranges.sort((first, second) => first.start - second.start);
  return ranges.some((range, index) => index > 0 && range.start <= ranges[index - 1].end) ? [] : ranges;
}

export default function OrderFlow({ shopId, draftId }: { shopId?: number; draftId?: string }) {
  const [reviewing, setReviewing] = useState(false);
  const [files, setFiles] = useState<DocumentItem[]>([]);
  const [previewDocument, setPreviewDocument] = useState<DocumentItem | null>(null);
  const [previewPage, setPreviewPage] = useState(1);
  const [error, setError] = useState("");
  const [paperChoice, setPaperChoice] = useState<string | null>(null);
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
  const pendingRead = useRef<File[] | undefined>(undefined);
  const submittingOrder = useRef(false);
  const fileReadLifetime = useRef<AbortController | null>(null);
  const dragDepth = useRef(0);
  const previewDialog = useRef<HTMLDialogElement>(null);
  const previewCloseButton = useRef<HTMLButtonElement>(null);
  const stepHeading = useRef<HTMLHeadingElement>(null);
  const moveFocus = useRef(false);
  const selectedPageCount = files.reduce((sum, document) => sum + selectedPages(document.pageRanges), 0);
  const validPageSelection = files.length > 0 && files.every((item) => item.pageRanges.length > 0);
  const automatic = printMode === "automatic";
  const defaultColor = printMode === "automatic" ? "black_white" : printMode;
  const otherColor = oppositePrintColor(defaultColor);
  const otherLabel = printColorLabels[otherColor].toLowerCase();
  const selectedPagesByFile = useMemo(() => files.map((item) => pageNumbers(item.pageRanges)), [files]);
  const { colors: detectedColors, checking: checkingColors, incomplete: incompleteColors } = usePdfColorDetection(
    files, selectedPagesByFile, automatic && validPageSelection && !previewDocument && !orderResult,
  );
  const pagePrintColors = useMemo(() => automatic ? Object.fromEntries(files.map(({ id }) => [
    id, { ...detectedColors[id], ...pageOverrides[id] },
  ])) : pageOverrides, [files, automatic, detectedColors, pageOverrides]);
  const colorStatus = checkingColors || incompleteColors ? <p className="pdf-color-status" role="status">
    {checkingColors ? "Checking page colors." : "Pages QPrint couldn’t check use black & white. You can change individual pages."}
  </p> : null;
  const layouts = useMemo(() => selectedPagesByFile.flatMap((pages, index) =>
    pages.flatMap((page) => files[index].pageLayouts?.[page - 1] ?? [])), [files, selectedPagesByFile]);
  const selectedPaperSizes = new Set(layouts.map(({ paper }) => paper));
  const detectedPaper = selectedPaperSizes.size === 1 ? layouts[0].paper : null;
  const paper = paperChoice ?? detectedPaper ?? "A4";
  const orientations = layouts.flatMap(({ orientation }) => orientation ?? []);
  const detectedOrientation = orientations.every((item) => item === orientations[0]) ? orientations[0] : undefined;
  const orientation = orientationChoice ?? detectedOrientation ?? "portrait";
  const paperNote = detectedPaper ? `PDF pages use ${detectedPaper}.`
    : selectedPaperSizes.size > 1 ? "The selected pages use different sizes. Choose one paper size for this order."
    : "Choose the paper size for the selected pages.";
  const alternative: PrintOrientation = orientation === "portrait" ? "landscape" : "portrait";
  const mismatch = orientations.filter((choice) => choice === alternative).length;
  const orientationNote = mismatch > 0 && <div className="print-orientation-note" role="status">
    <span>{mismatch === 1 ? "1 selected page uses" : `${mismatch} selected pages use`} {alternative}. The preview shows how {mismatch === 1 ? "it fits" : "they fit"} on {orientation} paper.</span>
    {mismatch === orientations.length && <button className="flow-button" type="button" onClick={() => setOrientationChoice(alternative)}>Use {alternative}</button>}
  </div>;
  const colorPlan = selectedPagesByFile.map((pages, index) =>
    pages.filter((page) => (pagePrintColors[files[index].id]?.[page] ?? defaultColor) === "colored"));
  const colorCount = colorPlan.reduce((sum, pages) => sum + pages.length, 0);
  const counts = { black_white: selectedPageCount - colorCount, colored: colorCount };
  const orderColor: PrintColorMode = colorCount === 0 ? "black_white" : counts.black_white === 0 ? "colored" : "mixed";
  const validCopies = Number.isInteger(copies) && copies >= 1 && copies <= 999;
  const canMarkPreviewPage = previewDocument?.pageRanges.some(({ start, end }) => previewPage >= start && previewPage <= end);
  const previewPageMarked = previewDocument && pagePrintColors[previewDocument.id]?.[previewPage] === otherColor;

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
  }, [reviewing, orderResult]);

  function goToReview(next: boolean) {
    setError("");
    if (next === reviewing) return;
    dragDepth.current = 0;
    setIsDragging(false);
    moveFocus.current = true;
    setReviewing(next);
  }

  async function addFiles(incoming: ArrayLike<File> | null) {
    const signal = fileReadLifetime.current?.signal;
    if (!incoming?.length || readingFiles.current || !signal || signal.aborted) return;
    const pending = Array.from(incoming);
    pendingRead.current = pending;
    readingFiles.current = true;
    setError("");
    setIsReading(true);
    const accepted: DocumentItem[] = [];
    let totalBytes = files.reduce((sum, item) => sum + item.file.size, 0);
    for (const file of pending) {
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
        if (signal.aborted) return;
        const parsed = await PDFDocument.load(bytes, { updateMetadata: false, throwOnInvalidObject: true });
        const pageCount = parsed.getPageCount();
        if (!pageCount) throw new Error("This PDF has no pages.");
        const pageLayouts = await readPrintPageLayouts(parsed);
        if (signal.aborted) return;
        const id = JSON.stringify([file.name, file.size]);
        accepted.push({ id, file, pageCount, pageRanges: [{ start: 1, end: pageCount }], rangeInput: null, pageLayouts });
        totalBytes += file.size;
      } catch {
        if (signal.aborted) return;
        setError(`${file.name} could not be opened. It may be damaged or password-protected.`);
      }
    }
    setFiles((current) => [...current, ...accepted]);
    if (accepted.length) previewFile(accepted[0]);
    if (fileInput.current) fileInput.current.value = "";
    pendingRead.current = undefined;
    readingFiles.current = false;
    setIsReading(false);
  }

  function reviewOrder() {
    if (!files.length) return setError("Upload at least one file to continue.");
    if (!validPageSelection) return setError("Enter page numbers or ranges within the file’s page count. Each page can only be listed once.");
    if (!validCopies) return setError("Copies must be a whole number between 1 and 999.");
    goToReview(true);
  }

  async function createOrder() {
    if (submittingOrder.current || checkingColors || !validPageSelection || !validCopies) return;
    submittingOrder.current = true;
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
      const body = await response.json().catch(() => null);
      if (!body) throw new Error("QPrint couldn’t confirm your order. Check that the site is available before trying again.");
      if (!response.ok) throw new Error(body.error ?? "Could not create the order.");
      const created = body as OrderResult;
      moveFocus.current = true;
      setOrderResult(created);
      setError("");
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError.message : "Could not create the order.");
    } finally {
      submittingOrder.current = false;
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
      const updatedFile = { ...previous[file.id] };
      for (const page of pages) {
        if (mode || automatic) updatedFile[page] = mode ?? "black_white";
        else delete updatedFile[page];
      }
      return { ...previous, [file.id]: updatedFile };
    });
  }

  function startOver() {
    goToReview(false);
    setFiles([]);
    setPreviewDocument(null);
    setPaperChoice(null);
    setPrintMode("automatic");
    setPageOverrides({});
    setShowPageColors(false);
    setCopies(1);
    setOrientationChoice(null);
    setOrderResult(null);
    setError("");
  }

  function updatePages(target: DocumentItem, rangeInput: string | null) {
    setError("");
    const pageRanges = rangeInput === null ? [{ start: 1, end: target.pageCount }] : parsePageRanges(rangeInput, target.pageCount);
    setFiles((current) => current.map((item) => item === target ? { ...item, rangeInput, pageRanges } : item));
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
    const next = files.filter((item) => item !== target);
    setFiles(next);
    setPageOverrides((previous) => {
      const kept = { ...previous };
      delete kept[target.id];
      return kept;
    });
  }

  const loadStagedFiles = useEffectEvent(() => {
    const staged = takeOrderUpload(draftId) ?? pendingRead.current;
    if (staged) void addFiles(staged);
  });

  useEffect(() => {
    const lifetime = new AbortController();
    fileReadLifetime.current = lifetime;
    const timer = window.setTimeout(() => loadStagedFiles(), 0);
    return () => {
      window.clearTimeout(timer);
      lifetime.abort();
      readingFiles.current = false;
    };
  }, []);

  const step = orderResult ? 2 : reviewing ? 1 : 0;
  return (
    <>
      <ol className="order-flow-steps" aria-label="Order progress">
        {["Set up print", "Review order", "Get QR"].map((label, index) => <li key={label} aria-current={index === step ? "step" : undefined}>
          <span aria-hidden="true">{index < step ? <Check size={15} /> : index + 1}</span>{label}
        </li>)}
      </ol>
      <div className="order-content">
        <section className="order-main-card order-step-card" key={step} data-step={step}>
          {!reviewing && <>
            <div className="card-heading">
              <h2 ref={stepHeading} tabIndex={-1}>{files.length ? "Your documents" : "Upload PDFs"}</h2>
            </div>
            <div className="upload-zone" aria-busy={isReading} data-has-files={files.length > 0 || undefined} data-dragging={isDragging || undefined}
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
              <strong aria-live="polite">{isReading ? "Checking your files…" : isDragging ? "Drop to upload" : files.length ? "Add more PDFs" : "Drop files here"}</strong>
              <button className="flow-button" type="button" disabled={isReading} onClick={() => fileInput.current?.click()}>Browse files</button>
              <small>Up to {maxOrderFiles} PDFs · {maxPdfFileMB} MB per PDF, {maxOrderUploadMB} MB total</small>
            </div>
            {files.length > 0 && <div className="uploaded-files">
              {files.map((item) => <div className="uploaded-file" key={item.id}>
                <div className="uploaded-file-main">
                  <div className="uploaded-file-top">
                    <div className="uploaded-file-info"><strong title={item.file.name}>{item.file.name}</strong><small>PDF · {item.pageCount} {item.pageCount === 1 ? "page" : "pages"} · {(item.file.size / bytesPerMB).toFixed(2)} MB</small></div>
                    <div className="uploaded-file-actions">
                      <button type="button" className="preview-file-button" aria-haspopup="dialog" aria-label={`Preview ${item.file.name}`} onClick={() => previewFile(item)}>Preview</button>
                      <button type="button" className="remove-file-button" disabled={isReading} aria-label={`Remove ${item.file.name}`} onClick={() => removeFile(item)}><X size={16} aria-hidden="true" /></button>
                    </div>
                  </div>
                </div>
              </div>)}
            </div>}
            {files.length > 0 && <div className="order-document-options">
              <fieldset className="order-radio-group">
                <legend>Layout</legend>
                {(["portrait", "landscape"] as const).map((layout) => <label className="order-radio" key={layout}>
                  <input type="radio" name="layout" value={layout} checked={orientation === layout} onChange={() => setOrientationChoice(layout)} />
                  {layout === "portrait" ? "Portrait" : "Landscape"}
                </label>)}
              </fieldset>
              {files.map((item, index) => <fieldset className="order-radio-group" key={item.id}>
                <legend>{files.length === 1 ? "Pages" : `Pages · ${item.file.name}`}</legend>
                <label className="order-radio">
                  <input type="radio" name={`pages-${index}`} checked={item.rangeInput === null} onChange={() => updatePages(item, null)} />
                  All
                </label>
                <label className="order-radio">
                  <input type="radio" name={`pages-${index}`} checked={item.rangeInput !== null} onChange={() => updatePages(item, "")} />
                  Custom range
                </label>
                {item.rangeInput !== null && <input className="order-custom-pages" type="text" aria-label={`Page range for ${item.file.name}`}
                  value={item.rangeInput} placeholder="e.g. 1-5, 8, 11-13" maxLength={1400}
                  aria-invalid={Boolean(item.rangeInput.trim()) && !item.pageRanges.length}
                  onChange={(event) => updatePages(item, event.target.value)} />}
              </fieldset>)}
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
                  {showPageColors && <button type="button" className="flow-button preview-page-mark"
                    disabled={!canMarkPreviewPage} aria-pressed={Boolean(previewPageMarked)}
                    onClick={() => markPageColor(previewDocument, [previewPage], previewPageMarked ? null : otherColor)}>
                    {previewPageMarked && <Check size={17} aria-hidden="true" />}
                    {canMarkPreviewPage ? `Print this page in ${otherLabel}` : "Page excluded from order"}
                  </button>}
                  <button ref={previewCloseButton} type="button" className="flow-button" onClick={closePreview}><X size={18} aria-hidden="true" /> Close</button>
                </div>
              </header>
              <PdfPreviewPage key={previewDocument.id} source={previewDocument.file} page={previewPage} />
          </dialog>}

          {!reviewing && files.length > 0 && <section className="order-settings" aria-labelledby="order-settings-title">
            <h3 id="order-settings-title">Print settings</h3>
            <div className="settings-grid">
              <div className="settings-group">
                <label className="field-label" htmlFor="paper-size">Paper size</label>
                <select id="paper-size" value={paper} onChange={(event) => setPaperChoice(event.target.value)} aria-describedby="pdf-paper-note">{printPaperSizes.map((item) => <option key={item} value={item}>{item}</option>)}</select>
              </div>
              <div className="settings-group">
                <label className="field-label" htmlFor="copies">Copies</label>
                <input id="copies" type="number" min="1" max="999" step="1" value={copies || ""} onChange={(event) => setCopies(Number(event.target.value))} />
              </div>
            </div>
            <p id="pdf-paper-note" className="pdf-paper-note">{paperNote}</p>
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
                <button className="flow-button page-color-toggle" type="button" aria-expanded={showPageColors && validPageSelection} disabled={!validPageSelection}
                  aria-controls="page-color-options" onClick={() => setShowPageColors(!showPageColors)}>
                  Change color by page <ChevronDown size={17} aria-hidden="true" />
                </button>
              </div>
              <div className="page-color-options" id="page-color-options" hidden={!showPageColors || !validPageSelection}>
                <p>{automatic ? "Select the pages you want printed in color." : <>Mark the pages you want in {otherLabel}.</>}</p>
                {Object.values(pageOverrides).some((pages) => Object.keys(pages).length > 0) && <button className="flow-button page-color-reset"
                  type="button" onClick={() => { setPageOverrides({}); setError(""); }}>Use {automatic ? "detected colors" : "default settings"}</button>}
                {showPageColors && validPageSelection && files.map((item, index) => <PageColorPicker key={item.id}
                  name={item.file.name} pages={selectedPagesByFile[index]} defaultColor={defaultColor}
                  pageColors={pagePrintColors[item.id]} initiallyOpen={files.length === 1}
                  onChange={(pages, mode) => markPageColor(item, pages, mode)}
                  onPreview={() => previewFile(item, selectedPagesByFile[index][0])} />)}
              </div>
            </section>
          </section>}

          {reviewing && !orderResult && <>
            <div className="card-heading">
              <h2 ref={stepHeading} tabIndex={-1}>Review order</h2>
            </div>
            <div className="review-files">
              {files.map((item, index) => {
                const colored = colorPlan[index];
                const exceptions = defaultColor === "colored"
                  ? selectedPagesByFile[index].filter((page) => !colored.includes(page)) : colored;
                return <div className="review-file" key={item.id}>
                  <span title={item.file.name}>{item.file.name}</span>
                  <strong>{describePages(item)}{!checkingColors && orderColor === "mixed" && <small className="review-color-pages">
                    {exceptions.length ? `${printColorLabels[otherColor]} pages ${formatPages(exceptions)}` : `All ${printColorLabels[defaultColor].toLowerCase()}`}
                  </small>}</strong>
                </div>;
              })}
            </div>
            <div className="order-summary">
              <div><strong>{paper}{!checkingColors && <> · {printColorLabels[orderColor]}</>} · {orientation} · {copies} {copies === 1 ? "copy" : "copies"}</strong></div>
            </div>
            {colorStatus}
            {validCopies && !checkingColors && <PrintEstimates paper={paper} pages={counts} copies={copies} preferredShopId={shopId} />}
            {orientationNote}
            <PrintPreview files={files} paper={paper} orientation={orientation} />
          </>}

          {orderResult && <>
            <div className="card-heading">
              <h2 ref={stepHeading} tabIndex={-1}>Order QR</h2>
            </div>
            <OrderConfirmation order={orderResult} files={files.map(({ file }) => file)} />
            {validCopies && <PrintEstimates paper={paper} pages={counts} copies={copies} preferredShopId={shopId} />}
          </>}

          {error && <p className="inline-error" role="alert">{error}</p>}
          <div className="wizard-actions">
            {reviewing && !orderResult && <button type="button" className="flow-button back-button" disabled={isSubmitting} onClick={() => goToReview(false)}><ArrowLeft size={16} aria-hidden="true" /> Back to settings</button>}
            {!reviewing && <button type="button" className="continue-button" disabled={isReading || !files.length} onClick={reviewOrder}>
              Review order <ArrowRight size={17} aria-hidden="true" />
            </button>}
            {reviewing && !orderResult && <button type="button" className="continue-button" disabled={isSubmitting || checkingColors || !validPageSelection || !validCopies} onClick={createOrder}>
              {isSubmitting ? <><LoaderCircle className="motion-safe:animate-spin" size={18} aria-hidden="true" /> Creating your QR…</> : <>Get order QR <ArrowRight size={17} aria-hidden="true" /></>}
            </button>}
            <span className="sr-only" role="status">{isSubmitting ? "Creating your order and QR code." : ""}</span>
            {orderResult && <button type="button" className="continue-button" onClick={startOver}>Start another order <ArrowRight size={17} aria-hidden="true" /></button>}
          </div>
        </section>

        <aside className="order-sidebar" aria-label="Order summary">
          <div className="sidebar-shop-card">
            <div className="sidebar-detail"><span>Pages selected</span><b>{selectedPageCount}</b></div>
            <div className="sidebar-detail"><span>Copies</span><b>{validCopies ? copies : "-"}</b></div>
            {validPageSelection && validCopies && !checkingColors && printColors.filter((mode) => counts[mode] > 0).map((mode) => <div className="sidebar-detail" key={mode}>
              <span>{printColorLabels[mode]} pages</span><b>{counts[mode] * copies}</b>
            </div>)}
          </div>
        </aside>
      </div>
    </>
  );
}
