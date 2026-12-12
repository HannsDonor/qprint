"use client";

import dynamic from "next/dynamic";
import Image from "next/image";
import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, Check, Copy, Eye, FileText, ImageIcon, LoaderCircle, Plus, RefreshCw, Upload, X, Zap } from "lucide-react";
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
import ShopBadge, { type ShopBadgeProps } from "@/components/shop-badge";
import GoogleOrderBackup from "./google-order-backup";
import OrderSelect from "./order-select";
import PagesDialog, { type PageSelection } from "./pages-dialog";
import CopyFileSettings from "./copy-file-settings";
import { acceptedUploadTypes, preparePrintUpload, uploadExtension } from "./prepare-upload";
import { usePdfColorDetection } from "./use-pdf-color-detection";

const DocumentPreview = dynamic(() => import("./document-preview"), { ssr: false });
const PrintEstimates = dynamic(() => import("./print-estimates"));
const OrderConfirmation = dynamic(() => import("./order-confirmation"), {
  loading: () => <p className="shop-list-message" role="status">Loading your QR code…</p>,
});
const driveClientId = process.env.NEXT_PUBLIC_GOOGLE_DRIVE_CLIENT_ID?.trim();

type DocumentItem = { id: string; source: File; file: File; thumbnail?: string; pageCount: number; pageLayouts: PrintPageLayout[] } & PageSelection;
type UploadEntry = { id: string; source: File; replacementPages?: PageSelection["pageRanges"] } & (
  { status: "pending"; extension: string; savedRanges?: PageSelection["pageRanges"] } | { status: "ready"; item: DocumentItem } | { status: "failed"; error: string }
);
type PageOverrides = Record<string, Record<number, PrintColor>>;
type OrderSubmission = { form: FormData; trackingPath: string; saved: boolean };
const defaultPrintSettings: DriveBackupInput["settings"] = { paper: null, orientation: null, copies: 1, mode: "automatic" };
const commonPaperSizes = ["A4", "Short", "Long", "Letter", "Legal"];
const paperOptions = [
  { value: "", label: "Automatic" },
  ...[...commonPaperSizes, ...printPaperSizes.filter((size) => !commonPaperSizes.includes(size))].map((size) => ({ value: size, label: size })),
];
const layoutOptions = [{ value: "", label: "Automatic" }, { value: "portrait", label: "Portrait" }, { value: "landscape", label: "Landscape" }] as const;
type FilePrintChoices = BackupFileChoices;
const modeOptions = (["automatic", ...printColors] as const).map((value) => ({ value, label: value === "automatic" ? "Automatic" : printColorLabels[value] }));
const money = new Intl.NumberFormat("en-PH", { style: "currency", currency: "PHP" });

function checkFileAtShop(shop: PrintShop, papers: string[], colors: PrintColor[]) {
  const runs = countPrintSheets(planPaperRuns(papers), colors);
  const printer = shop.live?.printer;
  if (printer && !printer.color && colors.includes("colored")) return { message: `${shop.name}’s printer reports black & white support only.` };

  const unsupportedPapers = runs.filter(({ paper }) => printer && !printer.paperSizes.includes(paper)).map(({ paper }) => paper);
  const missingPrice = estimateShopPrintTotal(shop, runs, false) === null;
  if (!unsupportedPapers.length && !missingPrice) return null;
  const alternative = paperOptions.find(({ value }) => {
    if (!value || papers.every((paper) => paperSize(paper) === paperSize(value))) return false;
    const candidate = countPrintSheets(planPaperRuns(papers.map(() => value)), colors);
    return printerSupportsEstimate(shop, candidate) && estimateShopPrintTotal(shop, candidate, false) !== null;
  })?.value;
  return {
    message: unsupportedPapers.length ? `${shop.name}’s printer doesn’t report support for ${unsupportedPapers.join(", ")}.`
      : `${shop.name} has no listed price for this file’s settings.`,
    alternative,
  };
}

function queueFile(id: string, source: File, savedRanges?: PageSelection["pageRanges"], replacementPages?: PageSelection["pageRanges"]): UploadEntry {
  const entry = { id, source, replacementPages };
  const extension = uploadExtension(source.name);
  if (!extension) return { ...entry, status: "failed", error: "Choose a PDF, Word (.docx), JPG, or PNG file." };
  if (source.size < 1 || source.size > maxPdfFileMB * bytesPerMB) {
    return { ...entry, status: "failed", error: `File must be between 1 byte and ${maxPdfFileMB} MB.` };
  }
  return { ...entry, status: "pending", extension, savedRanges };
}

function selectedPages(ranges: PageSelection["pageRanges"]) {
  return ranges.reduce((total, range) => total + range.end - range.start + 1, 0);
}

function validCopyCount(count: number) {
  return Number.isInteger(count) && count >= 1 && count <= 999;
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

export default function OrderFlow({ shopId, badge }: { shopId?: number; badge?: ShopBadgeProps }) {
  const [reviewing, setReviewing] = useState(false);
  const [uploads, setUploads] = useState<UploadEntry[]>([]);
  const uploadsRef = useRef<UploadEntry[]>([]);
  const [previewFileId, setPreviewFileId] = useState<string | null>(null);
  const [choosingPagesFor, setChoosingPagesFor] = useState<string | null>(null);
  const [copyingSettings, setCopyingSettings] = useState(false);
  const [error, setError] = useState("");
  const [uploadLimit, setUploadLimit] = useState("");
  const [fileChoices, setFileChoices] = useState<Record<string, FilePrintChoices>>({});
  const [pageOverrides, setPageOverrides] = useState<PageOverrides>({});
  const [priority, setPriority] = useState(false);
  const [shops, setShops] = useState<PrintShop[] | null>();
  const [orderResult, setOrderResult] = useState<OrderResult | null>(null);
  const [submission, setSubmission] = useState<OrderSubmission | null>(null);
  const [backupOrder, setBackupOrder] = useState<DriveBackupInput | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const replacementInput = useRef<HTMLInputElement>(null);
  const replacingFileId = useRef<string | null>(null);
  const nextFileId = useRef(0);
  const readingFiles = useRef(false);
  const submittingOrder = useRef(false);
  const fileReadLifetime = useRef<AbortController | null>(null);
  const dragDepth = useRef(0);
  const stepHeading = useRef<HTMLHeadingElement>(null);
  const moveFocus = useRef(false);
  const fileToFocus = useRef<string | null>(null);
  const files = useMemo(() => uploads.flatMap((entry) => entry.status === "ready" ? [entry.item] : []), [uploads]);
  const previewIndex = files.findIndex(({ id }) => id === previewFileId);
  const previewFile = files[previewIndex];
  const selectingPages = files.find(({ id }) => id === choosingPagesFor);
  const pendingCount = uploads.filter(({ status }) => status === "pending").length;
  const isReading = pendingCount > 0;
  const failedCount = uploads.filter(({ status }) => status === "failed").length;
  const hasMissingFiles = failedCount > 0 || !!uploadLimit;
  const selectedPageCount = files.reduce((sum, document) => sum + selectedPages(document.pageRanges), 0);
  const validPageSelection = files.length > 0 && files.every((item) => item.pageRanges.length > 0);
  const modes = files.map(({ id }) => fileChoices[id]?.mode ?? defaultPrintSettings.mode);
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
    const forcedPaper = choices?.paper;
    const orientations = new Set(layouts.flatMap(({ orientation }) => orientation ?? []));
    const orientation = choices?.layout || (orientations.size === 1 ? orientations.values().next().value : undefined) || "portrait";
    const colors = pages.map((page) => pagePrintColors[file.id]?.[page] ?? defaults[file.id]);
    return { papers: layouts.map(({ paper }) => forcedPaper || paper || fallback), orientation, copies: choices?.copies ?? defaultPrintSettings.copies, colors,
      autoPaper: !forcedPaper, usesFallback: !forcedPaper && layouts.some(({ paper }) => !paper) };
  });
  const pagePapers = filePlans.flatMap(({ papers }) => papers);
  const pageRunSettings = filePlans.flatMap(({ papers, copies, orientation }) => papers.map(() => ({ copies, orientation })));
  const paperRuns = planPaperRuns(pagePapers, pageRunSettings);
  const paper = paperRuns[0]?.paper ?? "A4";
  const colorPlan = filePlans.map(({ colors }, index) => selectedPagesByFile[index].filter((_, slot) => colors[slot] === "colored"));
  const colorCount = colorPlan.reduce((sum, pages) => sum + pages.length, 0);
  const orderColor: PrintColorMode = colorCount === 0 ? "black_white" : colorCount === selectedPageCount ? "colored" : "mixed";
  const paperEstimates = countPrintSheets(paperRuns, filePlans.flatMap(({ colors }) => colors));
  const counts = paperEstimates.reduce((total, { pages }) => ({ black_white: total.black_white + pages.black_white, colored: total.colored + pages.colored }), { black_white: 0, colored: 0 });
  const validCopies = filePlans.every(({ copies }) => validCopyCount(copies));
  const priorityAvailable = Boolean(shops?.some((shop) => shop.availability.open && printerSupportsEstimate(shop, paperEstimates)
    && estimateShopPrintTotal(shop, paperEstimates, true) !== null));
  const preferredShop = shops?.find(({ id }) => id === shopId);
  const estimateReady = validPageSelection && validCopies && !checkingColors && !isReading;
  const estimatedTotal = preferredShop && estimateReady && printerSupportsEstimate(preferredShop, paperEstimates)
    ? estimateShopPrintTotal(preferredShop, paperEstimates, priority) : null;
  const showEstimate = shopId !== undefined && files.length > 0;
  useEffect(() => {
    if (!reviewing && !showEstimate) return;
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
  }, [reviewing, showEstimate]);
  useEffect(() => {
    if (!moveFocus.current) return;
    moveFocus.current = false;
    const target = fileToFocus.current ? document.getElementById(`uploaded-file-${fileToFocus.current}`) : null;
    fileToFocus.current = null;
    (target ?? stepHeading.current)?.focus();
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
      const settings = saved?.[index];
      const entry = queueFile(id, source, settings?.pageRanges);
      additions.push(entry);
      if (entry.status === "pending") {
        if (settings) {
          restoreChoices[id] = { ...settings.choices, paper: settings.choices.paper === "" || printPaperSizes.includes(settings.choices.paper ?? "")
            ? settings.choices.paper : undefined };
          restoreColors[id] = settings.colors;
        }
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

  function replaceFile(source: File | undefined) {
    const id = replacingFileId.current;
    const signal = fileReadLifetime.current?.signal;
    const entry = uploadsRef.current.find((item) => item.id === id);
    if (!source || !entry || entry.status === "pending" || !signal || signal.aborted) return;
    if (entry.status === "failed" && uploadsRef.current.filter(({ status }) => status !== "failed").length >= maxOrderFiles) {
      setError(`Remove a file before replacing this one. The order limit is ${maxOrderFiles} files.`);
      return;
    }
    setError("");
    const pages = entry.status === "ready"
      ? entry.item.pageRangeText !== null ? entry.item.pageRanges : undefined
      : entry.replacementPages;
    const replacement = queueFile(entry.id, source, undefined, pages);
    resetPageColors(entry.id);
    updateUploads((current) => current.map((item) => item.id === id ? replacement : item));
    void prepareQueuedFiles(signal);
  }

  function restoreOrder(draft: RestoredDriveOrder) {
    if (uploadsRef.current.length || submittingOrder.current) throw new Error("Start an empty order before restoring saved files.");
    const { paper, orientation, copies, mode } = draft.settings;
    addFiles(draft.files.map(({ source }) => source), draft.files.map(({ settings }) => ({
      ...settings,
      choices: {
        paper: settings.choices.paper ?? (paper && printPaperSizes.includes(paper) ? paper : ""),
        layout: settings.choices.layout ?? orientation ?? "",
        copies: settings.choices.copies ?? copies,
        mode: settings.choices.mode ?? mode,
      },
    })));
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
        const { id, source, extension, savedRanges, replacementPages } = queued;
        let result: UploadEntry;
        try {
          const ready = uploadsRef.current.flatMap((entry) => entry.status === "ready" ? [entry.item] : []);
          if (ready.reduce((sum, item) => sum + item.source.size, source.size) > maxOrderUploadMB * bytesPerMB) {
            throw new Error(`This file would exceed the ${maxOrderUploadMB} MB total upload limit.`);
          }
          const { file, thumbnail } = await preparePrintUpload(source, extension, signal);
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
          const previousPages = replacementPages ?? savedRanges;
          const pageRanges = previousPages ? (previousPages.every(({ end }) => end <= pageCount) ? previousPages : []) : [{ start: 1, end: pageCount }];
          const allPages = pageRanges.length === 1 && pageRanges[0].start === 1 && pageRanges[0].end === pageCount;
          const pageRangeText = allPages ? null : formatPageRanges(pageRanges);
          result = { id, source, status: "ready", item: { id, source, file, thumbnail, pageCount, pageRanges, pageRangeText, pageLayouts } };
        } catch (failure) {
          if (signal.aborted) return;
          result = { id, source, replacementPages: replacementPages ?? savedRanges, status: "failed", error: failure instanceof Error ? failure.message : "This file could not be prepared." };
        }
        updateUploads((current) => current.map((entry) => entry.id === id ? result : entry));
      }
    } finally {
      readingFiles.current = false;
    }
  }

  function reviewOrder(allowMissing: boolean) {
    if (!files.length || isReading || (hasMissingFiles && !allowMissing)) return;
    if (!validPageSelection) return setError("Choose valid pages for each file.");
    if (!validCopies) {
      document.getElementById(`copies-${files[filePlans.findIndex(({ copies }) => !validCopyCount(copies))].id}`)?.focus();
      return;
    }
    if (allowMissing) setUploadLimit("");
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
        form.set("copies", String(filePlans[0].copies));
        form.set("orientation", filePlans[0].orientation);
        form.set("printType", priority ? "priority" : "standard");
        form.set("pageRanges", JSON.stringify(files.map((document) => document.pageRanges)));
        form.set("fileSettings", JSON.stringify(filePlans.map(({ copies, orientation }) => ({ copies, orientation }))));
        if (paperRuns.length > 1) form.set("pagePapers", JSON.stringify(pagePapers));
        if (orderColor === "mixed") form.set("colorPages", JSON.stringify(colorPlan));
        for (const document of files) form.append("documents", document.file, document.file.name);

        let saved = false;
        try {
          saveOrderLink(trackingPath, new Date(paymentDeadline(new Date()).getTime() + trackingLifetimeMs).toISOString(), { pending: true });
          saved = true;
        } catch { /* Checkout still works when the browser blocks storage. */ }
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
        settings: defaultPrintSettings,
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
    setPreviewFileId(null);
    setChoosingPagesFor(null);
    setFileChoices({});
    setPageOverrides({});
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
    setChoosingPagesFor(null);
  }

  function removeFile(id: string) {
    updateUploads((current) => current.filter((entry) => entry.id !== id));
    setFileChoices((previous) => {
      const kept = { ...previous };
      delete kept[id];
      return kept;
    });
    setPageOverrides((previous) => {
      const kept = { ...previous };
      delete kept[id];
      return kept;
    });
  }

  function editFile(id: string, changes: FilePrintChoices) {
    setError("");
    setFileChoices((previous) => ({ ...previous, [id]: { ...previous[id], ...changes } }));
    if (changes.mode !== undefined) resetPageColors(id);
  }

  function copySettings(sourceId: string, targetIds: string[]) {
    const choices = fileChoices[sourceId] ?? {};
    if (!validCopyCount(choices.copies ?? defaultPrintSettings.copies)) {
      setError("Enter a valid copy count for the source file before copying its settings.");
    } else {
      setError("");
      setFileChoices((previous) => ({ ...previous, ...Object.fromEntries(targetIds.map((id) => [id, { ...choices }])) }));
    }
    setCopyingSettings(false);
  }

  useEffect(() => {
    const lifetime = new AbortController();
    fileReadLifetime.current = lifetime;
    return () => lifetime.abort();
  }, []);

  if (orderResult) return <div className="track-shell order-submitted">
    <h2 ref={stepHeading} tabIndex={-1} className="sr-only">Order created</h2>
    <OrderConfirmation order={orderResult} files={files.map(({ source }) => source)}
      estimate={preferredShop && estimatedTotal !== null ? `Original estimate at ${preferredShop.name} · ${money.format(estimatedTotal / 100)}` : undefined} />
    {driveClientId && <GoogleOrderBackup clientId={driveClientId} order={backupOrder} canRestore={false} onRestore={restoreOrder} />}
    <button type="button" className="flow-button" onClick={startOver}>Print more files <ArrowRight size={17} aria-hidden="true" /></button>
  </div>;
  const step = reviewing ? 1 : 0;
  const sheetsTotal = counts.black_white + counts.colored;
  const sheetLabel = `${sheetsTotal} ${sheetsTotal === 1 ? "sheet" : "sheets"}`;
  const fileSummary = reviewing && <div className="review-files">
    {files.map((item, index) => {
      const colored = colorPlan[index];
      return <div className="review-file" key={item.id}>
        <span title={item.source.name}>{item.source.name}</span>
        <div className="review-file-actions">
          <strong>{describePages(item)}</strong>
          {!submission && <button type="button" className="flow-button" aria-label={`Edit ${item.source.name}`} onClick={() => {
            fileToFocus.current = item.id;
            goToReview(false);
          }}>Edit file</button>}
        </div>
        <small className="review-print-details">{printDetails(filePlans[index], checkingColors)}</small>
        {!checkingColors && colored.length > 0 && colored.length < selectedPagesByFile[index].length && <small className="review-print-details">
          Color pages {formatPages(colored)}
        </small>}
      </div>;
    })}
  </div>;
  return (
    <>
      {badge && <ShopBadge {...badge} />}
      {driveClientId && <GoogleOrderBackup clientId={driveClientId} order={backupOrder} canRestore={step === 0 && uploads.length === 0} onRestore={restoreOrder} />}
      <ol className="order-flow-steps" aria-label="Print progress" role="list">
        {["Documents", "Review", "QR code"].map((label, index) => <li key={label} aria-current={index === step ? "step" : undefined} data-complete={index < step || undefined}>
          <span className="order-step-marker" aria-hidden="true">{index < step ? <Check size={15} /> : index + 1}</span>
          <span>{label}{index < step && <span className="sr-only"> completed</span>}</span>
        </li>)}
      </ol>
      <div className="order-content" data-review={reviewing || undefined}>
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
              {uploads.length > 0 && <div className="document-heading-actions">
                {files.length > 2 && <button className="flow-button" type="button" aria-haspopup="dialog" onClick={() => setCopyingSettings(true)}>
                  <Copy size={16} aria-hidden="true" /> Copy settings
                </button>}
                <button className="flow-button" type="button" onClick={() => fileInput.current?.click()}>
                  <Plus size={16} aria-hidden="true" /> Add files
                </button>
              </div>}
            </div>
            <input ref={fileInput} type="file" accept={acceptedUploadTypes} multiple hidden onChange={(event) => {
              addFiles(event.currentTarget.files);
              event.currentTarget.value = "";
            }} />
            <input ref={replacementInput} type="file" accept={acceptedUploadTypes} hidden onChange={(event) => {
              replaceFile(event.currentTarget.files?.[0]);
              replacingFileId.current = null;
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
                const FileIcon = /\.(?:jpe?g|png)$/i.test(entry.source.name) ? ImageIcon : FileText;
                const choices = fileChoices[entry.id];
                const copies = choices?.copies ?? defaultPrintSettings.copies;
                const sheets = item && validCopyCount(copies) ? selectedPages(item.pageRanges) * copies : null;
                const plan = filePlans[files.findIndex(({ id }) => id === entry.id)];
                const paperLabel = plan?.papers.length ? [...new Set(plan.papers)].join(" / ") : null;
                const orientationLabel = plan?.orientation === "landscape" ? "Landscape" : "Portrait";
                const checkingFileColors = checkingColors && (choices?.mode ?? "automatic") === "automatic";
                const colored = plan?.colors.filter((color) => color === "colored").length ?? 0;
                const colorLabel = checkingFileColors ? "Checking colors…" : colored && colored < (plan?.colors.length ?? 0)
                  ? `${colored} color, ${plan.colors.length - colored} black & white` : printColorLabels[colored ? "colored" : "black_white"];
                const automatic = !choices?.paper || !choices?.layout || (choices.mode ?? "automatic") === "automatic";
                const showResolvedSettings = automatic || Object.keys(pageOverrides[entry.id] ?? {}).length > 0;
                const fit = preferredShop && plan?.papers.length && !checkingFileColors ? checkFileAtShop(preferredShop, plan.papers, plan.colors) : null;
                return <li className="uploaded-file" id={`uploaded-file-${entry.id}`} tabIndex={-1} key={entry.id} data-upload-state={entry.status}>
                  <div className="uploaded-file-main">
                    <span className="uploaded-file-icon">{item?.thumbnail
                      ? <Image src={item.thumbnail} alt="" width={36} height={36} loading="lazy" unoptimized />
                      : <FileIcon size={20} aria-hidden="true" />}</span>
                    <div className="uploaded-file-info"><strong>{entry.source.name}</strong>
                      {item && <small>{describePages(item)}{sheets ? ` · ${sheets} ${sheets === 1 ? "sheet" : "sheets"}` : ""}</small>}
                      {entry.status === "pending" && <small>Preparing…</small>}
                      {entry.status === "failed" && <small className="file-preparation-error" role="alert">{entry.error}</small>}
                    </div>
                    <div className="uploaded-file-actions">
                      {item && <button type="button" className="preview-file-button" aria-haspopup="dialog" aria-label={`Preview ${item.source.name}`}
                        onClick={(event) => {
                          event.currentTarget.focus({ preventScroll: true });
                          setPreviewFileId(item.id);
                        }}>
                        <Eye size={17} aria-hidden="true" /> <span>Preview</span>
                      </button>}
                      {entry.status !== "pending" && <button type="button" className="preview-file-button file-replace-button" title="Replace file"
                        aria-label={`Replace ${entry.source.name}`} onClick={() => {
                          replacingFileId.current = entry.id;
                          replacementInput.current?.click();
                        }}><RefreshCw size={16} aria-hidden="true" /><span>Replace</span></button>}
                      {entry.status === "pending" ? <LoaderCircle className="motion-safe:animate-spin" size={18} aria-hidden="true" /> :
                        <button type="button" className="remove-file-button" aria-label={`Remove ${entry.source.name}`} onClick={() => removeFile(entry.id)}><X size={16} aria-hidden="true" /></button>}
                    </div>
                  </div>
                  {item && <div className="file-print-settings" role="group" aria-label={`Print settings for ${item.source.name}`}>
                    <div className="file-print-fields">
                      <OrderSelect label="Paper size" accessibleLabel={`Paper size for ${item.source.name}`} options={paperOptions}
                        value={choices?.paper ?? ""} onChange={(paper) => editFile(item.id, { paper })} />
                      <OrderSelect label="Orientation" accessibleLabel={`Orientation for ${item.source.name}`} options={layoutOptions}
                        value={choices?.layout ?? ""} onChange={(layout) => editFile(item.id, { layout })} />
                      <OrderSelect label="Print mode" accessibleLabel={`Print mode for ${item.source.name}`} options={modeOptions}
                        value={choices?.mode ?? defaultPrintSettings.mode} onChange={(mode) => editFile(item.id, { mode })} />
                      <div className="settings-group">
                        <label className="field-label" htmlFor={`copies-${item.id}`}>Copies</label>
                        <input id={`copies-${item.id}`} type="number" min={1} max={999} step={1} inputMode="numeric"
                          aria-label={`Copies for ${item.source.name}`} value={copies || ""} aria-invalid={!validCopyCount(copies)}
                          aria-describedby={validCopyCount(copies) ? undefined : `copies-help-${item.id}`}
                          onChange={(event) => editFile(item.id, { copies: Number(event.target.value) })} />
                        {!validCopyCount(copies) && <p className="inline-error" id={`copies-help-${item.id}`}>Use 1–999 copies.</p>}
                      </div>
                    </div>
                    {paperLabel && showResolvedSettings && <p className="file-resolved-settings">{paperLabel} · {orientationLabel} · {colorLabel}</p>}
                    {!paperLabel && <p className="inline-error">Choose pages to print from this file.</p>}
                    {fit && <div className="file-shop-warning">
                      <p>{fit.message}</p>
                      {fit.alternative && <button className="flow-button" type="button" onClick={() => editFile(item.id, { paper: fit.alternative })}>Use {fit.alternative}</button>}
                    </div>}
                    {(item.pageCount > 1 || !item.pageRanges.length) && <div className="file-print-actions">
                      <button className="flow-button" type="button" aria-haspopup="dialog" aria-label={`Choose pages for ${item.source.name}`}
                        onClick={(event) => {
                          event.currentTarget.focus({ preventScroll: true });
                          setChoosingPagesFor(item.id);
                        }}>Choose pages</button>
                    </div>}
                  </div>}
                </li>;
              })}
            </ul>}
            {files.length > 0 && colorStatus}
          </div>}

          {selectingPages && <PagesDialog files={[selectingPages]} onApply={applyPages} onClose={() => setChoosingPagesFor(null)} />}
          {copyingSettings && <CopyFileSettings files={files} onApply={copySettings} onClose={() => setCopyingSettings(false)} />}

          {previewFile && <DocumentPreview file={previewFile} papers={filePlans[previewIndex].papers} orientation={filePlans[previewIndex].orientation}
            colors={pagePrintColors} defaultColors={defaults} checkingColors={checkingColors}
            pageOverrides={pageOverrides} onColor={markPageColor} onReset={resetPageColors} onClose={() => setPreviewFileId(null)} />}

          {reviewing && <>
            <div className="card-heading">
              <h2 ref={stepHeading} tabIndex={-1}>Review files</h2>
            </div>
            {fileSummary}
            <div className="order-summary">
              <div><strong>{selectedPageCount} selected {selectedPageCount === 1 ? "page" : "pages"} · {sheetLabel}</strong></div>
            </div>
            {colorStatus}
            <fieldset className="order-processing" disabled={isSubmitting || !!submission}>
              <legend>Print speed</legend>
              <label><input type="radio" name="print-speed" checked={!priority} onChange={() => setPriority(false)} />
                <span><strong>Standard</strong><small>Joins the regular queue.</small></span>
              </label>
              <label><input type="radio" name="print-speed" checked={priority} disabled={!priorityAvailable} onChange={() => setPriority(true)} />
                <span><strong><Zap size={16} aria-hidden="true" /> Priority printing</strong>
                  <small>{priorityAvailable ? "Moves ahead of waiting standard jobs after payment. Fees vary by shop."
                    : shops === undefined ? "Checking participating shops…" : shops === null ? "Couldn’t check which shops offer priority."
                      : "No open shops offer priority for these settings."}</small></span>
              </label>
            </fieldset>
            <p className="review-next">Your order QR works at participating shops for one hour. Pay at the counter, then follow your print progress here.</p>
            {validCopies && !checkingColors && <PrintEstimates shops={shops} runs={paperEstimates} preferredShopId={shopId} priority={priority} />}
          </>}

          {error && <p className="inline-error" role="alert">{error}</p>}
          {!reviewing && hasMissingFiles && <p className="order-missing-files" role="status">
            {failedCount ? `${failedCount} ${failedCount === 1 ? "file couldn’t" : "files couldn’t"} be prepared. Replace or remove ${failedCount === 1 ? "it" : "them"}, or continue with the files that are ready.`
              : "Some files were skipped. Continue with the files listed above."}
          </p>}
          <div className="wizard-actions" data-mobile-review={!reviewing && files.length > 0 || undefined}>
            {reviewing && !submission && <button type="button" className="flow-button back-button" disabled={isSubmitting} onClick={() => goToReview(false)}><ArrowLeft size={16} aria-hidden="true" /> Back to settings</button>}
            {!reviewing && <>
              {files.length > 0 && <small className="mobile-print-total">{validCopies ? sheetLabel : "Check copies"}
                {estimatedTotal !== null && <> · Est. {money.format(estimatedTotal / 100)}</>}</small>}
              <button type="button" className="continue-button" disabled={isReading || !files.length} onClick={() => reviewOrder(hasMissingFiles)}>
                {hasMissingFiles && files.length ? `Continue with ${files.length} ${files.length === 1 ? "file" : "files"}` : "Review files"}
                <ArrowRight size={17} aria-hidden="true" />
              </button>
            </>}
            {reviewing && <button type="button" className="continue-button" disabled={isSubmitting || (!submission && (checkingColors || !validPageSelection || !validCopies || (priority && !priorityAvailable)))} onClick={createOrder}>
              {isSubmitting ? <><LoaderCircle className="motion-safe:animate-spin" size={18} aria-hidden="true" /> Creating your QR…</> : <>{submission ? "Retry getting your QR" : "Get QR code"} <ArrowRight size={17} aria-hidden="true" /></>}
            </button>}
            <span className="sr-only" role="status">{isSubmitting ? "Creating your QR code." : ""}</span>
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
            {showEstimate && <div className="sidebar-estimate">
              <div className="sidebar-detail sidebar-total"><span>Estimated total</span><b>{estimatedTotal === null ? "–" : money.format(estimatedTotal / 100)}</b></div>
              <small>{estimatedTotal !== null ? `Final price at the counter${preferredShop ? ` at ${preferredShop.name}` : ""}.`
                : shops === undefined ? "Checking shop rates…" : !estimateReady ? "Available after your files and settings are ready."
                : "Estimate unavailable for these settings."}</small>
            </div>}
          </div>
        </aside>
      </div>
    </>
  );
}
