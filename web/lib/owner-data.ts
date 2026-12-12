import "server-only";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import type { RowDataPacket } from "mysql2";
import { db } from "@/lib/db";
import { canOperateCounter, getOwnerSession } from "@/lib/session";
import { cleanupExpiredDocuments, printableOrderFilesSql } from "@/lib/document-cleanup";
import { getDashboardPeriod } from "@/lib/dashboard-period";
import { awaitingSpoolerUpdate, blocksAutoPrint, canceledBeforeSending, currentPaperSql, effectivePrintState, paidQueueOrderSql, paperRunCanBeChecked, readPrintAutomation, type DispatchRow } from "@/lib/print-dispatch";
import { paperChangeNeeded, planPrintBatch } from "@/lib/print-batch";
import { readPaperRuns, type PaperRun } from "@/lib/paper-runs";
import { getPrinterMonitor } from "@/lib/printer-monitor";
import { printerTestStatus, readPrinterTest } from "@/lib/printer-test";
import { canceledPrints, isActivePrintJob, isWaitingPrintJob, visibleQueueJobs, type PrintQueueData, type QueueFile, type QueueJob } from "@/lib/print-queue";

export type OwnerContext = {
  userId: number;
  fullName: string;
  email: string;
  shopId: number;
  shopName: string;
  shopAddress: string;
  shopDescription: string | null;
  shopActive: boolean;
};

function mysqlBoolean(value: unknown) {
  if (value === true || value === 1 || value === "1") return true;
  return Buffer.isBuffer(value) && value.length > 0 && value[0] === 1;
}

export async function getOwnerContext(): Promise<OwnerContext> {
  await connection();
  const session = await getOwnerSession();
  if (session.role === "shop_counter") redirect("/owner/scanner");
  if (!session.userId || session.role !== "shop_owner") redirect("/login");
  const owner = await findOwnerShop(session.userId);
  if (!owner) redirect("/login?reason=no-shop");
  return owner;
}

export async function getCounterContext() {
  await connection();
  const session = await getOwnerSession();
  if (!canOperateCounter(session)) redirect("/login");
  const owner = await findOwnerShop(session.userId);
  if (!owner) redirect("/login?reason=no-shop");
  return { ...owner, counterOnly: session.role === "shop_counter" };
}

export async function findOwnerShop(ownerId: number): Promise<OwnerContext | null> {
  const [rows] = await db.query<(RowDataPacket & Omit<OwnerContext, "shopActive"> & { shopActive: unknown })[]>(`SELECT u.id AS userId, u.full_name AS fullName, u.email,
      s.id AS shopId, s.shop_name AS shopName, s.address AS shopAddress, s.description AS shopDescription, s.is_active AS shopActive
    FROM users u INNER JOIN shops s ON s.owner_id = u.id
    WHERE u.id = ? AND u.role = 'shop_owner' AND u.is_active = 1
    ORDER BY s.id ASC LIMIT 1`, [ownerId]);
  return rows[0] ? { ...rows[0], shopActive: mysqlBoolean(rows[0].shopActive) } : null;
}

export async function getOwnerDashboardSetup(shopId: number) {
  const [rows] = await db.query<(RowDataPacket & { hasOrders: number; hasPrices: number })[]>(`SELECT
      EXISTS(SELECT 1 FROM print_jobs WHERE shop_id = ?) AS hasOrders,
      EXISTS(SELECT 1 FROM shop_services ss JOIN shop_service_prices sp ON sp.service_id = ss.id
        WHERE ss.shop_id = ? AND ss.category = 'printing' AND ss.service_name = 'Document Printing'
          AND ss.is_archived = 0 AND ss.is_available = 1 AND sp.is_available = 1 AND sp.price > 0) AS hasPrices`, [shopId, shopId]);
  return { hasOrders: mysqlBoolean(rows[0]?.hasOrders), hasPrices: mysqlBoolean(rows[0]?.hasPrices) };
}

const ownerOrderStatusSql = `CASE WHEN j.paid_at IS NOT NULL AND j.status IN ('queued', 'printing')
  AND NOT (${printableOrderFilesSql}) THEN 'files_unavailable' ELSE j.status END`;
const ownerDocumentNameSql = `CASE WHEN j.status <> 'completed' AND (${printableOrderFilesSql})
  THEN (SELECT d.original_filename FROM documents d WHERE d.job_id = j.id ORDER BY d.id LIMIT 1) END`;
const orderPeriodSql = "j.created_at >= FROM_UNIXTIME(?) AND j.created_at < FROM_UNIXTIME(?)";

function orderBounds({ start, end }: { start: Date; end: Date }) {
  return [start.getTime() / 1000, end.getTime() / 1000];
}

export async function getOwnerDashboardData(shopId: number, period?: string | string[], date?: string | string[]) {
  const now = new Date();
  const range = getDashboardPeriod(period, date, now);
  const today = orderBounds(getDashboardPeriod("day", undefined, now));
  const { start, end } = range;
  const bucketFormat = range.period === "day" ? "%Y-%m-%d %H" : "%Y-%m-%d";
  const [[metricsRows], [recentJobs], [payments]] = await Promise.all([
    db.query<(RowDataPacket & {
      totalOrders: number; awaitingPayment: number; waitingToPrint: number; readyForPickup: number; received: number; collected: number;
    })[]>(`SELECT COUNT(*) AS totalOrders,
        COALESCE(SUM(status = 'awaiting_payment'), 0) AS awaitingPayment,
        COALESCE(SUM(paid_at IS NOT NULL AND status IN ('paid', 'queued') AND (${printableOrderFilesSql})), 0) AS waitingToPrint,
        COALESCE(SUM(status = 'ready_for_pickup'), 0) AS readyForPickup,
        (SELECT COUNT(*) FROM print_jobs j WHERE j.shop_id = ? AND ${orderPeriodSql}) AS received,
        (SELECT COUNT(*) FROM print_jobs WHERE shop_id = ? AND status = 'completed'
          AND completed_at >= ? AND completed_at < ?) AS collected
      FROM print_jobs j WHERE j.shop_id = ? AND ${orderPeriodSql}`,
    [now, shopId, ...orderBounds(range), shopId, start, end, shopId, ...today]),
    db.query<(RowDataPacket & {
      job_code: string; status: string; total_price: string; created_at_seconds: number; document_name: string | null;
    })[]>(`SELECT j.job_code, ${ownerOrderStatusSql} AS status, j.total_price, UNIX_TIMESTAMP(j.created_at) AS created_at_seconds,
        ${ownerDocumentNameSql} AS document_name
      FROM print_jobs j WHERE j.shop_id = ? AND ${orderPeriodSql}
      ORDER BY j.created_at DESC, j.id DESC LIMIT 6`, [now, now, shopId, ...today]),
    db.query<(RowDataPacket & { bucket: string; method: string; amount: string; paymentCount: number })[]>(
      `SELECT DATE_FORMAT(DATE_ADD(p.paid_at, INTERVAL 8 HOUR), ?) AS bucket, p.payment_method AS method,
        SUM(p.amount) AS amount, COUNT(*) AS paymentCount
      FROM payments p JOIN print_jobs j ON p.job_id = j.id
      WHERE j.shop_id = ? AND p.payment_status = 'paid' AND p.paid_at >= ? AND p.paid_at < ?
      GROUP BY bucket, method`, [bucketFormat, shopId, start, end]),
  ]);
  const totals = new Map<string, number>();
  const cash = { amount: 0, count: 0 };
  const qr = { amount: 0, count: 0 };
  for (const payment of payments) {
    const amount = Number(payment.amount);
    totals.set(payment.bucket, (totals.get(payment.bucket) ?? 0) + amount);
    const method = payment.method === "cash" ? cash : qr;
    method.amount += amount;
    method.count += Number(payment.paymentCount);
  }
  return {
    range,
    metrics: metricsRows[0],
    revenue: cash.amount + qr.amount,
    paymentSummary: { cash, qr },
    recentJobs,
    revenueSeries: range.buckets.map((bucket) => ({ ...bucket, revenue: totals.get(bucket.key) ?? 0 })),
  };
}

export async function getOwnerServices(shopId: number) {
  await db.execute(`INSERT INTO shop_services
    (shop_id, service_name, category, description, pricing_type, is_available, is_archived)
    SELECT ?, 'Document Printing', 'printing', 'Basic document printing.', 'per_page', 1, 0
    FROM DUAL WHERE NOT EXISTS (
      SELECT 1 FROM shop_services WHERE shop_id = ? AND service_name = 'Document Printing' AND category = 'printing' AND is_archived = 0
    )`, [shopId, shopId]);
  await db.execute(`INSERT INTO shop_service_prices (service_id, color_mode, price, is_available)
    SELECT ss.id, modes.color_mode, 0.00, 0
    FROM shop_services ss
    CROSS JOIN (SELECT 'black_white' AS color_mode UNION ALL SELECT 'colored' AS color_mode) modes
    WHERE ss.shop_id = ? AND ss.service_name = 'Document Printing' AND ss.category = 'printing'
      AND ss.is_archived = 0
      AND NOT EXISTS (
        SELECT 1 FROM shop_service_prices existing
        WHERE existing.service_id = ss.id AND existing.color_mode = modes.color_mode
      )`, [shopId]);
  const [services] = await db.query<(RowDataPacket & {
    id: number; service_name: string; category: string; description: string | null; pricing_type: string; is_available: number;
  })[]>(`SELECT id, service_name, category, description, pricing_type, is_available
    FROM shop_services WHERE shop_id = ? AND service_name = 'Document Printing' AND category = 'printing' AND is_archived = 0
    ORDER BY id LIMIT 1`, [shopId]);
  const [servicePrices] = await db.query<(RowDataPacket & {
    id: number; service_id: number; color_mode: "black_white" | "colored"; price: string; is_available: number;
  })[]>(`SELECT sp.id, sp.service_id, sp.color_mode, sp.price, sp.is_available
    FROM shop_service_prices sp INNER JOIN shop_services ss ON ss.id = sp.service_id
    WHERE ss.shop_id = ? AND ss.service_name = 'Document Printing' AND ss.is_archived = 0
    ORDER BY sp.id`, [shopId]);
  const pricesByService = new Map<number, typeof servicePrices>();
  for (const price of servicePrices) pricesByService.set(price.service_id, [...(pricesByService.get(price.service_id) ?? []), price]);
  return services.map((service) => ({ ...service, prices: pricesByService.get(service.id) ?? [] }));
}

export async function getOwnerQueue(shopId: number, { includeFiles = true } = {}): Promise<PrintQueueData> {
  const now = new Date();
  const [rows] = await db.query<(RowDataPacket & {
    id: number; job_code: string; status: "printing" | "queued";
    total_price: string; priority: number; paper_size: string | null; color_mode: string;
    copies: number; orientation: string; paper_runs: PaperRun[] | string | null; paper_run_index: number;
    files_available: number;
  })[]>(`SELECT j.id, j.job_code, j.status, j.total_price, (j.print_type = 'priority') AS priority,
      ${currentPaperSql} AS paper_size, p.color_mode, p.copies, p.orientation, p.paper_runs, p.paper_run_index,
      (${printableOrderFilesSql}) AS files_available
    FROM print_jobs j LEFT JOIN print_settings p ON p.job_id = j.id
    WHERE j.shop_id = ? AND j.status IN ('printing', 'queued') AND j.paid_at IS NOT NULL
    ORDER BY CASE WHEN j.status = 'printing' THEN 0 ELSE 1 END, ${paidQueueOrderSql}`, [now, shopId]);

  const files = new Map<number, QueueFile[]>();
  const printableJobIds = includeFiles ? rows.filter((row) => mysqlBoolean(row.files_available)).map((row) => row.id) : [];
  if (printableJobIds.length > 0) {
    const [documents] = await db.query<(RowDataPacket & { id: number; job_id: number; original_filename: string; page_ranges: QueueFile["ranges"] | string | null })[]>(`SELECT d.id, d.job_id, d.original_filename, d.page_ranges
      FROM documents d JOIN print_jobs j ON j.id = d.job_id
      WHERE j.id IN (?) AND j.shop_id = ? AND j.status IN ('queued', 'printing') AND j.paid_at IS NOT NULL
        AND (${printableOrderFilesSql})
      ORDER BY d.id`, [printableJobIds, shopId, now]);
    for (const document of documents) {
      const ranges = typeof document.page_ranges === "string" ? JSON.parse(document.page_ranges) : document.page_ranges;
      const group = files.get(document.job_id) ?? [];
      group.push({ id: document.id, name: document.original_filename, ranges: Array.isArray(ranges) ? ranges : [] });
      files.set(document.job_id, group);
    }
  }

  let printer: PrintQueueData["printer"] = null;
  let monitor: PrintQueueData["monitor"] = "unavailable";
  let printerSelection = false;
  let printerLastSeen = 0;
  const links = new Map<number, string>();
  try {
    const report = await getPrinterMonitor(shopId);
    printer = report.printer;
    printerLastSeen = report.lastSeen;
    printerSelection = report.selectable;
    monitor = printer ? "online" : report.paired ? "offline" : "unpaired";
    if (report.paired) {
      const [assigned] = await db.query<(RowDataPacket & { job_id: number; spool_key: string })[]>(`SELECT l.job_id, l.spool_key
        FROM shop_printer_job_links l JOIN print_jobs j ON j.id = l.job_id
        WHERE l.shop_id = ? AND j.status IN ('queued', 'printing')`, [shopId]);
      for (const link of assigned) links.set(link.job_id, link.spool_key);
    }
  } catch (error) {
    if ((error as { code?: string }).code !== "ER_NO_SUCH_TABLE") throw error;
    printer = null;
    monitor = "unavailable";
  }

  let automation = true;
  let dispatches: (DispatchRow & { driver_completed_ms?: number | null })[] = [];
  try {
    [dispatches] = await db.query<typeof dispatches>(`SELECT d.*
      FROM shop_print_dispatches d JOIN print_jobs j ON j.id = d.job_id
      WHERE d.shop_id = ? AND j.status IN ('queued', 'printing')`, [shopId]);
  } catch (error) {
    if ((error as { code?: string }).code !== "ER_NO_SUCH_TABLE") throw error;
    automation = false;
  }
  const dispatchByJob = new Map(dispatches.map((row) => [row.job_id, row]));

  const assignedKeys = new Set(links.values());
  const jobs = rows.map<QueueJob>((row) => {
    const attempt = dispatchByJob.get(row.id);
    const runs = readPaperRuns(row.paper_runs);
    const currentRun = runs[row.paper_run_index];
    const paperRun = runs.length ? { index: row.paper_run_index, total: runs.length, pages: files.has(row.id) ? currentRun?.pages : undefined } : undefined;
    const windowsJob = paperRun && !attempt ? undefined : printer?.jobs.find((job) => job.key === links.get(row.id))
      ?? printer?.jobs.find((job) => job.orderCode === row.job_code && !assignedKeys.has(job.key)
        && (!job.attemptId || job.attemptId === attempt?.attempt_id));
    const state = attempt && effectivePrintState(attempt);
    const timeoutMessage = state === "failed" ? "The reader stopped before sending this order to Windows."
      : "The reader stopped before confirming whether Windows received this order.";
    const dispatch = attempt && state ? {
      attemptId: attempt.attempt_id,
      state,
      cancellation: attempt.error === canceledBeforeSending || attempt.error === "Print request canceled before sending."
        ? "canceled" as const : attempt.cancellation,
      held: attempt.held_ms === undefined ? undefined : Boolean(attempt.held_ms),
      reprintPages: attempt.reprint_pages,
      error: attempt.error ?? (state === attempt.state ? null : timeoutMessage),
    } : undefined;
    const outputCheck = paperRun ? paperRunCanBeChecked(attempt, printer, printerLastSeen) : dispatch?.cancellation !== "requested"
      && dispatch?.state !== "failed" && dispatch?.state !== "review" && (windowsJob?.status === "Driver reports printed"
      || (dispatch?.state === "submitted" && attempt?.driver_completed_ms === attempt?.updated_ms));
    return {
      id: row.id, job_code: row.job_code, status: row.status,
      totalPrice: Number(row.total_price), priority: Boolean(row.priority), position: null, print: windowsJob ?? null,
      settings: row.paper_size ? { paper: row.paper_size, color: row.color_mode, copies: currentRun?.copies ?? row.copies,
        orientation: currentRun?.orientation ?? row.orientation } : null,
      files: files.get(row.id) ?? [], filesUnavailable: includeFiles ? !files.has(row.id) : !mysqlBoolean(row.files_available),
      dispatch, manualLinked: links.has(row.id), outputCheck, paperRun,
    };
  });
  jobs.sort((a, b) => Number(isActivePrintJob(b)) - Number(isActivePrintJob(a)));
  const blocked = jobs.find((job) => {
    const attempt = dispatchByJob.get(job.id);
    return attempt && blocksAutoPrint(attempt);
  });
  const queue = visibleQueueJobs(jobs, blocked);
  const printAutomation = automation ? await readPrintAutomation(shopId) : undefined;
  const waiting = queue.filter(isWaitingPrintJob);
  const batch = printAutomation?.enabled ? planPrintBatch(waiting.flatMap((job) =>
    job.settings ? [{ id: job.id, priority: job.priority, ...job.settings }] : [],
  ), printAutomation.batchIds) : waiting[0]?.settings ? [{ id: waiting[0].id, ...waiting[0].settings }] : [];
  const plannedIds = batch.map((job) => job.id);
  const orderIds = [...plannedIds, ...waiting.filter((job) => !plannedIds.includes(job.id)).map((job) => job.id)];
  const positions = new Map(orderIds.map((id, index) => [id, index + 1]));
  for (const job of waiting) job.position = positions.get(job.id) ?? null;
  const activeBatch = batch.length ? {
    paper: batch[0].paper,
    jobIds: plannedIds,
    changePaper: printAutomation ? paperChangeNeeded(printAutomation.loadedPaper, batch[0].paper) : null,
  } : undefined;
  const test = includeFiles && monitor !== "unavailable" ? await readPrinterTest(shopId) : undefined;
  const printerTest = test ? { state: printerTestStatus(test), error: test.error } : test;
  return { queue, canceled: includeFiles ? canceledPrints(jobs) : undefined, printer, monitor, automation, autoPrint: printAutomation?.enabled, autoBlocker: blocked?.job_code ?? null,
    loadedPaper: printAutomation?.loadedPaper, awaitingSpooler: awaitingSpoolerUpdate(test ? [...dispatches, test] : dispatches, printerLastSeen),
    printerTest, activeBatch, printerSelection };
}

export async function getOwnerOrders(shopId: number, query: Record<string, string | string[] | undefined>) {
  await cleanupExpiredDocuments();
  const now = new Date();
  const history = query.view === "history";
  const day = getDashboardPeriod("day", history ? query.date : undefined, now);
  const date = history && !day.isCurrent ? day.date : "";
  const search = history && typeof query.q === "string" ? query.q.trim().slice(0, 32) : "";
  const page = typeof query.page === "string" && /^[1-9]\d{0,6}$/.test(query.page) ? Number(query.page) : 1;
  const pageSize = 25;
  // created_at is a MySQL timestamp. Use the same Manila boundaries as dashboard receipts.
  const range = history && !date ? "j.created_at < FROM_UNIXTIME(?)" : orderPeriodSql;
  const dates = history && !date ? [day.start.getTime() / 1000] : orderBounds(day);
  const [rows] = await db.query<(RowDataPacket & {
    id: number; job_code: string; status: string;
    total_price: string; created_seconds: number; paid_at: Date | null; expires_at: Date | null;
    document_name: string | null; payment_status: string | null; mixedPaper: number;
  })[]>(`SELECT j.id, j.job_code, ${ownerOrderStatusSql} AS status, j.total_price,
    UNIX_TIMESTAMP(j.created_at) AS created_seconds, j.paid_at, j.expires_at,
      EXISTS(SELECT 1 FROM print_settings p WHERE p.job_id = j.id AND p.paper_runs IS NOT NULL) AS mixedPaper,
      ${ownerDocumentNameSql} AS document_name,
      (SELECT p.payment_status FROM payments p WHERE p.job_id = j.id ORDER BY p.id LIMIT 1) AS payment_status
    FROM print_jobs j
    WHERE j.shop_id = ? AND ${range} ${search ? "AND LOCATE(UPPER(?), j.job_code) > 0" : ""}
    ORDER BY j.created_at DESC, j.id DESC
    LIMIT ? OFFSET ?`, [now, now, shopId, ...dates, ...(search ? [search] : []), pageSize + 1, (page - 1) * pageSize]);
  const hasNext = rows.length > pageSize;
  if (hasNext) rows.pop();
  const retainedOrderIds = rows.filter((row) => row.paid_at && row.status === "ready_for_pickup" && row.document_name).map((row) => row.id);
  const retainedFiles = new Map<number, { id: number; name: string }[]>();
  if (retainedOrderIds.length) {
    const [files] = await db.query<(RowDataPacket & { id: number; job_id: number; original_filename: string })[]>(`SELECT id, job_id, original_filename
      FROM documents WHERE job_id IN (?) AND deleted_at IS NULL AND (expires_at IS NULL OR expires_at > ?)
      ORDER BY id`, [retainedOrderIds, now]);
    for (const file of files) {
      const group = retainedFiles.get(file.job_id) ?? [];
      group.push({ id: file.id, name: file.original_filename });
      retainedFiles.set(file.job_id, group);
    }
  }
  return {
    history, date, search, page, hasNext, today: day.today,
    yesterday: getDashboardPeriod("day", undefined, now).previousDate,
    orders: rows.map((row) => ({
      id: row.id, job_code: row.job_code, status: row.status, mixedPaper: row.mixedPaper,
      created_at: new Date(row.created_seconds * 1000).toISOString(),
      expires_at: row.expires_at?.toISOString() ?? null,
      payment_status: row.payment_status, document_name: row.document_name,
      totalPrice: Number(row.total_price),
      retainedFiles: retainedFiles.get(row.id) ?? [],
    })),
  };
}
