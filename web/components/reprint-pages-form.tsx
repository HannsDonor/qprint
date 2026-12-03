"use client";

import { useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";

export default function ReprintPagesForm({ jobId, disabled, onChange, paper }: {
  jobId: number; disabled?: boolean; onChange: () => void; paper?: string;
}) {
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);
  const [error, setError] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || disabled) return;
    const fields = new FormData(event.currentTarget);
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/owner/queue/dispatch", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ jobId, command: "retry", reprintPages: fields.get("pages"), checkedOutput: fields.has("checked") }),
      });
      if (!response.ok) throw new Error((await response.json().catch(() => null))?.error ?? "Could not reprint the pages.");
      setOpen(false);
      onChange();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Could not reprint the pages.");
    } finally {
      setBusy(false);
    }
  }

  return <div className="print-retry">
    <Button type="button" variant="outline" aria-expanded={open} disabled={disabled || busy} onClick={() => { setOpen(!open); setError(""); }}>Reprint pages</Button>
    {open && <form className="print-retry" onSubmit={submit}>
      <p>Count pages from the first sheet of one copy, across all files in order. {paper && `Load ${paper} paper.`}</p>
      <label className="scanner-field">Pages to reprint<input name="pages" placeholder="2, 5-8" required disabled={disabled || busy} /></label>
      <label><input name="checked" type="checkbox" required disabled={disabled || busy} /> I checked the printed pages.</label>
      <Button type="submit" disabled={disabled || busy}>{busy ? "Sending" : "Print selected pages"}</Button>
      {error && <p className="scanner-error" role="alert">{error}</p>}
    </form>}
  </div>;
}
