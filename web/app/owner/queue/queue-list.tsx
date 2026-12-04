"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import Link from "next/link";
import { ChevronDown, Download, Printer, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import ReprintPagesForm from "@/components/reprint-pages-form";
import { formatPages, pageNumbers, printColorLabels, printColors, type PrintColorMode } from "@/lib/print-colors";
import { isActivePrintJob, isWaitingPrintJob, type PrintQueueData, type QueueJob, type WindowsJob } from "@/lib/print-queue";
import ReaderSetup from "./reader-setup";

const currency = new Intl.NumberFormat("en-PH", { style: "currency", currency: "PHP" });
const dispatchLabels = { requested: "Waiting for printer", preparing: "Getting ready", sending: "Sending to printer", submitted: "Sent to printer", failed: "Could not print", review: "Check printed pages" };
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
  if (status === "Driver reports printed") return "Check printed pages";
  return status;
}

function rowStatus(job: QueueJob) {
  if (job.outputCheck) return "Check printed pages";
  if (job.dispatch?.held && !job.print) return "On hold";
  return job.print ? printJobStatus(job.print.status) : job.dispatch ? dispatchLabels[job.dispatch.state] : isActivePrintJob(job) ? "Printing" : "Waiting";
}

async function requestDispatch(jobId: number, command: "next" | "retry" | "cancel" | "hold", checkedOutput = false,
  confirmedRun?: { paperRunIndex: number; loadedPaper: string }) {
  const response = await fetch("/api/owner/queue/dispatch", { method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ jobId, command, checkedOutput, ...confirmedRun }) });
  if (!response.ok) throw new Error((await response.json().catch(() => null))?.error ?? "Could not request printing.");
}

function QueueLine({ id, marker, title, description, status, print, current = false, next = false, selected = false, onSelect }: {
  id?: string;
  marker: string;
  title: string;
  description?: string;
  status: string;
  print?: WindowsJob | null;
  current?: boolean;
  next?: boolean;
  selected?: boolean;
  onSelect?: () => void;
}) {
  const printed = print?.pagesPrinted ?? null;
  const total = print?.totalPages ?? null;
  const pages = printed === null ? null : total === null ? `${printed} pages printed` : `${printed} of ${total} printed · ${Math.max(0, total - printed)} left`;
  const content = <>
    <span className="print-lane-position">{marker}</span>
    <span className="print-lane-name"><strong title={title}>{title}</strong>{description && <small>{description}</small>}</span>
    <span className="print-lane-status"><strong>{status}</strong>{pages && <small>{pages}</small>}</span>
    {onSelect && <ChevronDown className="print-lane-chevron" size={18} aria-hidden="true" />}
  </>;

  return <li id={id} className="print-lane-row" aria-current={current ? "true" : undefined} data-next={next || undefined} data-selected={selected || undefined}>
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
  </li>;
}

function QueueOrderDetails({ job, counter, available, canPrint, onChange }: { job: QueueJob; counter: boolean; available: WindowsJob[]; canPrint: boolean; onChange: () => void }) {
  const [spoolKey, setSpoolKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [checkedOutput, setCheckedOutput] = useState(false);
  const settings = job.settings;
  const colorLabel = settings && (printColorLabels[settings.color as PrintColorMode] ?? settings.color);
  const dispatch = job.dispatch;
  const retryRequiresCheck = dispatch?.state !== "failed" || Boolean(job.paperRun);

  async function update(action: "link" | "ready" | "retry" | "cancel" | "hold") {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      if (action === "retry" || action === "cancel" || action === "hold") {
        const confirmedRun = action === "retry" && checkedOutput && job.paperRun && settings
          ? { paperRunIndex: job.paperRun.index, loadedPaper: settings.paper }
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
    {settings && <p>{settings.paper} · {colorLabel} · {settings.orientation} · {settings.copies} {settings.copies === 1 ? "copy" : "copies"}</p>}
    {!counter && <p>Paid {currency.format(job.totalPrice)}</p>}
    {job.files.length > 0 ? <ul className="print-lane-files">{job.files.map((file, index) => <li key={file.id}>
      <a className="print-lane-download" href={`/api/owner/queue/file?id=${file.id}`} download><Download size={15} aria-hidden="true" />{counter ? `File ${index + 1}` : file.name}</a>
      {file.ranges.length > 0 && <span>{settings?.color === "mixed"
        ? printColors.flatMap((mode) => {
          const ranges = file.ranges.filter((range) => range.color === mode);
          return ranges.length ? [`${printColorLabels[mode]}: ${formatPages(pageNumbers(ranges))}`] : [];
        }).join(" · ")
        : `Pages ${formatPages(pageNumbers(file.ranges))}`}</span>}
    </li>)}</ul> : <p>Print files are unavailable or have expired.</p>}

    {job.print && printerFixes[job.print.status] && <p role="status">{printerFixes[job.print.status]}</p>}
    {dispatch?.state === "failed" && <p role="status">This order did not start printing. Check the printer and try again.</p>}
    {job.outputCheck && <p role="status">{job.paperRun && job.paperRun.index + 1 < job.paperRun.total
      ? `Check the ${settings?.paper} pages before moving to the next size.` : "Check the printed pages, then mark the order ready for pickup."}</p>}
    {dispatch?.held && <p role="status">This order is on hold. The queue can continue with the next paid order.</p>}
    {dispatch?.state === "review" && dispatch.held === false && !job.print && <Button type="button" variant="outline"
      disabled={busy} onClick={() => void update("hold")}>Put on hold</Button>}
    {job.dispatch && ["requested", "preparing"].includes(job.dispatch.state) && <Button type="button" variant="outline" disabled={busy} onClick={() => void update("cancel")}>Cancel print request</Button>}
    {dispatch && ["failed", "review", "submitted"].includes(dispatch.state) && !job.print && <div className="print-retry">
      {retryRequiresCheck && <label><input type="checkbox" checked={checkedOutput} onChange={(event) => setCheckedOutput(event.target.checked)} /> {job.paperRun
        ? `I checked the output and loaded ${settings?.paper} paper for this run.`
        : "I checked the printed pages and the printer queue. This order still needs to print."}</label>}
      <Button type="button" variant="outline" disabled={busy || (retryRequiresCheck && !checkedOutput) || !canPrint} onClick={() => void update("retry")}>
        {job.paperRun ? "Retry this paper run" : dispatch.reprintPages ? `Retry pages ${formatPages(dispatch.reprintPages)}` : "Print again"}
      </Button>
    </div>}
    {!job.paperRun && !job.print && job.files.some((file) => file.ranges.length > 0)
      && (job.manualLinked || (dispatch && ["failed", "review", "submitted"].includes(dispatch.state)))
      && <ReprintPagesForm jobId={job.id} paper={settings?.paper} disabled={busy || !canPrint} onChange={onChange} />}
    {(!job.paperRun || job.outputCheck) && <Button type="button" variant="outline" disabled={busy || (job.dispatch !== undefined && ["requested", "preparing", "sending"].includes(job.dispatch.state))} onClick={() => void update("ready")}>
      {job.paperRun && job.paperRun.index + 1 < job.paperRun.total ? `Confirm ${settings?.paper} pages` : "Mark ready for pickup"}
    </Button>}
    {(job.print || dispatch?.error || available.length > 0) && <details className="printer-reader-setup">
      <summary>Printer details</summary>
      {job.print && <p>Windows job #{job.print.spoolId}</p>}
      {dispatch?.error && <p>{dispatch.error}</p>}
      {!job.paperRun && available.length > 0 && <div className="print-lane-actions">
        <label className="scanner-field">Already printing this order?
          <select value={spoolKey} disabled={busy} onChange={(event) => setSpoolKey(event.target.value)}>
            <option value="">Choose a print job</option>
            {available.map((item) => <option key={item.key} value={item.key}>#{item.spoolId} {item.orderCode ?? ""} · {printJobStatus(item.status)}</option>)}
          </select>
        </label>
        <Button type="button" variant="outline" disabled={busy || !available.some((item) => item.key === spoolKey)} onClick={() => void update("link")}>Link to this order</Button>
      </div>}
    </details>}
    {error && <p className="scanner-error" role="alert">{error}</p>}
  </div>;
}

export default function QueueList({ initialQueue, refreshKey = 0, counter = false, pendingOrder }: {
  initialQueue: PrintQueueData;
  refreshKey?: number;
  counter?: boolean;
  pendingOrder?: { jobCode: string; total: string | null } | null;
}) {
  const [data, setData] = useState(initialQueue);
  const [revision, setRevision] = useState(0);
  const [error, setError] = useState("");
  const [starting, setStarting] = useState(false);
  const [savingAuto, setSavingAuto] = useState(false);
  const [autoError, setAutoError] = useState("");
  const [printError, setPrintError] = useState("");
  const [sendingTest, setSendingTest] = useState(false);
  const [testError, setTestError] = useState("");
  const [savingPaper, setSavingPaper] = useState(false);
  const [selectedCode, setSelectedCode] = useState<string | null>(null);
  const list = useRef<HTMLOListElement>(null);
  const previousPositions = useRef(new Map<HTMLElement, number>());
  const previousNow = useRef<HTMLElement | null>(null);
  const details = useRef<HTMLElement>(null);
  const refreshSoon = () => setRevision((value) => value + 1);
  const selectedJob = data.queue.find((job) => job.job_code === selectedCode);
  const selectedJobId = selectedJob?.id;

  useEffect(() => {
    const prefix = "#print-order-";
    function followOrderLink() {
      const hash = window.location.hash;
      if (hash.startsWith(prefix)) setSelectedCode(hash.slice(prefix.length));
    }
    const frame = window.requestAnimationFrame(followOrderLink);
    window.addEventListener("hashchange", followOrderLink);
    return () => {
      window.cancelAnimationFrame(frame);
      window.removeEventListener("hashchange", followOrderLink);
    };
  }, []);

  useEffect(() => {
    if (selectedJobId !== undefined) details.current?.focus();
  }, [selectedJobId]);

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
        setError("");
      } catch (failure) {
        if (!controller.signal.aborted) setError(failure instanceof Error ? failure.message : "Could not refresh the queue.");
      } finally {
        refreshing = false;
      }
    }
    if (refreshKey > 0 || revision > 0) void refresh();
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
  const assigned = new Set(data.queue.map((job) => job.print?.key));
  const unlinked = data.printer?.jobs.filter((job) => !assigned.has(job.key)) ?? [];
  const printerLabel = data.printer?.switchingTo ? "Changing printer"
    : data.printer?.status === "No issue reported" ? "Ready to print"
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
  const canPrint = Boolean(!error && data.automation && data.printer?.canPrint && !data.printer.switchingTo && data.printer.jobs.length === 0 && data.printer.status === "No issue reported"
    && !data.queue.some((job) => job.dispatch && ["requested", "preparing", "sending"].includes(job.dispatch.state)) && !busyTest && !sendingTest);
  const mixedBlocked = next?.settings?.color === "mixed" && !data.printer?.mixedColor;
  const changePaper = data.activeBatch?.changePaper;
  const blockedOrder = data.autoPrint ? data.autoBlocker : null;
  const printNote = data.printer ? printerFixes[data.printer.status] : null;
  const setupNote = !data.automation || data.monitor === "unavailable" ? "Printing from QPrint is unavailable. You can still open an order and download its files."
    : data.monitor === "unpaired" ? "Connect a printer to start printing from QPrint."
    : data.monitor === "offline" ? "Check that the shop computer and printer are on. Printing can resume once they reconnect."
    : !data.printer?.canPrint || (data.autoPrint && !data.printer.mixedColor) || mixedBlocked
      ? "The printer connection needs an update. You can still open an order and download its files."
      : null;

  async function printNext() {
    if (!next || starting || !canPrint || mixedBlocked || changePaper) return;
    setStarting(true);
    setPrintError("");
    try { await requestDispatch(next.id, "next"); refreshSoon(); }
    catch (failure) { setPrintError(failure instanceof Error ? failure.message : "Could not request printing."); }
    finally { setStarting(false); }
  }

  async function confirmPaper() {
    if (!changePaper || savingPaper || !canPrint) return;
    setSavingPaper(true);
    setPrintError("");
    try {
      const response = await fetch("/api/owner/queue/dispatch", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ command: "paper", paper: changePaper }),
      });
      if (!response.ok) throw new Error((await response.json().catch(() => null))?.error ?? "Could not confirm the paper.");
      refreshSoon();
    } catch (failure) {
      setPrintError(failure instanceof Error ? failure.message : "Could not confirm the paper.");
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

  return <section id="paid-print-queue" className="queue-panel print-lane" aria-label="Printing queue">
    <div className="print-lane-heading">
      <div>
        {counter && <h2>Printing queue</h2>}
        <div className="print-lane-printer"><Printer size={17} aria-hidden="true" /><span>{data.printer?.name && <strong>{data.printer.name}</strong>}{printerLabel}</span></div>
      </div>
      <div className="print-next">
        <span>{waiting.length} waiting</span>
        {(!data.autoPrint || blockedOrder) && <Button className="print-next-button" type="button" disabled={starting || !canPrint || !next || mixedBlocked || Boolean(changePaper)} onClick={() => void printNext()}><Printer size={17} aria-hidden="true" />{starting ? "Sending…" : "Print next"}</Button>}
      </div>
    </div>
    {blockedOrder && <div className="print-auto-controls">
      <p role="status">Automatic printing is paused. Check the printed pages for order {blockedOrder}.</p>
      <Button type="button" variant="outline" onClick={() => setSelectedCode(blockedOrder)}>Open order</Button>
    </div>}
    {changePaper && !blockedOrder && !setupNote && <div className="print-auto-controls">
      <p role="status">Load {changePaper} paper to continue.</p>
      <Button type="button" variant="outline" disabled={!canPrint || savingPaper} onClick={() => void confirmPaper()}>
        {savingPaper ? "Saving…" : "Paper loaded"}
      </Button>
    </div>}
    {setupNote && <p className="print-lane-note">{setupNote}</p>}
    {printNote && <p className="print-lane-note">{printNote}</p>}
    {printError && <p className="scanner-error" role="alert">{printError}</p>}
    {error && <p className="inline-error" role="alert">{error} The list may be out of date.</p>}
    <div className="print-lane-content" data-has-details={Boolean(selectedJob) || undefined}>
      {rows.length > 0 || pendingOrder ? <ol ref={list} className="print-lane-list">
        {rows.map((job) => {
          const isCurrent = job === currentRow;
          if ("spoolId" in job) return <QueueLine key={job.key} marker={isCurrent ? "Now" : "—"} title="Other print job" status={printJobStatus(job.status)} print={job} current={isCurrent} />;
          const document = counter ? null : job.document_name;
          const selected = selectedCode === job.job_code;
          return <QueueLine
            key={job.id}
            id={`print-order-${job.job_code}`}
            marker={isCurrent ? "Now" : job.position?.toString() ?? "—"}
            title={document || job.job_code}
            description={job.paperRun && job.settings
              ? [document ? job.job_code : null, job.settings.paper, `Run ${job.paperRun.index + 1} of ${job.paperRun.total}`].filter(Boolean).join(" · ")
              : document ? job.job_code : undefined}
            status={job === next ? "Up next" : rowStatus(job)}
            print={job.print}
            current={isCurrent}
            next={job === next}
            selected={selected}
            onSelect={() => setSelectedCode(selected ? null : job.job_code)}
          />;
        })}
        {pendingOrder && <QueueLine marker="-" title={pendingOrder.jobCode}
          description={pendingOrder.total === null ? "At the counter" : `At the counter · ${currency.format(Number(pendingOrder.total))}`} status="Awaiting payment" />}
      </ol> : <p className="print-lane-empty">No jobs in the queue.</p>}
      {selectedJob && <section key={selectedJob.id} ref={details} tabIndex={-1} id="print-order-details" className="print-lane-selection" aria-labelledby="print-order-details-title">
        <div className="print-lane-selection-heading">
          <h3 id="print-order-details-title">Order {selectedJob.job_code}</h3>
          <Button type="button" variant="outline" onClick={() => {
            setSelectedCode(null);
            document.getElementById(`print-order-${selectedJob.job_code}`)?.querySelector("button")?.focus();
          }}><X size={16} aria-hidden="true" /> Close</Button>
        </div>
        <QueueOrderDetails job={selectedJob} counter={counter} available={unlinked} canPrint={canPrint && (selectedJob.settings?.color !== "mixed" || Boolean(data.printer?.mixedColor))} onChange={refreshSoon} />
      </section>}
    </div>
    <Link href="/owner/queue/display" className="print-lane-download counter-display-link" target="_blank" rel="noopener noreferrer">Open counter display</Link>
    {!counter && <ReaderSetup monitor={data.monitor} printer={data.printer} selectable={data.printerSelection} onChange={refreshSoon}>
      {(data.autoPrint !== undefined || (data.printerTest !== undefined && data.printer?.canTestPrint)) && <div className="print-auto-controls">
        {data.autoPrint !== undefined && <Button type="button" variant="outline" role="switch" aria-checked={data.autoPrint} disabled={savingAuto || Boolean(error)} onClick={() => void changeAutoPrint()}>
          Print paid orders automatically
          <span className="print-auto-value" aria-hidden="true">{data.autoPrint ? "On" : "Off"}</span>
        </Button>}
        {data.printerTest !== undefined && data.printer?.canTestPrint && <Button type="button" variant="outline" disabled={!canPrint} onClick={() => void sendTestPage()}>
          {busyTest || sendingTest ? "Sending test page…" : "Print test page"}
        </Button>}
        {testState === "submitted" && <p role="status">Test page sent. Check the printer for the page.</p>}
        {(testState === "failed" || testState === "review") && <p className="scanner-error" role="status">Check the printer and the printed pages before trying the test again.</p>}
        {testError && <p className="scanner-error" role="alert">{testError}</p>}
        {autoError && <p className="scanner-error" role="alert">{autoError}</p>}
      </div>}
    </ReaderSetup>}
  </section>;
}
