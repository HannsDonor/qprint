"use client";

import Link from "next/link";
import { useState } from "react";

export default function ApprovePrinter({ ticket }: { ticket: string }) {
  const [approved, setApproved] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function approve() {
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/owner/queue/reader/approve", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ticket }),
      });
      if (!response.ok) {
        const body = await response.json().catch(() => null);
        throw new Error(body?.error ?? "Could not approve the printer. Try again.");
      }
      setApproved(true);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Could not approve the printer.");
    } finally {
      setBusy(false);
    }
  }

  return <>
    {error && <p className="login-error" role="alert">{error}</p>}
    {approved ? <p className="scanner-success" role="status">Approved. The Windows reader will connect automatically.</p>
      : <button className="login-submit printer-approve" type="button" disabled={busy} onClick={() => void approve()}>{busy ? "Approving…" : "Approve printer"}</button>}
    <div className="login-register-link"><Link className="login-back" href="/owner/queue">Back to printing queue</Link></div>
  </>;
}
