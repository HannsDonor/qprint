import { randomBytes } from "node:crypto";
import path from "node:path";
import { PDFDocument } from "pdf-lib";
import type { Pool } from "mysql2/promise";
import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { cleanupExpiredDocuments } from "@/lib/document-cleanup";
import { deleteOrderDocument, saveOrderDocument } from "@/lib/document-storage";
import { paymentDeadline } from "@/lib/order-retention";
import { findOrderByPickup, newPickupDetails, readTrackingLink, trackingExpiry } from "@/lib/pickup-order";
import { colorRanges, pageNumbers, printColors, type PrintRange } from "@/lib/print-colors";
import { appendPrintPages, bytesPerMB, maxAutomaticPdfBytes, maxOrderFiles, maxOrderUploadMB, maxPdfFileMB, printPaperSizes } from "@/lib/print-pdf";
import { planPaperRuns, type PaperRun, type RunSettings } from "@/lib/paper-runs";

const MAX_FILE_SIZE = maxPdfFileMB * bytesPerMB;
const MAX_ORDER_SIZE = maxOrderUploadMB * bytesPerMB;
const MAX_PAGES_PER_FILE = 10_000;
const allowedPapers = new Set(printPaperSizes);
const allowedColors = new Set([...printColors, "mixed"]);

type PageRange = { start: number; end: number };
type UploadedDocument = { file: File; bytes: Buffer; pageCount: number; selectedPages: number; colorPages: number; pageRanges: PrintRange[]; storedName: string; path: string };

function parsePageRanges(value: unknown): PageRange[] {
  if (!Array.isArray(value) || value.length === 0) return [{ start: 1, end: 1 }];
  const ranges = value.map((range) => {
    if (!range || typeof range !== "object") throw new Error("Page ranges are invalid.");
    const start = Number((range as { start?: unknown }).start);
    const end = Number((range as { end?: unknown }).end);
    if (!Number.isInteger(start) || !Number.isInteger(end) || start < 1 || end < start) throw new Error("Page ranges must use positive whole numbers.");
    return { start, end };
  });
  for (let index = 1; index < ranges.length; index += 1) {
    if (ranges[index].start <= ranges[index - 1].end) throw new Error("Page ranges must be ordered and must not overlap.");
  }
  return ranges;
}

function selectedPageTotal(ranges: PageRange[], pageCount: number) {
  if (ranges.some((range) => range.end > pageCount)) throw new Error(`A selected page is outside the available 1-${pageCount} page range.`);
  return ranges.reduce((total, range) => total + range.end - range.start + 1, 0);
}

async function recoverSubmission(connection: Pick<Pool, "query">, reference: NonNullable<ReturnType<typeof readTrackingLink>>) {
  const order = await findOrderByPickup(connection, reference);
  if (!order) return null;
  const trackingExpiresAt = trackingExpiry(order);
  if (trackingExpiresAt.getTime() <= Date.now()) {
    return NextResponse.json({ error: "This submission has expired. Start a new print order." }, { status: 409 });
  }
  const status = order.status === "awaiting_payment" && order.expires_at && order.expires_at.getTime() <= Date.now() ? "expired" : order.status;
  return NextResponse.json({
    jobCode: order.job_code, qrToken: reference.qrToken, status,
    priority: order.print_type === "priority", expiresAt: order.expires_at?.toISOString() ?? null,
    trackingExpiresAt: trackingExpiresAt.toISOString(),
  }, { headers: { "Cache-Control": "private, no-store" } });
}

export async function POST(request: Request) {
  await cleanupExpiredDocuments().catch((error: unknown) => console.error("Could not clean up expired documents before order creation", error));
  const origin = request.headers.get("origin");
  const requestHost = (request.headers.get("x-forwarded-host") ?? request.headers.get("host"))?.toLowerCase();
  if (origin && requestHost) {
    let originHost = "";
    try { originHost = new URL(origin).host.toLowerCase(); } catch { /* malformed origin */ }
    if (!originHost || originHost !== requestHost) {
      return NextResponse.json({ error: "Cross-site order submissions are not allowed." }, { status: 403 });
    }
  }

  const contentLength = Number(request.headers.get("content-length") ?? 0);
  if (contentLength > MAX_ORDER_SIZE + bytesPerMB) {
    return NextResponse.json({ error: `This order is too large. The total upload limit is ${maxOrderUploadMB} MB.` }, { status: 413 });
  }

  let formData: FormData;
  try {
    formData = await request.formData();
  } catch {
    return NextResponse.json({ error: "Could not read the uploaded files." }, { status: 400 });
  }

  let reference: ReturnType<typeof readTrackingLink> = null;
  if (formData.has("orderReference")) {
    try { reference = readTrackingLink(JSON.parse(String(formData.get("orderReference")))); }
    catch { /* Invalid order reference. */ }
    if (!reference) return NextResponse.json({ error: "The order reference is invalid." }, { status: 400 });
    try {
      const recovered = await recoverSubmission(db, reference);
      if (recovered) return recovered;
    } catch (error) {
      console.error("Could not check the previous QPrint submission", error);
      return NextResponse.json({ error: "Could not check your order. Try again shortly." }, { status: 503 });
    }
  }

  const paperSize = String(formData.get("paperSize") ?? "");
  const colorMode = String(formData.get("colorMode") ?? "");
  const copies = Number(formData.get("copies"));
  const orientation = String(formData.get("orientation") ?? "");
  const printType = formData.get("printType") ?? "standard";
  const files = formData.getAll("documents").filter((item): item is File => item instanceof File);
  let pageRangesByFile: unknown[] = [];
  let colorPagesByFile: unknown[] = [];
  try {
    const rawPageRanges = String(formData.get("pageRanges") ?? "[]");
    const parsed = JSON.parse(rawPageRanges);
    if (!Array.isArray(parsed)) throw new Error("Page ranges are invalid.");
    pageRangesByFile = parsed;
    if (colorMode === "mixed") {
      const selected = JSON.parse(String(formData.get("colorPages") ?? "null"));
      if (!Array.isArray(selected) || selected.length !== files.length) throw new Error("Choose the color pages in every file.");
      colorPagesByFile = selected;
    }
  } catch {
    return NextResponse.json({ error: "Page ranges or color pages are invalid." }, { status: 400 });
  }

  if (!allowedPapers.has(paperSize) || !allowedColors.has(colorMode)) return NextResponse.json({ error: "Choose valid print settings." }, { status: 400 });
  if (printType !== "standard" && printType !== "priority") return NextResponse.json({ error: "Choose standard or priority printing." }, { status: 400 });
  if (!Number.isInteger(copies) || copies < 1 || copies > 999) return NextResponse.json({ error: "Copies must be a whole number between 1 and 999." }, { status: 400 });
  if (orientation !== "portrait" && orientation !== "landscape") return NextResponse.json({ error: "Choose a valid page orientation." }, { status: 400 });
  if (files.length < 1 || files.length > maxOrderFiles) return NextResponse.json({ error: `Upload between 1 and ${maxOrderFiles} PDFs.` }, { status: 400 });

  const defaultSettings: RunSettings = { copies, orientation };
  let fileSettings = files.map(() => defaultSettings);
  if (formData.has("fileSettings")) {
    try {
      const values: unknown = JSON.parse(String(formData.get("fileSettings")));
      if (!Array.isArray(values) || values.length !== files.length) throw new Error();
      fileSettings = values.map((value) => {
        if (!value || !Number.isInteger(value.copies) || value.copies < 1 || value.copies > 999
          || (value.orientation !== "portrait" && value.orientation !== "landscape")) throw new Error();
        return { copies: value.copies, orientation: value.orientation };
      });
    } catch {
      return NextResponse.json({ error: "Check the copies and layout for each file." }, { status: 400 });
    }
  }
  const firstSettings = fileSettings[0];
  const variesByFile = fileSettings.some((settings) => settings.copies !== firstSettings.copies || settings.orientation !== firstSettings.orientation);

  const documents: UploadedDocument[] = [];
  let paperRuns: PaperRun[] = [];
  let totalBytes = 0;

  try {
    const printPreview = await PDFDocument.create();
    for (let index = 0; index < files.length; index += 1) {
      const file = files[index];
      const extension = path.extname(file.name).toLowerCase();
      if (extension !== ".pdf") throw new Error(`${file.name} cannot be printed. Export it as a PDF and upload it again.`);
      if (file.size < 1 || file.size > MAX_FILE_SIZE) throw new Error(`${file.name} must be between 1 byte and ${maxPdfFileMB} MB.`);
      totalBytes += file.size;
      if (totalBytes > MAX_ORDER_SIZE) throw new Error(`The total upload limit is ${maxOrderUploadMB} MB.`);

      const bytes = Buffer.from(await file.arrayBuffer());
      const pdf = await PDFDocument.load(bytes, { updateMetadata: false, throwOnInvalidObject: true }).catch(() => {
        throw new Error(`${file.name} could not be opened. Upload an unprotected, working PDF.`);
      });
      const pageCount = pdf.getPageCount();
      if (pageCount < 1 || pageCount > MAX_PAGES_PER_FILE) throw new Error(`${file.name} must contain between 1 and ${MAX_PAGES_PER_FILE} pages.`);
      const pageRanges = parsePageRanges(pageRangesByFile[index]);
      const selectedPages = selectedPageTotal(pageRanges, pageCount);
      const selected = pageNumbers(pageRanges);
      let colorPages: number[] = colorMode === "colored" ? selected : [];
      if (colorMode === "mixed") {
        const values = colorPagesByFile[index];
        const allowed = new Set(selected);
        if (!Array.isArray(values) || values.length > selected.length
          || values.some((value) => !Number.isSafeInteger(value) || !allowed.has(value))
          || new Set(values).size !== values.length) throw new Error(`Choose valid color pages in ${file.name}.`);
        colorPages = values;
      }
      await appendPrintPages(printPreview, pdf, pageRanges);
      documents.push({
        file, bytes, pageCount, selectedPages, colorPages: colorPages.length,
        pageRanges: colorMode === "mixed" ? colorRanges(selected, colorPages) : pageRanges,
        storedName: `${randomBytes(24).toString("hex")}${extension}`, path: "",
      });
    }
    if (formData.has("pagePapers") || variesByFile) {
      const count = documents.reduce((sum, item) => sum + item.selectedPages, 0);
      const pagePapers: unknown = formData.has("pagePapers") ? JSON.parse(String(formData.get("pagePapers"))) : Array(count).fill(paperSize);
      if (!Array.isArray(pagePapers) || pagePapers.length !== count || pagePapers.some((size) => !allowedPapers.has(size))) {
        throw new Error("Choose a valid paper size for every selected page.");
      }
      const runSettings = variesByFile ? documents.flatMap(({ selectedPages }, index) => Array<RunSettings>(selectedPages).fill(fileSettings[index])) : undefined;
      paperRuns = planPaperRuns(pagePapers, runSettings);
    }
    if ((await printPreview.save()).byteLength > maxAutomaticPdfBytes) throw new Error("The selected pages are too large to print as one order. Use a smaller PDF or split the order.");
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "A PDF could not be processed." }, { status: 400 });
  }

  let connection: Awaited<ReturnType<typeof db.getConnection>>;
  try {
    connection = await db.getConnection();
  } catch (error) {
    console.error("Could not connect to QPrint MySQL", error);
    return NextResponse.json({ error: "Could not connect to the QPrint database." }, { status: 503 });
  }
  const writtenPaths: string[] = [];
  let orderInserted = false;
  let committing = false;
  try {
    await connection.beginTransaction();

    const selectedPages = documents.reduce((sum, document) => sum + document.selectedPages, 0);
    const coloredPages = documents.reduce((sum, document) => sum + document.colorPages, 0);
    const savedColorMode = coloredPages === 0 ? "black_white" : coloredPages === selectedPages ? "colored" : "mixed";

    const { jobCode, qrToken, qrTokenHash } = newPickupDetails(reference ?? undefined);
    const createdAt = new Date();
    const expiresAt = paymentDeadline(createdAt);

    const [jobResult] = await connection.execute<import("mysql2").ResultSetHeader>(`INSERT INTO print_jobs
      (job_code, customer_id, shop_id, status, print_type, qr_token_hash, expires_at)
      VALUES (?, NULL, NULL, 'awaiting_payment', ?, ?, ?)`, [jobCode, printType, qrTokenHash, expiresAt]);
    const jobId = jobResult.insertId;
    orderInserted = true;

    for (const document of documents) {
      document.path = await saveOrderDocument(document.storedName, document.bytes);
      writtenPaths.push(document.path);
      const originalFilename = document.file.name.replace(/[\u0000-\u001f\u007f]/g, "").slice(0, 255) || "document.pdf";
      await connection.execute(`INSERT INTO documents
        (job_id, original_filename, stored_filename, file_path, file_size, mime_type, page_count, page_ranges, expires_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`, [jobId, originalFilename, document.storedName, document.path, document.file.size, document.file.type || "application/octet-stream", document.pageCount, JSON.stringify(document.pageRanges), expiresAt]);
    }

    const firstPaper = paperRuns[0]?.paper ?? paperSize;
    await connection.execute(`INSERT INTO print_settings (job_id, paper_size, color_mode, copies, orientation)
      VALUES (?, ?, ?, ?, ?)`, [jobId, firstPaper, savedColorMode, firstSettings.copies, firstSettings.orientation]);
    if (paperRuns.length > 1) {
      await connection.execute("UPDATE print_settings SET paper_runs = ? WHERE job_id = ?", [JSON.stringify(paperRuns), jobId]);
    }

    await connection.execute(`INSERT INTO job_status_history (job_id, previous_status, new_status, remarks)
      VALUES (?, NULL, 'awaiting_payment', 'Print order submitted; awaiting in-shop payment.')`, [jobId]);
    committing = true;
    await connection.commit();

    return NextResponse.json({
      jobCode,
      qrToken,
      status: "awaiting_payment",
      priority: printType === "priority",
      expiresAt: expiresAt.toISOString(),
      trackingExpiresAt: trackingExpiry({ paid_at: null, created_at: createdAt }).toISOString(),
      documents: documents.map((document, index) => ({ name: document.file.name, pages: document.selectedPages, colorPages: document.colorPages, ...fileSettings[index] })),
      settings: { paperSize: firstPaper, paperSizes: paperRuns.length > 1 ? [...new Set(paperRuns.map((run) => run.paper))] : [firstPaper], colorMode: savedColorMode, ...firstSettings },
    }, { status: 201, headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    await connection.rollback().catch((rollbackError: unknown) => console.error("Could not roll back QPrint order", rollbackError));
    if (reference && !orderInserted && (error as { code?: string }).code === "ER_DUP_ENTRY") {
      try {
        const recovered = await recoverSubmission(connection, reference);
        if (recovered) return recovered;
        return NextResponse.json({ error: "Could not reserve that order reference. Try again to get a new one." }, { status: 409 });
      } catch (lookupError) {
        console.error("Could not recover the concurrent QPrint submission", lookupError);
        return NextResponse.json({ error: "Could not check your order. Try again shortly." }, { status: 503 });
      }
    }
    // A lost commit response may mean the order was saved. Keep its files in that case.
    if (!committing) await Promise.all(writtenPaths.map((filePath) => deleteOrderDocument(filePath).catch((cleanupError: unknown) => {
      console.error("Could not remove an uncommitted order document", cleanupError);
    })));
    console.error("Could not create QPrint order", error);
    return NextResponse.json({ error: "Could not create this order. Please try again." }, { status: 500 });
  } finally {
    connection.release();
  }
}
