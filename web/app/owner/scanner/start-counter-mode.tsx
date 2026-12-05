"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";

export default function StartCounterMode() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function start() {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/auth/start-counter", { method: "POST" });
      if (!response.ok) {
        const body = await response.json().catch(() => null);
        throw new Error(body?.error ?? "Could not start counter mode.");
      }
      window.location.replace("/owner/scanner");
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Could not start counter mode.");
      setBusy(false);
    }
  }

  return <div className="counter-mode-control">
    <Button type="button" variant="outline" aria-describedby="counter-mode-sign-in" disabled={busy} onClick={() => void start()}>{busy ? "Opening…" : "Hand off to staff"}</Button>
    <small id="counter-mode-sign-in">Sign in again for owner access.</small>
    {error && <p className="scanner-error" role="alert">{error}</p>}
  </div>;
}
