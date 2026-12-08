import Link from "next/link";
import { Cloud, LoaderCircle } from "lucide-react";
import { useEffect, useEffectEvent, useId, useRef, useState } from "react";
import {
  backupOrderToDrive, DriveAccessExpired, listDriveOrders, loadGoogleDriveClient, readDriveAccount,
  readDriveOrder, requestGoogleDriveToken, restoreDriveOrder, type DriveAccount, type DriveBackupInput,
  type DriveOrderBackup, type DriveOrderEntry, type DriveSaveBatch, type RestoredDriveOrder,
} from "@/lib/google-drive";

type History = Awaited<ReturnType<typeof listDriveOrders>>;
type BackupAttempt = { batch: DriveSaveBatch; request?: AbortController; saved?: boolean };
type BackupStatus = { jobCode: string; phase: "saving" | "saved" | "failed"; message: string };

export default function GoogleOrderBackup({ clientId, order, canRestore, onRestore }: {
  clientId: string; order: DriveBackupInput | null; canRestore: boolean; onRestore: (order: RestoredDriveOrder) => void;
}) {
  const panelId = useId();
  const [open, setOpen] = useState(false);
  const [ready, setReady] = useState(false);
  const [account, setAccount] = useState<DriveAccount | null>(null);
  const [history, setHistory] = useState<History | null>(null);
  const [selected, setSelected] = useState<DriveOrderBackup | null>(null);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [backupStatus, setBackupStatus] = useState<BackupStatus | null>(null);
  const activity = useRef<AbortController | null>(null);
  const attempts = useRef(new Map<string, BackupAttempt>());

  useEffect(() => {
    const backupAttempts = attempts.current;
    return () => {
      activity.current?.abort();
      for (const attempt of backupAttempts.values()) attempt.request?.abort();
    };
  }, []);

  function disconnect() {
    activity.current?.abort();
    activity.current = null;
    for (const attempt of attempts.current.values()) {
      attempt.request?.abort();
      attempt.request = undefined;
    }
    setAccount(null);
    setHistory(null);
    setSelected(null);
    setBackupStatus(null);
    setBusy("");
    setError("");
  }

  async function run(label: string, work: (signal: AbortSignal) => Promise<void>) {
    if (activity.current) return;
    const request = new AbortController();
    activity.current = request;
    setBusy(label);
    setError("");
    try {
      await work(request.signal);
    } catch (failure) {
      if (request.signal.aborted) return;
      if (failure instanceof DriveAccessExpired) disconnect();
      setError(failure instanceof Error ? failure.message : "Could not access Google Drive. Try again.");
    } finally {
      if (activity.current === request) {
        activity.current = null;
        setBusy("");
      }
    }
  }

  function togglePanel() {
    setOpen(!open);
    if (!open && !ready) {
      void run("Loading Google…", async (signal) => {
        await loadGoogleDriveClient();
        signal.throwIfAborted();
        setReady(true);
      });
    }
  }

  async function loadHistory(current: DriveAccount, signal: AbortSignal, pageToken?: string) {
    const next = await listDriveOrders(current, signal, pageToken);
    signal.throwIfAborted();
    setHistory((previous) => ({ ...next, orders: pageToken
      ? [...(previous?.orders ?? []), ...next.orders.filter((entry) => !previous?.orders.some(({ id }) => id === entry.id))]
      : next.orders }));
  }

  function signIn() {
    void run(ready ? "Connecting to Google…" : "Loading Google…", async (signal) => {
      if (!ready) {
        await loadGoogleDriveClient();
        signal.throwIfAborted();
        setReady(true);
        return;
      }
      const token = await requestGoogleDriveToken(clientId, signal, "backup");
      const current = await readDriveAccount(token, signal);
      signal.throwIfAborted();
      setAccount(current);
      await loadHistory(current, signal);
    });
  }

  async function saveOrder(input: DriveBackupInput, current: DriveAccount) {
    const { jobCode } = input;
    const attempt = attempts.current.get(jobCode) ?? { batch: { savedCount: 0 } };
    if (attempt.request) return;
    if (attempt.batch.accountId && attempt.batch.accountId !== current.id) {
      setBackupStatus({ jobCode, phase: "failed", message: "Sign in with the Google account that started this backup." });
      return;
    }
    if (attempt.saved) {
      setBackupStatus({ jobCode, phase: "saved", message: "Order backed up to Google Drive." });
      return;
    }
    const request = new AbortController();
    attempt.request = request;
    attempts.current.set(jobCode, attempt);
    setBackupStatus({ jobCode, phase: "saving", message: "Backing up this order to Google Drive…" });
    try {
      const entry = await backupOrderToDrive(input, current, attempt.batch, request.signal);
      request.signal.throwIfAborted();
      attempt.saved = true;
      setHistory((previous) => ({ ...previous, orders: [entry, ...(previous?.orders.filter(({ id }) => id !== entry.id) ?? [])] }));
      setBackupStatus((previous) => previous?.jobCode === jobCode ? { jobCode, phase: "saved", message: "Order backed up to Google Drive." } : previous);
    } catch (failure) {
      if (request.signal.aborted) return;
      if (failure instanceof DriveAccessExpired) {
        disconnect();
        setError(failure.message);
        return;
      }
      const message = failure instanceof Error ? failure.message : "Could not back up this order to Google Drive.";
      setBackupStatus((previous) => previous?.jobCode === jobCode ? { jobCode, phase: "failed", message } : previous);
    } finally {
      if (attempt.request === request) attempt.request = undefined;
    }
  }

  const onOrderReady = useEffectEvent((input: DriveBackupInput, current: DriveAccount) => { void saveOrder(input, current); });
  useEffect(() => {
    if (order && account) onOrderReady(order, account);
  }, [order, account]);

  function openOrder(entry: DriveOrderEntry) {
    if (!account || busy) return;
    setSelected(null);
    void run("Opening saved order…", async (signal) => {
      const details = await readDriveOrder(account, entry, signal);
      signal.throwIfAborted();
      setSelected(details);
    });
  }

  function restore() {
    if (!account || !selected || busy || !canRestore) return;
    void run("Restoring files…", async (signal) => {
      const draft = await restoreDriveOrder(account, selected, signal);
      signal.throwIfAborted();
      onRestore(draft);
      setSelected(null);
      setOpen(false);
    });
  }

  const currentBackup = backupStatus?.jobCode === order?.jobCode ? backupStatus : null;
  return <section className="order-drive" id="saved-orders" aria-label="Saved orders">
    <div className="order-drive-bar">
      <button type="button" className="flow-button" onClick={togglePanel} aria-expanded={open} aria-controls={panelId}>
        <Cloud size={18} aria-hidden="true" /> Saved orders
      </button>
      <div className="order-drive-status" role="status" aria-live="polite">
        {currentBackup?.phase !== "failed" && currentBackup?.message}
        {!currentBackup && account && (account.email || "Google Drive connected")}
      </div>
    </div>
    {currentBackup?.phase === "failed" && account && order && <div className="order-drive-bar">
      <p className="inline-error" role="alert">{currentBackup.message}</p>
      <button className="flow-button" type="button" onClick={() => void saveOrder(order, account)}>Retry backup</button>
    </div>}
    <div id={panelId} hidden={!open}>
      {!account ? <>
        <p>Sign in to back up submitted orders and original files to your private Google Drive and reopen them on another device.</p>
        <button className="flow-button" type="button" onClick={signIn} disabled={Boolean(busy)}>
          {ready ? "Sign in with Google" : "Load Google sign-in"}
        </button>
      </> : <>
        <div className="order-drive-bar">
          <button className="flow-button" type="button" onClick={() => void run("Refreshing saved orders…", (signal) => loadHistory(account, signal))} disabled={Boolean(busy)}>Refresh</button>
          <button className="flow-button" type="button" onClick={disconnect}>Sign out</button>
        </div>
        {history && history.orders.length === 0 && !history.nextPageToken && <p>No orders saved to this Google account yet.</p>}
        {history && history.orders.length > 0 && <ul className="order-drive-list" role="list">
          {history.orders.map((entry) => <li key={entry.id}>
            <span><strong>{entry.jobCode}</strong><small>{new Date(entry.createdAt).toLocaleDateString(undefined, { dateStyle: "medium" })}</small></span>
            <button className="flow-button" type="button" disabled={Boolean(busy)} onClick={() => openOrder(entry)} aria-label={`Open saved order ${entry.jobCode}`}>Open</button>
          </li>)}
        </ul>}
        {history?.nextPageToken && <button className="flow-button" type="button" onClick={() => void run("Loading more saved orders…", (signal) => loadHistory(account, signal, history.nextPageToken))}
          disabled={Boolean(busy)}>Load more</button>}
        {selected && <div className="order-drive-details">
          <strong>{selected.jobCode}</strong>
          <ul className="order-drive-files" role="list">{selected.files.map(({ id, name }) => <li key={id}>{name}</li>)}</ul>
          <div className="order-drive-bar">
            <Link className="flow-button" href={`/track#${new URLSearchParams({ jobCode: selected.jobCode, token: selected.qrToken })}`}>Track original order</Link>
            <button className="flow-button" type="button" disabled={!canRestore || Boolean(busy)} onClick={restore}>Restore as new draft</button>
          </div>
          {!canRestore && <p>Start an empty order to restore these files and settings.</p>}
        </div>}
      </>}
      {busy && <p className="order-drive-busy" role="status"><LoaderCircle size={16} aria-hidden="true" /> {busy}</p>}
      {error && <p className="inline-error" role="alert">{error}</p>}
    </div>
  </section>;
}
