"use client";

import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { ChevronDown, Download, Monitor, Printer } from "lucide-react";
import { Button } from "@/components/ui/button";
import ReprintPagesForm from "@/components/reprint-pages-form";
import { paperChangeNeeded, printerCanAccept, supportsPaper } from "@/lib/print-batch";
import { formatPages, pageNumbers, printColorLabels, printColors, type PrintColorMode } from "@/lib/print-colors";
import { canCancelPrint, counterQueueHandoff, isActivePrintJob, isWaitingPrintJob, queueOrderSelection, type CounterOrder, type PrintQueueData, type QueueJob, type QueueSelection, type WindowsJob } from "@/lib/print-queue";
import QueuePreview from "./queue-preview";
import ReaderSetup from "./reader-setup";

const currency = new Intl.NumberFormat("en-PH", { style: "currency", currency: "PHP" });
const dispatchLabels = { requested: "Waiting for printer", preparing: "Getting ready", sending: "Sending to printer", submitted: "Sent to printer", failed: "Could not print", review: "Check prints" };
const printerFixes: Record<string, string> = {
  "Out of paper": "Load paper to continue printing.",
  "Paper jam": "Clear the paper jam, then resume on the printer.",
  Offline: "Check that the printer is on and connected.",
  Paused: "Resume the printer in Windows.",
  "Needs attention": "Check the message on the printer.",
  "Status unavailable": "Check that the printer is on and connected.",
};

function printJobStatus(status: string) {
  if (status === "Spooling") return "Getting ready";
  if (status === "Driver reports printed") return "Check prints";
  return status;
}

function rowStatus(job: QueueJob) {
  if (job.dispatch?.cancellation === "requested") return "Canceling…";
  if (job.dispatch?.cancellation === "canceled") return "Print canceled";
  if (job.dispatch?.cancellation === "unconfirmed") return "Check cancellation";
  if (job.outputCheck) return "Check prints";
  if (job.dispatch?.held && !job.print) return "On hold";
  return job.print ? printJobStatus(job.print.status) : job.dispatch ? dispatchLabels[job.dispatch.state] : isActivePrintJob(job) ? "Printing" : "Waiting";
}

async function requestDispatch(jobId: number, command: "next" | "retry" | "hold", checkedOutput = false,
  confirmedRun?: { paperRunIndex?: number; loadedPaper?: string; printerName?: string; readerRunId?: string }) {
  const response = await fetch("/api/owner/queue/dispatch", { method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ jobId, command, checkedOutput, ...confirmedRun }) });
  if (!response.ok) throw new Error((await response.json().catch(() => null))?.error ?? "Could not request printing.");
}

function QueueLine({ id, marker, title, description, status, print, current = false, next = false, selected = false, fromScanner = false, onSelect, cancel, children }: {
  id?: string;
  marker: string;
  title: string;
  description?: string;
  status: string;
  print?: WindowsJob | null;
  current?: boolean;
  next?: boolean;
  selected?: boolean;
  fromScanner?: boolean;
  onSelect?: () => void;
  cancel?: { orderCode: string; busy: boolean; onClick: () => void };
  children?: ReactNode;
}) {
  const printed = print?.pagesPrinted ?? null;
  const total = print?.totalPages ?? null;
  const pages = printed === null ? null : total === null ? `${printed} pages printed` : `${printed} of ${total} printed · ${Math.max(0, total - printed)} left`;
  const content = <>
    <span className="print-lane-position">{marker}</span>
    <span className="print-lane-name"><strong id={id ? `${id}-title` : undefined} title={title}>{title}</strong>{description && <small>{description}</small>}</span>
    <span className="print-lane-status">{status && <strong>{status}</strong>}{pages && <small>{pages}</small>}</span>
    {onSelect && <ChevronDown className="print-lane-chevron" size={18} aria-hidden="true" />}
  </>;

  return <li id={id} className="print-lane-row" aria-current={current ? "true" : undefined} data-next={next || undefined}
    data-selected={selected || undefined} data-from-scanner={fromScanner || undefined}>
    {current && total !== null && total > 0 && (
      <span className="print-lane-progress-fill" aria-hidden="true" style={{ width: `${Math.min(100, (printed ?? 0) / total * 100)}%` }} />
    )}
    {onSelect ? <button
      type="button"
      className="print-lane-summary"
      aria-expanded={selected}
      aria-controls={selected ? "print-order-details" : undefined}
      onClick={onSelect}
    >{content}</button> : <div className="print-lane-summary">{content}</div>}
    {cancel && <Button className="print-lane-cancel" type="button" variant="outline" disabled={cancel.busy}
      aria-label={`Cancel print for ${cancel.orderCode}`} onClick={cancel.onClick}>Cancel print</Button>}
    {children}
  </li>;
}

function QueueOrderDetails({ job, counter, available, printer, canPrint, onChange }: { job: QueueJob; counter: boolean; available: WindowsJob[]; printer: PrintQueueData["printer"]; canPrint: boolean; onChange: () => void }) {
  const [spoolKey, setSpoolKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [checkedOutput, setCheckedOutput] = useState(false);
  const settings = job.settings;
  const colorLabel = settings && (printColorLabels[settings.color as PrintColorMode] ?? settings.color);
  const dispatch = job.dispatch;
  const retry = !job.filesUnavailable && !job.print && dispatch && ["failed", "review", "submitted"].includes(dispatch.state) ? dispatch : undefined;
  const retryRequiresCheck = dispatch?.state !== "failed" || Boolean(job.paperRun);
  const canHold = dispatch?.state === "review" && dispatch.cancellation !== "requested" && dispatch.cancellation !== "canceled"
    && dispatch.held === false && !job.print;
  const canReprint = !job.paperRun && !job.print && job.files.some((file) => file.ranges.length > 0) && (job.manualLinked || retry);
  const canLink = !job.filesUnavailable && !job.paperRun && available.length > 0;
  const hasPrintOptions = retry || canHold || canReprint || canLink || job.print || dispatch?.error;
  const retryOnly = retry && !canHold && !canReprint && !canLink && !dispatch?.error;
  const advanceRun = job.paperRun && job.paperRun.index + 1 < job.paperRun.total;
  const canCheckOutput = !job.filesUnavailable || job.status === "printing" || job.manualLinked || job.outputCheck || Boolean(job.print);

  async function update(action: "link" | "ready" | "retry" | "hold") {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      if (action === "retry" || action === "hold") {
        const confirmedRun = action === "retry" && checkedOutput && job.paperRun && settings
          ? { paperRunIndex: job.paperRun.index, loadedPaper: settings.paper, printerName: printer?.name, readerRunId: printer?.readerRunId }
          : undefined;
        await requestDispatch(job.id, action, checkedOutput, confirmedRun);
      } else {
        const response = await fetch("/api/owner/queue/action", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action, jobId: job.id, spoolKey, paperRunIndex: job.paperRun?.index }),
        });
        const body = await response.json().catch(() => null);
        if (!response.ok) throw new Error(body?.error ?? "Could not update the print queue.");
      }
      setSpoolKey("");
      setCheckedOutput(false);
      onChange();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Could not update the print queue.");
    } finally {
      setBusy(false);
    }
  }

  return <div className="print-lane-details">
    {job.print && printerFixes[job.print.status] && <p role="status">{printerFixes[job.print.status]}</p>}
    {dispatch?.cancellation === "requested" && <p role="status">Waiting for Windows to confirm the cancellation.</p>}
    {(dispatch?.cancellation === "canceled" || dispatch?.cancellation === "unconfirmed") && <p role="status">{dispatch.error}</p>}
    {job.filesUnavailable && <p>The files are no longer available. Check the printed pages before confirming output.</p>}
    {canCheckOutput && (!job.paperRun || job.outputCheck) && <Button className="print-lane-ready" type="button" variant={job.outputCheck ? "default" : "outline"} data-output-check={job.outputCheck || undefined}
      disabled={busy || dispatch?.cancellation === "requested" || (dispatch !== undefined && ["requested", "preparing", "sending"].includes(dispatch.state))} onClick={() => void update("ready")}>
      {advanceRun ? `Confirm ${settings?.paper} pages` : "Mark prints ready"}
    </Button>}
    {error && <p className="scanner-error" role="alert">{error}</p>}
    <div className="print-lane-disclosures">
      {job.files.length > 0 && <details>
        <summary>Files &amp; settings <ChevronDown size={16} aria-hidden="true" /></summary>
        <div className="print-lane-disclosure-body">
          {settings && <p>{settings.paper} · {colorLabel} · {settings.orientation} · {settings.copies} {settings.copies === 1 ? "copy" : "copies"}</p>}
          {!counter && <p>Paid {currency.format(job.totalPrice)}</p>}
          <ul className="print-lane-files">{job.files.map((file, index) => <li key={file.id}>
            <a className="print-lane-download" href={`/api/owner/queue/file?id=${file.id}`} download><Download size={15} aria-hidden="true" />{counter ? `File ${index + 1}` : file.name}</a>
            {file.ranges.length > 0 && <span>{settings?.color === "mixed"
              ? printColors.flatMap((mode) => {
                const ranges = file.ranges.filter((range) => range.color === mode);
                return ranges.length ? [`${printColorLabels[mode]}: ${formatPages(pageNumbers(ranges))}`] : [];
              }).join(" · ")
              : `Pages ${formatPages(pageNumbers(file.ranges))}`}</span>}
          </li>)}</ul>
        </div>
      </details>}
      {hasPrintOptions && <details>
        <summary>{retryOnly ? "Retry print" : "Print options"} <ChevronDown size={16} aria-hidden="true" /></summary>
        <div className="print-lane-disclosure-body">
          {job.print && <p>Windows job #{job.print.spoolId}</p>}
          {dispatch?.error && dispatch.cancellation !== "canceled" && dispatch.cancellation !== "unconfirmed" && <p>{dispatch.error}</p>}
          {retry && <div className="print-retry">
            {retryRequiresCheck && <label><input type="checkbox" checked={checkedOutput} onChange={(event) => setCheckedOutput(event.target.checked)} /> {job.paperRun
              ? `I checked the prints and loaded ${settings?.paper} paper.`
              : "I checked the prints and Windows queue. This order still needs printing."}</label>}
            <Button type="button" variant="outline" disabled={busy || (retryRequiresCheck && !checkedOutput) || !canPrint} onClick={() => void update("retry")}>
              {job.paperRun ? "Retry run" : retry.reprintPages ? `Retry pages ${formatPages(retry.reprintPages)}` : "Print again"}
            </Button>
          </div>}
          {canHold && <Button type="button" variant="outline" disabled={busy} onClick={() => void update("hold")}>Put on hold</Button>}
          {canReprint && <ReprintPagesForm jobId={job.id} paper={settings?.paper} disabled={busy || !canPrint} onChange={onChange} />}
          {canLink && <div className="print-lane-actions">
            <label className="scanner-field">Link a Windows job
              <select value={spoolKey} disabled={busy} onChange={(event) => setSpoolKey(event.target.value)}>
                <option value="">Choose a print job</option>
                {available.map((item) => <option key={item.key} value={item.key}>#{item.spoolId} {item.orderCode ?? ""} · {printJobStatus(item.status)}</option>)}
              </select>
            </label>
            <Button type="button" variant="outline" disabled={busy || !available.some((item) => item.key === spoolKey)} onClick={() => void update("link")}>Link to this order</Button>
          </div>}
        </div>
      </details>}
    </div>
  </div>;
}

export default function QueueList({ initialQueue, refreshKey = 0, counter = false, pendingOrder = null, paidOrderCode = "" }: {
  initialQueue: PrintQueueData;
  refreshKey?: number;
  counter?: boolean;
  pendingOrder?: CounterOrder | null;
  paidOrderCode?: string;
}) {
  const [data, setData] = useState(initialQueue);
  const [syncedRefreshKey, setSyncedRefreshKey] = useState(0);
  const [revision, setRevision] = useState(0);
  const [error, setError] = useState("");
  const [starting, setStarting] = useState(false);
  const [savingAuto, setSavingAuto] = useState(false);
  const [autoError, setAutoError] = useState("");
  const [printError, setPrintError] = useState("");
  const [canceling, setCanceling] = useState(false);
  const [showCanceled, setShowCanceled] = useState(false);
  const [cancelMessage, setCancelMessage] = useState("");
  const [sendingTest, setSendingTest] = useState(false);
  const [testError, setTestError] = useState("");
  const [savingPaper, setSavingPaper] = useState(false);
  const [selection, setSelection] = useState<QueueSelection | null>(null);
  const list = useRef<HTMLOListElement>(null);
  const previousPositions = useRef(new Map<HTMLElement, number>());
  const previousNow = useRef<HTMLElement | null>(null);
  const details = useRef<HTMLElement>(null);
  const refreshSoon = () => setRevision((value) => value + 1);
  const { orderCode: selectedCode, focus: focusSelection } = queueOrderSelection(selection, paidOrderCode, refreshKey);
  const canceled = data.canceled ?? [];
  const orders = [...data.queue, ...canceled];
  const selectedJobId = (showCanceled ? orders : data.queue).find((job) => job.job_code === selectedCode)?.id;
  const handoff = counterQueueHandoff(orders, pendingOrder, paidOrderCode, syncedRefreshKey !== refreshKey);

  function openOrder(code: string) {
    setSelection({ orderCode: code, revision: refreshKey });
  }

  function closeOrder(code: string) {
    setSelection({ orderCode: null, revision: refreshKey });
    if (window.location.hash === `#print-order-${code}`) {
      const url = new URL(window.location.href);
      url.hash = "";
      window.history.replaceState(window.history.state, "", url);
    }
  }

  const openLinkedOrder = useEffectEvent((code: string) => {
    setShowCanceled(canceled.some((job) => job.job_code === code));
    openOrder(code);
  });

  useEffect(() => {
    const prefix = "#print-order-";
    function followOrderLink() {
      const hash = window.location.hash;
      if (hash.startsWith(prefix)) openLinkedOrder(hash.slice(prefix.length));
    }
    const frame = !paidOrderCode ? window.requestAnimationFrame(followOrderLink) : undefined;
    window.addEventListener("hashchange", followOrderLink);
    return () => {
      if (frame !== undefined) window.cancelAnimationFrame(frame);
      window.removeEventListener("hashchange", followOrderLink);
    };
  }, [paidOrderCode, refreshKey]);

  useEffect(() => {
    if (focusSelection && selectedJobId !== undefined) details.current?.focus();
  }, [focusSelection, selectedJobId]);

  useLayoutEffect(() => {
    const queue = list.current;
    const positions = new Map<HTMLElement, number>();
    const now = queue?.querySelector<HTMLElement>(':scope > [aria-current="true"]') ?? null;
    const promoted = now !== null && now !== previousNow.current && previousPositions.current.has(now);
    const previousFirst = previousPositions.current.keys().next().value;
    const shouldMove = queue?.scrollTop === 0 && !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    for (const row of Array.from(queue?.children ?? [])) {
      if (!(row instanceof HTMLElement)) continue;
      const top = row.offsetTop;
      positions.set(row, top);
      const previousTop = previousPositions.current.get(row);
      if (!shouldMove || previousTop === undefined) continue;
      const distance = previousTop - top;
      if (promoted && row === now) {
        row.animate(
          [{ transform: `translateY(${distance || 14}px)` }, { transform: "translateY(0)" }],
          { delay: 80, duration: 440, easing: "cubic-bezier(.2, .7, .25, 1)", fill: "backwards" },
        );
      } else if (promoted && row === previousFirst && distance < 0) {
        // Clear the top row before the new job slides through its space.
        const start = `translateY(${distance}px)`;
        row.animate([
          { transform: start, opacity: 1 },
          { transform: start, opacity: 0, offset: .15 },
          { transform: "translateY(0)", opacity: 0, offset: .65 },
          { transform: "translateY(0)", opacity: 1 },
        ], { duration: 520 });
      } else if (distance) {
        row.animate(
          [{ transform: `translateY(${distance}px)` }, { transform: "translateY(0)" }],
          { duration: 260, easing: "cubic-bezier(.2, .75, .25, 1)" },
        );
      }
    }
    previousPositions.current = positions;
    previousNow.current = now;
  });

  useEffect(() => {
    const controller = new AbortController();
    let refreshing = false;
    async function refresh() {
      if (refreshing) return;
      refreshing = true;
      try {
        const response = await fetch("/api/owner/queue", { cache: "no-store", signal: controller.signal });
        const body = await response.json();
        if (!response.ok) throw new Error(body.error ?? "Could not refresh the queue.");
        if (controller.signal.aborted) return;
        setData(body as PrintQueueData);
        setSyncedRefreshKey(refreshKey);
        setError("");
      } catch (failure) {
        if (!controller.signal.aborted) setError(failure instanceof Error ? failure.message : "Could not refresh the queue.");
      } finally {
        refreshing = false;
      }
    }
    void refresh();
    const timer = window.setInterval(() => void refresh(), 3_000);
    return () => {
      controller.abort();
      window.clearInterval(timer);
    };
  }, [refreshKey, revision]);

  const checks = data.queue.filter((job) => job.outputCheck);
  const current = data.queue.filter((job) => !job.outputCheck && isActivePrintJob(job));
  const waiting = data.queue.filter(isWaitingPrintJob).sort((a, b) => (a.position ?? 0) - (b.position ?? 0));
  const otherOrders = data.queue.filter((job) => !job.outputCheck && !isActivePrintJob(job) && !isWaitingPrintJob(job));
  const assigned = new Set(orders.map((job) => job.print?.key));
  const unlinked = data.printer?.jobs.filter((job) => job.status !== "Canceled" && !assigned.has(job.key)) ?? [];
  const printerLabel = data.printer?.switchingTo ? "Changing printer"
    : data.printer?.status === "No issue reported" ? (counter ? "Printer ready" : "Ready to print")
    : data.printer?.status === "Status unavailable" ? "Check printer"
    : data.printer?.status ?? (data.monitor === "unpaired" ? "No printer connected" : "Printer unavailable");

  const activeRows = [...current, ...unlinked.filter((job) => job.status !== "Waiting")];
  const currentRow = activeRows.find((job) => {
    const print = "spoolId" in job ? job : job.print;
    return print?.status === "Printing" || print?.status === "Spooling";
  }) ?? current.find((job) => job.dispatch?.state === "preparing" || job.dispatch?.state === "sending") ?? activeRows[0];
  const rows = [
    ...(currentRow ? [currentRow, ...activeRows.filter((job) => job !== currentRow)] : []),
    ...checks,
    ...waiting,
    ...otherOrders,
    ...unlinked.filter((job) => job.status === "Waiting"),
  ];
  const next = waiting[0];
  const testState = data.printerTest?.state;
  const busyTest = testState === "requested" || testState === "preparing" || testState === "sending";
  const requested = data.queue.find((job) => job.dispatch?.state === "requested" && !job.filesUnavailable);
  const target = requested ?? next;
  const idle = Boolean(!error && data.automation && printerCanAccept(data.printer) && !data.awaitingSpooler
    && !data.queue.some((job) => job.dispatch && (job.dispatch.cancellation === "requested" || ["preparing", "sending"].includes(job.dispatch.state)))
    && !busyTest && !sendingTest && !canceling);
  const canPrint = idle && !requested;
  const mixedBlocked = target?.settings?.color === "mixed" && !data.printer?.mixedColor;
  const unsupported = data.printer && target?.settings && !supportsPaper(data.printer, target.settings.paper);
  const changePaper = requested && data.loadedPaper !== undefined
    ? paperChangeNeeded(data.loadedPaper, requested.settings?.paper) : data.activeBatch?.changePaper;
  const blockedOrder = !requested && data.autoPrint ? data.autoBlocker : null;
  const printNote = data.printer ? printerFixes[data.printer.status] : null;
  const setupNote = !data.automation || data.monitor === "unavailable" ? "Printing from QPrint is unavailable. You can still open an order and download its files."
    : data.monitor === "unpaired" ? "Connect a printer to start printing from QPrint."
    : data.monitor === "offline" ? "Check that the shop computer and printer are on. Printing can resume once they reconnect."
    : !data.printer?.canPrint || (data.autoPrint && !data.printer.mixedColor) || mixedBlocked
      ? "The printer connection needs an update. You can still open an order and download its files."
      : unsupported ? `${data.printer.name} does not support ${target.settings?.paper} paper. Choose a compatible printer.` : null;

  async function printNext() {
    if (!next || starting || !canPrint || setupNote || data.autoPrint) return;
    setStarting(true);
    setPrintError("");
    try {
      await requestDispatch(next.id, "next", false, {
        printerName: data.printer?.name, readerRunId: data.printer?.readerRunId, loadedPaper: changePaper ?? undefined,
      });
      refreshSoon();
    }
    catch (failure) { setPrintError(failure instanceof Error ? failure.message : "Could not request printing."); }
    finally { setStarting(false); }
  }

  async function cancelPrint(job: QueueJob) {
    const attempt = job.dispatch;
    if (!attempt || canceling) return;
    setCanceling(true);
    setPrintError("");
    setCancelMessage("");
    try {
      const response = await fetch("/api/owner/queue/dispatch", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ jobId: job.id, attemptId: attempt.attemptId, command: "cancel" }),
      });
      const body = await response.json().catch(() => null);
      if (!response.ok) throw new Error(body?.error ?? "Could not cancel the print.");
      setShowCanceled(false);
      setCancelMessage(body?.cancellation === "canceled" ? `Print canceled for ${job.job_code}.` : `Cancellation requested for ${job.job_code}.`);
    } catch (failure) {
      setPrintError(failure instanceof Error ? failure.message : "Could not cancel the print.");
    } finally {
      setCanceling(false);
      refreshSoon();
    }
  }

  async function updatePaper(command: "paper" | "clear-paper") {
    if (savingPaper || !idle || (command === "paper" && (!changePaper || !target))) return;
    setSavingPaper(true);
    setPrintError("");
    try {
      const response = await fetch("/api/owner/queue/dispatch", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ command, paper: command === "paper" ? changePaper : data.loadedPaper, jobId: target?.id, attemptId: requested?.dispatch?.attemptId,
          printerName: data.printer?.name, readerRunId: data.printer?.readerRunId }),
      });
      if (!response.ok) throw new Error((await response.json().catch(() => null))?.error ?? "Could not update the paper size.");
      refreshSoon();
    } catch (failure) {
      setPrintError(failure instanceof Error ? failure.message : "Could not update the paper size.");
    } finally {
      setSavingPaper(false);
    }
  }

  async function changeAutoPrint() {
    if (savingAuto || data.autoPrint === undefined) return;
    const enabled = !data.autoPrint;
    setSavingAuto(true);
    setAutoError("");
    try {
      const response = await fetch("/api/owner/queue/dispatch", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ command: "auto", enabled }),
      });
      if (!response.ok) throw new Error((await response.json().catch(() => null))?.error ?? "Could not save auto-print.");
      setData((current) => ({ ...current, autoPrint: enabled }));
      refreshSoon();
    } catch (failure) {
      setAutoError(failure instanceof Error ? failure.message : "Could not save auto-print.");
    } finally {
      setSavingAuto(false);
    }
  }

  async function sendTestPage() {
    if (sendingTest || !canPrint) return;
    setSendingTest(true);
    setTestError("");
    try {
      const response = await fetch("/api/owner/queue/dispatch", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ command: "test" }),
      });
      if (!response.ok) throw new Error((await response.json().catch(() => null))?.error ?? "Could not send a test page.");
      setData((current) => ({ ...current, printerTest: { state: "requested", error: null } }));
      refreshSoon();
    } catch (failure) {
      setTestError(failure instanceof Error ? failure.message : "Could not send a test page.");
    } finally {
      setSendingTest(false);
    }
  }

  function renderRow(job: QueueJob | WindowsJob) {
    const isCurrent = job === currentRow;
    if ("spoolId" in job) return <QueueLine key={job.key} marker={isCurrent ? "Now" : ""} title="Other print job" status={printJobStatus(job.status)} print={job} current={isCurrent} />;
    const selected = selectedCode === job.job_code;
    const rowId = `print-order-${job.job_code}`;
    const confirmingRun = selected && job.dispatch?.cancellation !== "canceled" && job.outputCheck && job.paperRun && job.paperRun.index + 1 < job.paperRun.total;
    return <QueueLine
      key={job.id}
      id={rowId}
      marker={isCurrent ? "Now" : job.position?.toString() ?? ""}
      title={job.job_code}
      description={[
        job.priority ? "Priority" : null,
        job.settings?.paper,
        job.paperRun ? `Run ${job.paperRun.index + 1} of ${job.paperRun.total}` : null,
        job.files.length > 1 ? `${job.files.length} files` : !counter ? job.files[0]?.name : null,
      ].filter(Boolean).join(" · ") || undefined}
      status={confirmingRun ? "" : job === next ? "Up next" : rowStatus(job)}
      print={job.print}
      current={isCurrent}
      next={job === next}
      selected={selected}
      fromScanner={paidOrderCode === job.job_code}
      onSelect={() => selected ? closeOrder(job.job_code) : openOrder(job.job_code)}
      cancel={job.dispatch && canCancelPrint(job.dispatch, data.printer)
        ? { orderCode: job.job_code, busy: canceling, onClick: () => void cancelPrint(job) } : undefined}
    >
      {selected && <section ref={details} tabIndex={-1} id="print-order-details" className="print-lane-selection" aria-labelledby={`${rowId}-title`}>
        <QueuePreview key={`${job.paperRun?.index}:${job.dispatch?.reprintPages?.join(",")}`} job={job} counter={counter} />
        <QueueOrderDetails job={job} counter={counter} available={unlinked} printer={data.printer}
          canPrint={canPrint && (job.settings?.color !== "mixed" || Boolean(data.printer?.mixedColor))} onChange={refreshSoon} />
      </section>}
    </QueueLine>;
  }

  return <section id="paid-print-queue" className="queue-panel print-lane" aria-label="Printing queue">
    <div className="print-lane-heading">
      <div>
        {counter && <h2>Printing queue</h2>}
        <div className="print-lane-printer" title={counter ? data.printer?.name : undefined}>
          <Printer size={17} aria-hidden="true" />
          <span>{!counter && data.printer?.name && <strong>{data.printer.name}</strong>}{printerLabel}
            {data.loadedPaper && data.printer && !data.printer.switchingTo && ` · ${data.loadedPaper} confirmed`}
            {counter && data.autoPrint && " · Auto-print on"}
          </span>
          {data.loadedPaper && canPrint && !changePaper && <button className="print-reset-paper" type="button"
            disabled={savingPaper || starting} onClick={() => void updatePaper("clear-paper")}>Reset paper</button>}
        </div>
      </div>
      {(!counter || next || starting) && <div className="print-next">
        {(!counter || next) && <span>{waiting.length} waiting</span>}
        {!counter && data.autoPrint !== undefined && <Button type="button" variant="outline" role="switch" aria-checked={data.autoPrint} disabled={savingAuto || Boolean(error)} onClick={() => void changeAutoPrint()}>
          Auto-print paid orders
          <span className="print-auto-value" aria-hidden="true">{data.autoPrint ? "On" : "Off"}</span>
        </Button>}
        {!data.autoPrint && !requested && !changePaper && <Button className="print-next-button" type="button" disabled={starting || savingAuto || savingPaper || !canPrint || !next || Boolean(setupNote)} onClick={() => void printNext()}><Printer size={17} aria-hidden="true" />{starting ? "Sending…" : "Print next"}</Button>}
      </div>}
    </div>
    {blockedOrder && <div className="print-auto-controls">
      <p role="status">Automatic printing is paused. Check the printed pages for order {blockedOrder}.</p>
      <Button type="button" variant="outline" onClick={() => openOrder(blockedOrder)}>Open order</Button>
    </div>}
    {autoError && <p className="scanner-error" role="alert">{autoError}</p>}
    {changePaper && target && !blockedOrder && !setupNote && idle && <div className="print-auto-controls">
      <p role="status">Load <strong>{changePaper}</strong> paper in {data.printer?.name} for {target.job_code}.</p>
      <Button type="button" disabled={starting || savingPaper || savingAuto} onClick={() => void (data.autoPrint || requested ? updatePaper("paper") : printNext())}>
        {savingPaper || starting ? "Saving…" : `${changePaper} loaded · Print`}
      </Button>
    </div>}
    {setupNote && <p className="print-lane-note">{setupNote}</p>}
    {printNote && <p className="print-lane-note">{printNote}</p>}
    {printError && <p className="scanner-error" role="alert">{printError}</p>}
    <span className="sr-only" role="status">{cancelMessage}</span>
    {error && <p className="inline-error" role="alert">{error} The list may be out of date.</p>}
    {handoff && <div className="print-lane-handoff" id={`print-order-${handoff.jobCode}`}>
      <div>
        <strong>{handoff.jobCode}</strong>
        {handoff.state === "awaiting-payment" && <span>
          {handoff.priority ? "Priority · " : ""}Awaiting payment{handoff.total !== null ? ` · ${currency.format(Number(handoff.total))}` : ""}
        </span>}
        {handoff.state === "updating" && <span role="status">Paid · Updating queue…</span>}
        {handoff.state === "left-queue" && <span>This order has left the printing queue.</span>}
      </div>
    </div>}
    {rows.length > 0 ? <ol ref={list} className="print-lane-list">
      {rows.map(renderRow)}
    </ol> : <p className="print-lane-empty">No active print jobs.</p>}
    {canceled.length > 0 && <>
      <button type="button" className="counter-display-link canceled-prints-toggle" aria-expanded={showCanceled}
        aria-controls="canceled-prints" onClick={() => setShowCanceled(!showCanceled)}>
        Canceled prints ({canceled.length}) <ChevronDown size={16} aria-hidden="true" />
      </button>
      <ol id="canceled-prints" className="print-lane-list" aria-label="Canceled prints" hidden={!showCanceled}>
        {showCanceled && canceled.map(renderRow)}
      </ol>
    </>}
    <Link href="/owner/queue/display" className="counter-display-link" target="_blank" rel="noopener noreferrer">
      <Monitor size={16} aria-hidden="true" /> Counter display
    </Link>
    {!counter && <ReaderSetup monitor={data.monitor} printer={data.printer} selectable={data.printerSelection} onChange={refreshSoon}>
      {(data.autoPrint !== undefined || (data.printerTest !== undefined && data.printer?.canTestPrint)) && <div className="printer-settings-grid">
        {data.autoPrint !== undefined && <p>Auto-print uses the last size you confirmed. Select Reset paper before changing the tray yourself.</p>}
        {data.printerTest !== undefined && data.printer?.canTestPrint && <Button type="button" variant="outline" disabled={!canPrint} onClick={() => void sendTestPage()}>
          {busyTest || sendingTest ? "Sending test page…" : "Print A4 test page"}
        </Button>}
        {testState === "submitted" && <p role="status">Test page sent. Check the printer for the page.</p>}
        {(testState === "failed" || testState === "review") && <p className="scanner-error" role="status">Check the printer and the printed pages before trying the test again.</p>}
        {testError && <p className="scanner-error" role="alert">{testError}</p>}
      </div>}
    </ReaderSetup>}
  </section>;
}
