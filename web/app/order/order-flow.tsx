"use client";

import dynamic from "next/dynamic";
import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, Check, Eye, LoaderCircle, Plus, Upload, X, Zap } from "lucide-react";
import { bytesPerMB, maxOrderFiles, maxOrderUploadMB, maxPdfFileMB, printPaperSizes, readPrintPageLayouts, type PrintOrientation, type PrintPageLayout } from "@/lib/print-pdf";
import { formatPageRanges, formatPages, pageNumbers, printColorLabels, printColors, type PrintColor, type PrintColorMode } from "@/lib/print-colors";
import { paperSize } from "@/lib/print-batch";
import { countPrintSheets, planPaperRuns } from "@/lib/paper-runs";
import { estimateShopPrintTotal, printerSupportsEstimate } from "@/lib/print-estimate";
import type { BackupFileChoices, BackupFileSettings, DriveBackupInput, RestoredDriveOrder } from "@/lib/google-drive";
import type { PrintShop } from "@/lib/print-shops";
import { paymentDeadline, trackingLifetimeMs } from "@/lib/order-retention";
import { createOrderReference, orderTrackingPath } from "@/lib/order-tracking";
import { removeOrderLink, saveOrderLink } from "@/lib/saved-order-link";
import type { OrderResult } from "./order-confirmation";
import GoogleOrderBackup from "./google-order-backup";
import OrderSelect from "./order-select";
import PagesDialog, { type PageSelection } from "./pages-dialog";
import { acceptedUploadTypes, preparePrintUpload, uploadExtension } from "./prepare-upload";
import { usePdfColorDetection } from "./use-pdf-color-detection";

const DocumentPreview = dynamic(() => import("./document-preview"), { ssr: false });
const PrintEstimates = dynamic(() => import("./print-estimates"));
const PrintPreview = dynamic(() => import("./print-preview"));
const OrderConfirmation = dynamic(() => import("./order-confirmation"), {
  loading: () => <p className="shop-list-message" role="status">Loading your QR code…</p>,
});
const driveClientId = process.env.NEXT_PUBLIC_GOOGLE_DRIVE_CLIENT_ID?.trim();

type DocumentItem = { id: string; source: File; file: File; pageCount: number; pageLayouts: PrintPageLayout[] } & PageSelection;
type UploadEntry = { id: string; source: File } & (
  { status: "pending"; extension: string; savedSettings?: BackupFileSettings } | { status: "ready"; item: DocumentItem } | { status: "failed"; error: string }
);
type PageOverrides = Record<string, Record<number, PrintColor>>;
type OrderSubmission = { form: FormData; trackingPath: string; saved: boolean };
const printModes = ["automatic", ...printColors] as const;
const commonPaperSizes = ["A4", "Short", "Long", "Letter", "Legal"];
const paperOptions = [
  { value: "", label: "Automatic" },
  ...[...commonPaperSizes, ...printPaperSizes.filter((size) => !commonPaperSizes.includes(size))].map((size) => ({ value: size, label: size })),
];
const layoutOptions = [{ value: "portrait", label: "Portrait" }, { value: "landscape", label: "Landscape" }] as const;
const automaticLayoutOptions = [{ value: "", label: "Automatic" }, ...layoutOptions] as const;
const inheritOption = { value: "inherit", label: "Use batch setting" } as const;
type PrintMode = typeof printModes[number];
type FilePrintChoices = BackupFileChoices;
const modeOptions = printModes.map((value) => ({ value, label: value === "automatic" ? "Automatic" : printColorLabels[value] }));

function selectedPages(ranges: PageSelection["pageRanges"]) {
  return ranges.reduce((total, range) => total + range.end - range.start + 1, 0);
}

function describePages(document: DocumentItem) {
  const count = selectedPages(document.pageRanges);
  if (!count) return "Choose pages";
  if (count === document.pageCount) return count === 1 ? "Page 1" : `All ${count} pages`;
  return `${count === 1 ? "Page" : "Pages"} ${formatPageRanges(document.pageRanges)}`;
}

function printDetails(plan: { papers: string[]; copies: number; orientation: PrintOrientation; colors: PrintColor[]; autoPaper: boolean; usesFallback: boolean }, checking: boolean) {
  const papers = [...new Set(plan.papers)].join(" / ");
  const paper = plan.usesFallback ? `${papers} (includes fallback size)` : plan.autoPaper ? `${papers} (automatic)` : papers;
  const colors = new Set(plan.colors);
  const color = colors.size === 1 ? printColorLabels[plan.colors[0]] : printColorLabels.mixed;
  const layout = plan.orientation === "landscape" ? "Landscape" : "Portrait";
  return [paper, layout, `${plan.copies || "–"} ${plan.copies === 1 ? "copy" : "copies"}`, checking ? "Checking color…" : color].join(" · ");
}

export default function OrderFlow({ shopId }: { shopId?: number }) {
  const [reviewing, setReviewing] = useState(false);
  const [uploads, setUploads] = useState<UploadEntry[]>([]);
  const uploadsRef = useRef<UploadEntry[]>([]);
  const [preview, setPreview] = useState<{ fileId: string; page: number } | null>(null);
  const [choosingPages, setChoosingPages] = useState(false);
  const [error, setError] = useState("");
  const [uploadLimit, setUploadLimit] = useState("");
  const [paperChoice, setPaperChoice] = useState<string | null>(null);
  const [fileChoices, setFileChoices] = useState<Record<string, FilePrintChoices>>({});
  const [editingFile, setEditingFile] = useState<string | null>(null);
  const [printMode, setPrintMode] = useState<PrintMode>("automatic");
  const [pageOverrides, setPageOverrides] = useState<PageOverrides>({});
  const [copies, setCopies] = useState(1);
  const [orientationChoice, setOrientationChoice] = useState<PrintOrientation | null>(null);
  const [priority, setPriority] = useState(false);
  const [shops, setShops] = useState<PrintShop[] | null>();
  const [orderResult, setOrderResult] = useState<OrderResult | null>(null);
  const [rememberOrder, setRememberOrder] = useState(true);
  const [submission, setSubmission] = useState<OrderSubmission | null>(null);
  const [backupOrder, setBackupOrder] = useState<DriveBackupInput | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const nextFileId = useRef(0);
  const readingFiles = useRef(false);
  const submittingOrder = useRef(false);
  const fileReadLifetime = useRef<AbortController | null>(null);
  const dragDepth = useRef(0);
  const stepHeading = useRef<HTMLHeadingElement>(null);
  const moveFocus = useRef(false);
  const files = useMemo(() => uploads.flatMap((entry) => entry.status === "ready" ? [entry.item] : []), [uploads]);
  const pendingCount = uploads.filter(({ status }) => status === "pending").length;
  const isReading = pendingCount > 0;
  const fullPageCount = files.reduce((sum, { pageCount }) => sum + pageCount, 0);
  const selectedPageCount = files.reduce((sum, document) => sum + selectedPages(document.pageRanges), 0);
  const validPageSelection = files.length > 0 && files.every((item) => item.pageRanges.length > 0);
  const modes = files.map(({ id }) => fileChoices[id]?.mode ?? printMode);
  const defaults: Record<string, PrintColor> = Object.fromEntries(files.map(({ id }, index) => [id, modes[index] === "automatic" ? "black_white" : modes[index]]));
  const selectedPagesByFile = useMemo(() => files.map((item) => pageNumbers(item.pageRanges)), [files]);
  const { colors: detectedColors, checking: checkingColors, incomplete: incompleteColors } = usePdfColorDetection(
    files, selectedPagesByFile, modes.includes("automatic") && validPageSelection && !isReading && !orderResult,
  );
  const pagePrintColors = Object.fromEntries(files.map(({ id }, index) => [
    id, { ...(modes[index] === "automatic" ? detectedColors[id] : undefined), ...pageOverrides[id] },
  ]));
  const colorStatus = checkingColors || incompleteColors ? <p className="pdf-color-status" role="status">
    {checkingColors ? "Checking page colors." : "Pages QPrint couldn’t check use black & white. You can change individual pages."}
  </p> : null;
  const filePlans = files.map((file, index) => {
    const choices = fileChoices[file.id];
    const pages = selectedPagesByFile[index];
    const layouts = pages.map((page) => file.pageLayouts[page - 1]);
    const sizes = new Set(layouts.flatMap(({ paper }) => paper ? [paperSize(paper)] : []));
    const fallback = (sizes.size === 1 ? sizes.values().next().value : undefined) ?? "A4";
    const forcedPaper = choices?.paper ?? paperChoice;
    const orientations = new Set(layouts.flatMap(({ orientation }) => orientation ?? []));
    const orientation = (choices?.layout ?? orientationChoice) || (orientations.size === 1 ? orientations.values().next().value : undefined) || "portrait";
    const colors = pages.map((page) => pagePrintColors[file.id]?.[page] ?? defaults[file.id]);
    return { papers: layouts.map(({ paper }) => forcedPaper || paper || fallback), orientation, copies: choices?.copies ?? copies, colors,
      autoPaper: !forcedPaper, usesFallback: !forcedPaper && layouts.some(({ paper }) => !paper) };
  });
  const pagePapers = filePlans.flatMap(({ papers }) => papers);
  const layoutByPage = filePlans.flatMap(({ papers, orientation }) => papers.map(() => orientation));
  const pageRunSettings = filePlans.flatMap(({ papers, copies, orientation }) => papers.map(() => ({ copies, orientation })));
  const paperRuns = planPaperRuns(pagePapers, pageRunSettings);
  const paper = paperRuns[0]?.paper ?? "A4";
  const colorPlan = filePlans.map(({ colors }, index) => selectedPagesByFile[index].filter((_, slot) => colors[slot] === "colored"));
  const colorCount = colorPlan.reduce((sum, pages) => sum + pages.length, 0);
  const orderColor: PrintColorMode = colorCount === 0 ? "black_white" : colorCount === selectedPageCount ? "colored" : "mixed";
  const paperEstimates = countPrintSheets(paperRuns, filePlans.flatMap(({ colors }) => colors));
  const counts = paperEstimates.reduce((total, { pages }) => ({ black_white: total.black_white + pages.black_white, colored: total.colored + pages.colored }), { black_white: 0, colored: 0 });
  const validCopies = [copies, ...filePlans.map((file) => file.copies)].every((value) => Number.isInteger(value) && value >= 1 && value <= 999);
  const priorityAvailable = Boolean(shops?.some((shop) => shop.availability.open && printerSupportsEstimate(shop, paperEstimates)
    && estimateShopPrintTotal(shop, paperEstimates, true) !== null));
  useEffect(() => {
    if (!reviewing) return;
    const controller = new AbortController();
    async function loadShops() {
      try {
        const response = await fetch("/api/shops?view=print-order", { signal: controller.signal, cache: "no-store" });
        if (!response.ok) throw new Error("Prices are unavailable.");
        const result = await response.json();
        if (!Array.isArray(result.shops)) throw new Error("Prices are unavailable.");
        if (!controller.signal.aborted) setShops(result.shops);
      } catch {
        if (!controller.signal.aborted) setShops(null);
      }
    }
    void loadShops();
    return () => controller.abort();
  }, [reviewing]);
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

  function updateUploads(change: (entries: UploadEntry[]) => UploadEntry[]) {
    const next = change(uploadsRef.current);
    uploadsRef.current = next;
    setUploads(next);
  }

  function addFiles(incoming: ArrayLike<File> | null, saved?: BackupFileSettings[]) {
    const signal = fileReadLifetime.current?.signal;
    if (!incoming?.length || !signal || signal.aborted) return;
    setError("");
    setUploadLimit("");
    let queued = uploadsRef.current.filter(({ status }) => status !== "failed").length;
    const additions: UploadEntry[] = [];
    const restoreChoices: Record<string, FilePrintChoices> = {};
    const restoreColors: PageOverrides = {};
    for (const [index, source] of Array.from(incoming).entries()) {
      if (queued >= maxOrderFiles || additions.length >= maxOrderFiles) {
        const skipped = incoming.length - additions.length;
        const limit = queued >= maxOrderFiles ? `A print job can include up to ${maxOrderFiles} files.` : `Add up to ${maxOrderFiles} files at a time.`;
        setUploadLimit(`${limit} ${skipped} ${skipped === 1 ? "file wasn’t" : "files weren’t"} added.`);
        break;
      }
      const id = String(++nextFileId.current);
      const extension = uploadExtension(source.name);
      if (!extension) {
        additions.push({ id, source, status: "failed", error: "Choose a PDF, Word (.docx), JPG, or PNG file." });
      } else if (source.size < 1 || source.size > maxPdfFileMB * bytesPerMB) {
        additions.push({ id, source, status: "failed", error: `File must be between 1 byte and ${maxPdfFileMB} MB.` });
      } else {
        const settings = saved?.[index];
        if (settings) {
          restoreChoices[id] = { ...settings.choices, paper: settings.choices.paper === "" || printPaperSizes.includes(settings.choices.paper ?? "")
            ? settings.choices.paper : undefined };
          restoreColors[id] = settings.colors;
        }
        additions.push({ id, source, status: "pending", extension, savedSettings: settings });
        queued += 1;
      }
    }
    if (saved) {
      setFileChoices((previous) => ({ ...previous, ...restoreChoices }));
      setPageOverrides((previous) => ({ ...previous, ...restoreColors }));
    }
    updateUploads((current) => [...current, ...additions]);
    void prepareQueuedFiles(signal);
  }

  function restoreOrder(draft: RestoredDriveOrder) {
    if (uploadsRef.current.length || submittingOrder.current) throw new Error("Start an empty order before restoring saved files.");
    const { paper, orientation, copies, mode } = draft.settings;
    setPaperChoice(paper && printPaperSizes.includes(paper) ? paper : null);
    setOrientationChoice(orientation);
    setCopies(copies);
    setPrintMode(mode);
    addFiles(draft.files.map(({ source }) => source), draft.files.map(({ settings }) => settings));
    stepHeading.current?.focus();
  }

  async function prepareQueuedFiles(signal: AbortSignal) {
    if (readingFiles.current) return;
    readingFiles.current = true;
    try {
      // Word conversion runs one file at a time. New files can join while it works.
      while (!signal.aborted) {
        const queued = uploadsRef.current.find(({ status }) => status === "pending");
        if (queued?.status !== "pending") break;
        const { id, source, extension, savedSettings } = queued;
        let result: UploadEntry;
        try {
          const ready = uploadsRef.current.flatMap((entry) => entry.status === "ready" ? [entry.item] : []);
          if (ready.reduce((sum, item) => sum + item.source.size, source.size) > maxOrderUploadMB * bytesPerMB) {
            throw new Error(`This file would exceed the ${maxOrderUploadMB} MB total upload limit.`);
          }
          const file = await preparePrintUpload(source, extension, signal);
          if (signal.aborted) return;
          if (file.size < 1 || file.size > maxPdfFileMB * bytesPerMB || ready.reduce((sum, item) => sum + item.file.size, file.size) > maxOrderUploadMB * bytesPerMB) {
            throw new Error("The prepared pages are too large. Use a smaller file or split the batch.");
          }
          const [{ PDFDocument }, bytes] = await Promise.all([import("pdf-lib"), file.arrayBuffer()]);
          if (signal.aborted) return;
          const parsed = await PDFDocument.load(bytes, { updateMetadata: false, throwOnInvalidObject: true }).catch(() => {
            throw new Error("The print pages could not be opened. The file may be damaged or password-protected.");
          });
          const pageCount = parsed.getPageCount();
          if (!pageCount) throw new Error("This file has no pages to print.");
          const pageLayouts = await readPrintPageLayouts(parsed);
          if (signal.aborted) return;
          if (extension !== ".pdf" && extension !== ".docx") pageLayouts.forEach((layout) => { layout.paper = null; });
          const savedRanges = savedSettings?.pageRanges;
          const pageRangeText = savedRanges && (savedRanges.length !== 1 || savedRanges[0].start !== 1 || savedRanges[0].end !== pageCount)
            ? formatPageRanges(savedRanges) : null;
          const pageRanges = savedRanges ? (savedRanges.every(({ end }) => end <= pageCount) ? savedRanges : []) : [{ start: 1, end: pageCount }];
          result = { id, source, status: "ready", item: { id, source, file, pageCount, pageRanges, pageRangeText, pageLayouts } };
        } catch (failure) {
          if (signal.aborted) return;
          result = { id, source, status: "failed", error: failure instanceof Error ? failure.message : "This file could not be prepared." };
        }
        updateUploads((current) => current.map((entry) => entry.id === id ? result : entry));
      }
    } finally {
      readingFiles.current = false;
    }
  }

  function reviewOrder() {
    if (!files.length) return setError("Upload at least one file to continue.");
    if (!validPageSelection) return setError("Choose valid pages for each file.");
    if (!validCopies) return setError("Copies must be a whole number between 1 and 999.");
    goToReview(true);
  }

  async function createOrder() {
    if (submittingOrder.current || (!submission && (checkingColors || !validPageSelection || !validCopies || (priority && !priorityAvailable)))) return;
    submittingOrder.current = true;
    setError("");
    setIsSubmitting(true);
    void import("./order-confirmation").catch(() => undefined);
    try {
      let attempt = submission;
      if (!attempt) {
        const reference = createOrderReference();
        const trackingPath = orderTrackingPath(reference.jobCode, reference.qrToken);
        const form = new FormData();
        form.set("orderReference", JSON.stringify(reference));
        form.set("paperSize", paper);
        form.set("colorMode", orderColor);
        form.set("copies", String(copies));
        form.set("orientation", filePlans[0].orientation);
        form.set("printType", priority ? "priority" : "standard");
        form.set("pageRanges", JSON.stringify(files.map((document) => document.pageRanges)));
        form.set("fileSettings", JSON.stringify(filePlans.map(({ copies, orientation }) => ({ copies, orientation }))));
        if (paperRuns.length > 1) form.set("pagePapers", JSON.stringify(pagePapers));
        if (orderColor === "mixed") form.set("colorPages", JSON.stringify(colorPlan));
        for (const document of files) form.append("documents", document.file, document.file.name);

        let saved = false;
        if (rememberOrder) {
          try {
            saveOrderLink(trackingPath, new Date(paymentDeadline(new Date()).getTime() + trackingLifetimeMs).toISOString(), { pending: true });
            saved = true;
          } catch { /* Checkout still works when the browser blocks storage. */ }
        }
        attempt = { form, trackingPath, saved };
        setSubmission(attempt);
      }
      const response = await fetch("/api/orders", { method: "POST", body: attempt.form });
      const body = await response.json().catch(() => null);
      if ([400, 403, 409, 413].includes(response.status)) {
        if (attempt.saved) {
          try { removeOrderLink(attempt.trackingPath); } catch { /* The browser may have cleared storage. */ }
        }
        setSubmission(null);
        return setError(body?.error ?? (response.status === 413 ? "This upload is too large. Split the files into separate orders." : "Could not create the order."));
      }
      if (!response.ok || !body?.jobCode || !body.qrToken) throw new Error();
      const created = body as OrderResult;
      if (attempt.saved) {
        try { saveOrderLink(attempt.trackingPath, created.trackingExpiresAt, { onlyIfSaved: true }); }
        catch { /* The saved order can also refresh when opened from Home. */ }
      }
      setSubmission(null);
      if (body.status !== "awaiting_payment" || !created.expiresAt) {
        window.location.assign(orderTrackingPath(created.jobCode, created.qrToken));
        return;
      }
      if (driveClientId) setBackupOrder({
        jobCode: created.jobCode, qrToken: created.qrToken, expiresAt: created.expiresAt,
        settings: { paper: paperChoice, orientation: orientationChoice, copies, mode: printMode },
        files: files.map(({ id, source, pageCount, pageRanges }) => ({ source, settings: {
          pageCount, pageRanges, choices: fileChoices[id] ?? {}, colors: pageOverrides[id] ?? {},
        } })),
      });
      moveFocus.current = true;
      setOrderResult(created);
      setError("");
    } catch {
      setError("QPrint couldn’t confirm your order. Retry to check the same submission.");
    } finally {
      submittingOrder.current = false;
      setIsSubmitting(false);
    }
  }

  function changePrintMode(mode: PrintMode) {
    setPrintMode(mode);
    setError("");
  }

  function markPageColor(fileId: string, pages: number[], mode: PrintColor) {
    setError("");
    setPageOverrides((previous) => {
      const updatedFile = { ...previous[fileId] };
      for (const page of pages) updatedFile[page] = mode;
      return { ...previous, [fileId]: updatedFile };
    });
  }

  function resetPageColors(fileId: string) {
    setPageOverrides((previous) => {
      const kept = { ...previous };
      delete kept[fileId];
      return kept;
    });
  }

  function startOver() {
    goToReview(false);
    updateUploads(() => []);
    setPreview(null);
    setChoosingPages(false);
    setPaperChoice(null);
    setFileChoices({});
    setEditingFile(null);
    setPrintMode("automatic");
    setPageOverrides({});
    setCopies(1);
    setOrientationChoice(null);
    setPriority(false);
    setOrderResult(null);
    setBackupOrder(null);
    setError("");
    setUploadLimit("");
  }

  function applyPages(selections: Record<string, PageSelection>) {
    setError("");
    updateUploads((current) => current.map((entry) => entry.status === "ready" && selections[entry.id]
      ? { ...entry, item: { ...entry.item, ...selections[entry.id] } } : entry));
    setChoosingPages(false);
  }

  function previewFile(item: DocumentItem, page: number, trigger: HTMLButtonElement) {
    trigger.focus({ preventScroll: true });
    setPreview({ fileId: item.id, page });
  }

  function removeFile(id: string) {
    updateUploads((current) => current.filter((entry) => entry.id !== id));
    setFileChoices((previous) => {
      const kept = { ...previous };
      delete kept[id];
      return kept;
    });
    if (editingFile === id) setEditingFile(null);
    setPageOverrides((previous) => {
      const kept = { ...previous };
      delete kept[id];
      return kept;
    });
  }

  function editFile(id: string, changes: FilePrintChoices) {
    setError("");
    setFileChoices((previous) => ({ ...previous, [id]: { ...previous[id], ...changes } }));
  }

  useEffect(() => {
    const lifetime = new AbortController();
    fileReadLifetime.current = lifetime;
    return () => lifetime.abort();
  }, []);

  const step = orderResult ? 2 : reviewing ? 1 : 0;
  const fileSummary = reviewing && <div className="review-files">
    {files.map((item, index) => {
      const colored = colorPlan[index];
      return <div className="review-file" key={item.id}>
        <span title={item.source.name}>{item.source.name}</span>
        <strong>{describePages(item)}</strong>
        <small className="review-print-details">{printDetails(filePlans[index], checkingColors)}</small>
        {!checkingColors && colored.length > 0 && colored.length < selectedPagesByFile[index].length && <small className="review-print-details">
          Color pages {formatPages(colored)}
        </small>}
      </div>;
    })}
  </div>;
  return (
    <>
      {driveClientId && <GoogleOrderBackup clientId={driveClientId} order={backupOrder} canRestore={step === 0 && uploads.length === 0} onRestore={restoreOrder} />}
      <ol className="order-flow-steps" aria-label="Print progress" role="list">
        {["Documents", "Review", "QR code"].map((label, index) => <li key={label} aria-current={index === step ? "step" : undefined} data-complete={index < step || undefined}>
          <span className="order-step-marker" aria-hidden="true">{index < step ? <Check size={15} /> : index + 1}</span>
          <span>{label}{index < step && <span className="sr-only"> completed</span>}</span>
        </li>)}
      </ol>
      <div className="order-content">
        <section className="order-main-card order-step-card" key={step} data-step={step}>
          {!reviewing && <div className="order-documents" data-dragging={isDragging || undefined}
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
            <div className="card-heading">
              <h2 ref={stepHeading} tabIndex={-1}>{uploads.length ? "Documents" : "Upload files"}</h2>
              {uploads.length > 0 && <button className="flow-button" type="button" onClick={() => fileInput.current?.click()}>
                <Plus size={16} aria-hidden="true" /> Add files
              </button>}
            </div>
            <input ref={fileInput} type="file" accept={acceptedUploadTypes} multiple hidden onChange={(event) => {
              addFiles(event.currentTarget.files);
              event.currentTarget.value = "";
            }} />
            {uploads.length === 0 && <div className="upload-zone" data-dragging={isDragging || undefined}>
              <span className="upload-icon"><Upload size={22} aria-hidden="true" /></span>
              <strong className="upload-drop-hint" aria-live="polite">{isDragging ? "Drop to add files" : "Drop files here"}</strong>
              <button className="flow-button" type="button" onClick={() => fileInput.current?.click()}>Browse files</button>
              <small>PDF, Word (.docx), JPG, PNG · Up to {maxOrderFiles} files, {maxPdfFileMB} MB each, {maxOrderUploadMB} MB total</small>
            </div>}
            {isReading && <p className="order-preparing-files" role="status">Preparing {pendingCount} {pendingCount === 1 ? "file" : "files"}…</p>}
            {uploadLimit && <p className="inline-error order-upload-errors" role="alert">{uploadLimit}</p>}
            {uploads.length > 0 && <ul className="uploaded-files" aria-label="Uploaded files" role="list">
              {uploads.map((entry) => {
                const item = entry.status === "ready" ? entry.item : undefined;
                return <li className="uploaded-file" key={entry.id} data-upload-state={entry.status}>
                  <div className="uploaded-file-main">
                    <div className="uploaded-file-info"><strong>{entry.source.name}</strong>
                      {item && <small>{item.pageCount} {item.pageCount === 1 ? "page" : "pages"}</small>}
                      {entry.status === "pending" && <small>Preparing…</small>}
                      {entry.status === "failed" && <small className="file-preparation-error" role="alert">{entry.error}</small>}
                    </div>
                    <div className="uploaded-file-actions">
                      {item && <button type="button" className="preview-file-button" aria-haspopup="dialog" aria-label={`Preview ${item.source.name}`}
                        onClick={(event) => previewFile(item, 1, event.currentTarget)}>
                        <Eye size={17} aria-hidden="true" /> <span>Preview</span>
                      </button>}
                      {entry.status === "pending" ? <LoaderCircle className="motion-safe:animate-spin" size={18} aria-hidden="true" /> :
                        <button type="button" className="remove-file-button" aria-label={`Remove ${entry.source.name}`} onClick={() => removeFile(entry.id)}><X size={16} aria-hidden="true" /></button>}
                    </div>
                  </div>
                </li>;
              })}
            </ul>}
          </div>}

          {!reviewing && files.length > 0 && <section className="order-pages" aria-labelledby="order-pages-title">
            <div>
              <h3 id="order-pages-title">Pages to print</h3>
              <p>{validPageSelection && fullPageCount === 1 ? "Page 1" : selectedPageCount === fullPageCount ? `All ${fullPageCount} pages` : `${selectedPageCount} of ${fullPageCount} pages selected`}</p>
            </div>
            {(fullPageCount > 1 || !validPageSelection) && <button className="flow-button" type="button" aria-haspopup="dialog" disabled={isReading} onClick={(event) => {
              event.currentTarget.focus({ preventScroll: true });
              setChoosingPages(true);
            }}>Choose pages</button>}
          </section>}

          {choosingPages && <PagesDialog files={files} onApply={applyPages} onClose={() => setChoosingPages(false)} />}

          {preview && <DocumentPreview files={files} initialFile={preview.fileId} initialPage={preview.page}
            colors={pagePrintColors} defaultColors={defaults} checkingColors={checkingColors}
            pageOverrides={pageOverrides} onColor={markPageColor} onReset={resetPageColors} onClose={() => setPreview(null)} />}

          {!reviewing && files.length > 0 && <section className="order-settings" aria-labelledby="order-settings-title">
            <h3 id="order-settings-title">Print settings</h3>
            {files.length > 1 && <h4 className="batch-defaults-title">Batch defaults</h4>}
            <div className="settings-grid">
              <OrderSelect label="Paper size" options={paperOptions}
                value={paperChoice ?? ""} onChange={(size) => setPaperChoice(size || null)} />
              <OrderSelect label="Layout" options={automaticLayoutOptions} value={orientationChoice ?? ""} onChange={(value) => setOrientationChoice(value || null)} />
              <div className="settings-group">
                <label className="field-label" htmlFor="copies">Copies</label>
                <input id="copies" type="number" min="1" max="999" step="1" value={copies || ""} onChange={(event) => setCopies(Number(event.target.value))} />
              </div>
            </div>
            <fieldset className="settings-group color-choices">
              <legend className="field-label">Print mode</legend>
              <div className="choice-row">
                {printModes.map((mode) => <button type="button" key={mode} className={`choice-chip ${printMode === mode ? "chosen" : ""}`}
                  aria-pressed={printMode === mode} onClick={() => changePrintMode(mode)}>
                  <strong>{mode === "automatic" ? "Automatic" : printColorLabels[mode]}</strong>
                </button>)}
              </div>
            </fieldset>
            {(files.length > 1 || Object.values(fileChoices).some((choice) => Object.values(choice).some((value) => value !== undefined))) &&
              <ul className="file-print-settings" aria-label="Settings by file" role="list">
                {files.map((item, index) => {
                  const plan = filePlans[index];
                  const choices = fileChoices[item.id];
                  const open = editingFile === item.id;
                  return <li className="file-print-setting" key={item.id}>
                    <div className="file-print-setting-heading">
                      <div><strong>{item.source.name}</strong><p>{printDetails(plan, checkingColors)}</p></div>
                      <button className="flow-button" type="button" aria-expanded={open} aria-controls={`print-settings-${item.id}`} aria-label={`Settings for ${item.source.name}`}
                        onClick={() => setEditingFile(open ? null : item.id)}>Edit</button>
                    </div>
                    <div id={`print-settings-${item.id}`} hidden={!open}>
                      {open && <div className="settings-grid file-print-fields">
                        <OrderSelect label="Paper size" accessibleLabel={`Paper size for ${item.source.name}`} options={[inheritOption, ...paperOptions]}
                          value={choices?.paper ?? "inherit"} onChange={(value) => editFile(item.id, { paper: value === "inherit" ? undefined : value })} />
                        <OrderSelect label="Layout" accessibleLabel={`Layout for ${item.source.name}`} options={[inheritOption, ...automaticLayoutOptions]}
                          value={choices?.layout ?? "inherit"} onChange={(value) => editFile(item.id, { layout: value === "inherit" ? undefined : value })} />
                        <div className="settings-group">
                          <label className="field-label" htmlFor={`copies-${item.id}`}>Copies</label>
                          <input id={`copies-${item.id}`} type="number" min={1} max={999} step={1} placeholder={String(copies)}
                            aria-label={`Copies for ${item.source.name}`} value={choices?.copies ?? ""}
                            onChange={(event) => editFile(item.id, { copies: event.target.value === "" ? undefined : Number(event.target.value) })} />
                        </div>
                        <OrderSelect label="Print mode" accessibleLabel={`Print mode for ${item.source.name}`} options={[inheritOption, ...modeOptions]}
                          value={choices?.mode ?? "inherit"} onChange={(value) => editFile(item.id, { mode: value === "inherit" ? undefined : value })} />
                      </div>}
                    </div>
                  </li>;
                })}
              </ul>}
            {files.length === 1 && <p className="pdf-paper-note">{printDetails(filePlans[0], checkingColors)}</p>}
            {colorStatus}
            <button className="flow-button page-color-toggle" type="button" aria-haspopup="dialog" disabled={!validPageSelection}
              onClick={(event) => previewFile(files[0], selectedPagesByFile[0][0], event.currentTarget)}>
              <Eye size={17} aria-hidden="true" /> Edit page colors
            </button>
          </section>}

          {reviewing && !orderResult && <>
            <div className="card-heading">
              <h2 ref={stepHeading} tabIndex={-1}>Review files</h2>
            </div>
            {fileSummary}
            <div className="order-summary">
              <div><strong>{selectedPageCount} selected {selectedPageCount === 1 ? "page" : "pages"} · {counts.black_white + counts.colored} sheets</strong></div>
            </div>
            {colorStatus}
            <fieldset className="order-processing" disabled={isSubmitting || !!submission}>
              <legend>Print speed</legend>
              <label><input type="radio" name="print-speed" checked={!priority} onChange={() => setPriority(false)} />
                <span><strong>Standard</strong><small>Joins the regular queue.</small></span>
              </label>
              <label><input type="radio" name="print-speed" checked={priority} disabled={!priorityAvailable} onChange={() => setPriority(true)} />
                <span><strong><Zap size={16} aria-hidden="true" /> Priority printing</strong>
                  <small>{priorityAvailable ? "Moves ahead of standard jobs after payment. Fees vary by shop."
                    : shops === undefined ? "Checking participating shops…" : shops === null ? "Couldn’t check which shops offer priority."
                      : "No open shops offer priority for these settings."}</small></span>
              </label>
            </fieldset>
            {validCopies && !checkingColors && <PrintEstimates shops={shops} runs={paperEstimates} preferredShopId={shopId} priority={priority} />}
            <PrintPreview files={files} paper={pagePapers} orientation={layoutByPage} />
            <label className="remember-order-choice">
              <input type="checkbox" checked={rememberOrder} disabled={!!submission} onChange={(event) => setRememberOrder(event.target.checked)} />
              <span><strong>Remember this order in this browser</strong><small>Reopen your QR and tracking if you leave QPrint.</small></span>
            </label>
          </>}

          {orderResult && <>
            <div className="card-heading">
              <h2 ref={stepHeading} tabIndex={-1}>QR code</h2>
            </div>
            <OrderConfirmation order={orderResult} files={files.map(({ source }) => source)} />
            {files.length > 1 && fileSummary}
            {validCopies && <PrintEstimates shops={shops} runs={paperEstimates} preferredShopId={shopId} priority={Boolean(orderResult.priority)} />}
          </>}

          {error && <p className="inline-error" role="alert">{error}</p>}
          <div className="wizard-actions">
            {reviewing && !orderResult && !submission && <button type="button" className="flow-button back-button" disabled={isSubmitting} onClick={() => goToReview(false)}><ArrowLeft size={16} aria-hidden="true" /> Back to settings</button>}
            {!reviewing && <button type="button" className="continue-button" disabled={isReading || !files.length} onClick={reviewOrder}>
              Review files <ArrowRight size={17} aria-hidden="true" />
            </button>}
            {reviewing && !orderResult && <button type="button" className="continue-button" disabled={isSubmitting || (!submission && (checkingColors || !validPageSelection || !validCopies || (priority && !priorityAvailable)))} onClick={createOrder}>
              {isSubmitting ? <><LoaderCircle className="motion-safe:animate-spin" size={18} aria-hidden="true" /> Creating your QR…</> : <>{submission ? "Retry getting your QR" : "Get QR code"} <ArrowRight size={17} aria-hidden="true" /></>}
            </button>}
            <span className="sr-only" role="status">{isSubmitting ? "Creating your QR code." : ""}</span>
            {orderResult && <button type="button" className="flow-button" onClick={startOver}>Print more files <ArrowRight size={17} aria-hidden="true" /></button>}
          </div>
        </section>

        <aside className="order-sidebar" aria-labelledby="print-summary-heading">
          <div className="sidebar-shop-card">
            <h2 id="print-summary-heading">Print summary</h2>
            {files.length > 0 && <div className="sidebar-detail"><span>Files</span><b>{files.length}</b></div>}
            <div className="sidebar-detail"><span>Pages selected</span><b>{selectedPageCount}</b></div>
            <div className="sidebar-detail"><span>Sheets to print</span><b>{validCopies ? counts.black_white + counts.colored : "–"}</b></div>
            {validPageSelection && validCopies && !checkingColors && printColors.filter((mode) => counts[mode] > 0).map((mode) => <div className="sidebar-detail" key={mode}>
              <span>{printColorLabels[mode]} sheets</span><b>{counts[mode]}</b>
            </div>)}
          </div>
        </aside>
      </div>
    </>
  );
}
