"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { CircleCheck } from "lucide-react";
import { Button } from "@/components/ui/button";

export function useSettingsSave(dirty: boolean) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!dirty && !busy) return;
    function warn(event: BeforeUnloadEvent) {
      event.preventDefault();
      event.returnValue = true;
    }
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty, busy]);

  function reset() {
    setSaved(false);
    setError("");
  }

  async function save(commit: () => Promise<void>) {
    if (busy) return;
    reset();
    setBusy(true);
    try {
      await commit();
      setSaved(true);
      router.refresh();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Could not save changes. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return { busy, dirty, saved, error, reset, save };
}

type SaveState = ReturnType<typeof useSettingsSave>;

export function SaveStatus({ state }: { state: SaveState }) {
  return <>
    {state.error && <p className="settings-error" role="alert">{state.error}</p>}
    <span className="settings-status" role="status" aria-atomic="true">
      {state.busy ? "Saving…" : state.dirty ? "Unsaved changes" : state.saved ?
        <span className="service-price-saved"><CircleCheck size={17} aria-hidden="true" /> Saved</span> : null}
    </span>
  </>;
}

export function SaveActions({ state, label, invalid, cancel }: {
  state: SaveState; label: string; invalid?: boolean; cancel?: () => void;
}) {
  return <div className="settings-actions">
    <SaveStatus state={state} />
    {cancel && <Button type="button" variant="outline" disabled={state.busy} onClick={cancel}>Cancel</Button>}
    <Button type="submit" disabled={state.busy || !state.dirty || invalid}>{label}</Button>
  </div>;
}

export function ShopPrintSwitch({ label, checked, disabled, onChange }: {
  label: string; checked: boolean; disabled: boolean; onChange: (checked: boolean) => void;
}) {
  return <label className="shop-print-switch">
    <span>{label}</span>
    <input className="sr-only" type="checkbox" role="switch" checked={checked} disabled={disabled}
      onChange={(event) => onChange(event.target.checked)} />
    <span className="shop-print-track" aria-hidden="true" />
  </label>;
}
