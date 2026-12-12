"use client";

import { useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { printColors, printColorLabels } from "@/lib/print-colors";
import { printPaperSizes } from "@/lib/print-pdf";
import { maxPrintPresets, type PrintPreset } from "@/lib/print-presets";
import { emptyShopHours, shopDays, type ShopHours } from "@/lib/shop-hours";
import OrderAvailability from "./order-availability";
import "./shop-print-forms.css";

type ShopSettings = { section: "hours"; hours: ShopHours | null } | { section: "presets"; presets: PrintPreset[] }
  | { section: "priority"; enabled: boolean; fee: string };
const defaultHours = { opens: "08:00", closes: "17:00" };
const blankPreset: PrintPreset = { name: "", paper: "A4", orientation: "portrait", color: "black_white" };

async function saveShopSettings(settings: ShopSettings) {
  const response = await fetch("/api/owner/shop-settings", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(settings),
  });
  if (!response.ok) throw new Error((await response.json().catch(() => null))?.error ?? "Could not save the settings.");
}

function ShopPrintSwitch({ label, checked, disabled, onChange }: {
  label: string;
  checked: boolean;
  disabled: boolean;
  onChange: (checked: boolean) => void;
}) {
  return <label className="shop-print-switch">
    <span>{label}</span>
    <input className="sr-only" type="checkbox" role="switch" checked={checked} disabled={disabled}
      onChange={(event) => onChange(event.target.checked)} />
    <span className="shop-print-track" aria-hidden="true" />
  </label>;
}

export function PriorityForm({ initialEnabled, initialFee }: { initialEnabled: boolean; initialFee: string }) {
  const [enabled, setEnabled] = useState(initialEnabled);
  const [fee, setFee] = useState(initialFee);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setSaved(false);
    setError("");
    try {
      await saveShopSettings({ section: "priority", enabled, fee });
      setSaved(true);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Could not save priority printing settings.");
    } finally {
      setBusy(false);
    }
  }

  return <section className="owner-settings-panel" aria-labelledby="shop-priority-title">
    <h2 id="shop-priority-title">Priority printing</h2>
    <p>Paid priority orders move ahead of standard orders waiting to print.</p>
    <form className="shop-print-form shop-priority-form" onSubmit={submit} onChange={() => { setSaved(false); setError(""); }}>
      <ShopPrintSwitch label="Offer priority printing" checked={enabled} disabled={busy} onChange={setEnabled} />
      <label className="shop-priority-fee">
        Fee per order (₱)
        <input type="number" inputMode="decimal" min="0" max="99999999.99" step="0.01" required disabled={busy}
          value={fee} onChange={(event) => setFee(event.target.value)} />
      </label>
      <div className="shop-print-actions">
        <Button type="submit" disabled={busy}>{busy ? "Saving…" : "Save priority settings"}</Button>
        {saved && <span role="status">Priority settings saved.</span>}
      </div>
      {error && <p className="scanner-error" role="alert">{error}</p>}
    </form>
  </section>;
}

export function HoursForm({ initialHours, acceptsOrders }: { initialHours: ShopHours | null; acceptsOrders: boolean }) {
  const [enabled, setEnabled] = useState(initialHours !== null);
  const [hours, setHours] = useState(() => initialHours ?? emptyShopHours(defaultHours));
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setSaved(false);
    setError("");
    setBusy(true);
    try {
      await saveShopSettings({ section: "hours", hours: enabled ? hours : null });
      setSaved(true);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Could not save the hours.");
    } finally {
      setBusy(false);
    }
  }

  return <section className="owner-settings-panel" aria-labelledby="shop-hours-title">
    <h2 id="shop-hours-title">Shop hours</h2>
    <OrderAvailability key={String(acceptsOrders)} initialActive={acceptsOrders} />
    <form className="shop-print-form" onSubmit={submit} onChange={() => { setSaved(false); setError(""); }}>
      <ShopPrintSwitch label="Use regular hours" checked={enabled} disabled={busy} onChange={setEnabled} />
      {enabled && <div className="shop-hours-fields">
        <p>Times are in Philippine time.</p>
        {shopDays.map((day) => {
          const time = hours[day];
          return <div className="shop-hours-day" key={day}>
            <ShopPrintSwitch label={day} checked={time !== null} disabled={busy}
              onChange={(checked) => setHours({ ...hours, [day]: checked ? defaultHours : null })} />
            {time ? <div className="shop-hours-time-fields">
              <input type="time" aria-label={`${day} opening time`} value={time.opens} required disabled={busy}
                onChange={(event) => setHours({ ...hours, [day]: { ...time, opens: event.target.value } })} />
              <input type="time" aria-label={`${day} closing time`} value={time.closes} required disabled={busy}
                onChange={(event) => setHours({ ...hours, [day]: { ...time, closes: event.target.value } })} />
            </div> : <span className="shop-hours-closed">Closed</span>}
          </div>;
        })}
      </div>}
      <div className="shop-print-actions">
        <Button type="submit" disabled={busy}>{busy ? "Saving" : "Save hours"}</Button>
        {saved && <span role="status">Hours saved.</span>}
      </div>
      {error && <p className="scanner-error" role="alert">{error}</p>}
    </form>
  </section>;
}

export function PresetsForm({ initialPresets }: { initialPresets: PrintPreset[] }) {
  const [presets, setPresets] = useState(initialPresets);
  const [editing, setEditing] = useState<number | null>(null);
  const [draft, setDraft] = useState(blankPreset);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  async function save(next: PrintPreset[], message: string) {
    if (busy) return;
    setMessage("");
    setError("");
    setBusy(true);
    try {
      await saveShopSettings({ section: "presets", presets: next });
      setPresets(next);
      setEditing(null);
      setDraft(blankPreset);
      setMessage(message);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Could not save the preset.");
    } finally {
      setBusy(false);
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const preset = { ...draft, name: draft.name.trim() };
    const next = editing === null ? [...presets, preset] : presets.map((item, index) => index === editing ? preset : item);
    void save(next, "Preset saved.");
  }

  return <section className="owner-settings-panel" aria-labelledby="print-presets-title">
    <h2 id="print-presets-title">Print presets</h2>
    <p>Staff can apply these settings at the counter before payment.</p>
    {presets.length > 0 && <ul className="shop-preset-list">{presets.map((preset, index) => <li key={preset.name}>
      <div><strong>{preset.name}</strong><small>{preset.paper} · {preset.orientation} · {printColorLabels[preset.color]}</small></div>
      <Button type="button" variant="outline" disabled={busy} aria-label={`Edit ${preset.name}`}
        onClick={() => { setEditing(index); setDraft(preset); setError(""); setMessage(""); }}>Edit</Button>
      <Button type="button" variant="outline" disabled={busy} aria-label={`Remove ${preset.name}`}
        onClick={() => void save(presets.filter((_, position) => position !== index), "Preset removed.")}>Remove</Button>
    </li>)}</ul>}
    {(presets.length < maxPrintPresets || editing !== null) && <form className="shop-print-form" onSubmit={submit} onChange={() => { setError(""); setMessage(""); }}>
      <label className="scanner-field">Preset name<input required maxLength={60} value={draft.name} placeholder="e.g. School handout" disabled={busy}
        onChange={(event) => setDraft({ ...draft, name: event.target.value })} /></label>
      <div className="shop-print-fields">
        <label className="scanner-field">Paper<select value={draft.paper} disabled={busy} onChange={(event) => setDraft({ ...draft, paper: event.target.value })}>
          {printPaperSizes.map((paper) => <option key={paper}>{paper}</option>)}
        </select></label>
        <label className="scanner-field">Orientation<select value={draft.orientation} disabled={busy}
          onChange={(event) => setDraft({ ...draft, orientation: event.target.value as PrintPreset["orientation"] })}>
          <option value="portrait">Portrait</option><option value="landscape">Landscape</option>
        </select></label>
        <label className="scanner-field">Color<select value={draft.color} disabled={busy} onChange={(event) => setDraft({ ...draft, color: event.target.value as PrintPreset["color"] })}>
          {printColors.map((color) => <option value={color} key={color}>{printColorLabels[color]}</option>)}
        </select></label>
      </div>
      <div className="shop-print-actions">
        <Button type="submit" disabled={busy || !draft.name.trim()}>{busy ? "Saving" : editing === null ? "Add preset" : "Save preset"}</Button>
        {editing !== null && <Button type="button" variant="outline" disabled={busy} onClick={() => { setEditing(null); setDraft(blankPreset); setError(""); }}>Cancel</Button>}
      </div>
    </form>}
    {message && <p role="status">{message}</p>}
    {error && <p className="scanner-error" role="alert">{error}</p>}
  </section>;
}
