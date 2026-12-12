"use client";

import { useState, type FormEvent } from "react";
import { Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { printColors, printColorLabels } from "@/lib/print-colors";
import { printPaperSizes } from "@/lib/print-pdf";
import { maxPrintPresets, type PrintPreset } from "@/lib/print-presets";
import type { PrintRates } from "@/lib/print-rates";
import { applyToWeekdays, emptyShopHours, shopDays, type ShopHours } from "@/lib/shop-hours";
import { SaveActions, SaveStatus, ShopPrintSwitch, useSettingsSave } from "./settings-controls";

type ShopSettings = { section: "hours"; hours: ShopHours | null } | { section: "presets"; presets: PrintPreset[] }
  | { section: "priority"; enabled: boolean; fee: string };
const defaultHours = { opens: "08:00", closes: "17:00" };

async function saveShopSettings(settings: ShopSettings) {
  const response = await fetch("/api/owner/shop-settings", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(settings),
  });
  if (!response.ok) throw new Error((await response.json().catch(() => null))?.error ?? "Could not save the settings.");
}

export function PriorityForm({ initialEnabled, initialFee }: { initialEnabled: boolean; initialFee: string }) {
  const [saved, setSaved] = useState({ enabled: initialEnabled, fee: initialFee });
  const [enabled, setEnabled] = useState(initialEnabled);
  const [fee, setFee] = useState(initialFee);
  const state = useSettingsSave(enabled !== saved.enabled || fee !== saved.fee);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!state.dirty) return;
    void state.save(async () => {
      await saveShopSettings({ section: "priority", enabled, fee });
      const formatted = Number(fee).toFixed(2);
      setSaved({ enabled, fee: formatted });
      setFee(formatted);
    });
  }

  return <section className="owner-settings-panel" aria-labelledby="shop-priority-title">
    <h3 id="shop-priority-title">Priority printing</h3>
    <p>Paid priority orders move ahead of standard orders waiting to print.</p>
    <form className="shop-print-form" onSubmit={submit} onChange={state.reset} aria-busy={state.busy}>
      <ShopPrintSwitch label="Offer priority printing" checked={enabled} disabled={state.busy}
        onChange={checked => { setEnabled(checked); if (!checked) setFee(saved.fee); }} />
      {enabled && <label className="print-rate-field">
        Fee per order
        <span className="print-rate-input">
          <span aria-hidden="true">₱</span>
          <input type="number" inputMode="decimal" min="0" max="99999999.99" step="0.01" required disabled={state.busy}
            value={fee} onChange={event => setFee(event.target.value)} />
        </span>
      </label>}
      <SaveActions state={state} label="Save priority" />
    </form>
  </section>;
}

export function HoursForm({ savedHours, onSaved }: { savedHours: ShopHours | null; onSaved: (hours: ShopHours | null) => void }) {
  const [enabled, setEnabled] = useState(savedHours !== null);
  const [hours, setHours] = useState(() => savedHours ?? emptyShopHours(defaultHours));
  const schedule = enabled ? hours : null;
  const state = useSettingsSave(JSON.stringify(schedule) !== JSON.stringify(savedHours));

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!state.dirty) return;
    void state.save(async () => {
      await saveShopSettings({ section: "hours", hours: schedule });
      onSaved(schedule);
    });
  }

  return <section className="owner-settings-panel" aria-labelledby="shop-hours-title">
    <form className="shop-print-form" onSubmit={submit} onChange={state.reset} aria-busy={state.busy}>
      <div className="settings-row">
        <div><h3 id="shop-hours-title">Shop hours</h3>
          <p>{enabled ? "Set opening and closing times in Philippine time." : "Without regular hours, orders are open all day unless paused."}</p>
        </div>
        <ShopPrintSwitch label="Use regular hours" checked={enabled} disabled={state.busy} onChange={setEnabled} />
      </div>
      {enabled && <div className="shop-hours-fields">
        {[...shopDays.slice(1), shopDays[0]].map(day => {
          const time = hours[day];
          return <div className="shop-hours-day" key={day}>
            <ShopPrintSwitch label={day} checked={time !== null} disabled={state.busy}
              onChange={checked => setHours({ ...hours, [day]: checked ? savedHours?.[day] ?? defaultHours : null })} />
            {time ? <div className="shop-hours-time-fields">
              <input type="time" aria-label={day + " opening time"} value={time.opens} required disabled={state.busy}
                onChange={event => setHours({ ...hours, [day]: { ...time, opens: event.target.value } })} />
              <span>to</span>
              <input type="time" aria-label={day + " closing time"} value={time.closes} required disabled={state.busy}
                onChange={event => setHours({ ...hours, [day]: { ...time, closes: event.target.value } })} />
            </div> : <span className="shop-hours-closed">Closed</span>}
            {day === "Monday" && <div className="weekday-action">
              <Button type="button" variant="outline" aria-describedby="weekday-help"
                disabled={state.busy || !!time && (!time.opens || !time.closes || time.opens === time.closes)}
                onClick={() => { state.reset(); setHours(applyToWeekdays(hours)); }}>Apply to weekdays</Button>
              <small id="weekday-help">Copy Monday to Tuesday–Friday.</small>
            </div>}
          </div>;
        })}
      </div>}
      <SaveActions state={state} label="Save hours" />
    </form>
  </section>;
}

export function PresetsForm({ initialPresets, availability }: { initialPresets: PrintPreset[]; availability: PrintRates["availability"] }) {
  const [presets, setPresets] = useState(initialPresets);
  const [editing, setEditing] = useState<number | null>(null);
  const blank: PrintPreset = { name: "", paper: "A4", orientation: "portrait", color: availability.black_white ? "black_white" : "colored" };
  const [draft, setDraft] = useState(blank);
  const original = editing === null ? null : presets[editing] ?? blank;
  const state = useSettingsSave(!!original && (draft.name.trim() !== original.name || draft.paper !== original.paper
    || draft.orientation !== original.orientation || draft.color !== original.color));
  const locked = state.busy || editing !== null;

  function edit(index: number) {
    state.reset();
    setEditing(index);
    setDraft(presets[index] ?? blank);
  }

  function save(next: PrintPreset[]) {
    void state.save(async () => {
      await saveShopSettings({ section: "presets", presets: next });
      setPresets(next);
      setEditing(null);
    });
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (editing === null || !state.dirty || !draft.name.trim() || !availability[draft.color]) return;
    const next = [...presets];
    next[editing] = { ...draft, name: draft.name.trim() };
    save(next);
  }

  return <section className="owner-settings-panel" aria-labelledby="print-presets-title">
    <div className="settings-row">
      <div><h3 id="print-presets-title">Print presets</h3>
        <p>Staff can apply saved settings at the counter before payment.</p></div>
      {editing === null && presets.length < maxPrintPresets &&
        <Button type="button" variant="outline" disabled={locked || !printColors.some(mode => availability[mode])}
          onClick={() => edit(presets.length)}><Plus aria-hidden="true" /> Add preset</Button>}
    </div>
    {presets.length > 0 && <ul className="shop-preset-list">{presets.map((preset, index) => <li key={preset.name}>
      <div><strong>{preset.name}</strong><small>{preset.paper} · {preset.orientation} · {printColorLabels[preset.color]}
        {!availability[preset.color] && " · Unavailable at counter"}</small></div>
      <Button type="button" variant="outline" disabled={locked} aria-label={"Edit " + preset.name} onClick={() => edit(index)}>Edit</Button>
      <Button type="button" variant="outline" disabled={locked} aria-label={"Remove " + preset.name}
        onClick={() => { if (window.confirm("Remove " + preset.name + "?")) save(presets.filter((_, position) => position !== index)); }}>Remove</Button>
    </li>)}</ul>}
    {editing === null ? <SaveStatus state={state} /> :
      <form className="shop-print-form" onSubmit={submit} onChange={state.reset} aria-busy={state.busy}>
        <label className="scanner-field">Preset name<input required maxLength={60} value={draft.name} disabled={state.busy}
          onChange={event => setDraft({ ...draft, name: event.target.value })} /></label>
        <div className="shop-print-fields">
          <label className="scanner-field">Paper<select value={draft.paper} disabled={state.busy} onChange={event => setDraft({ ...draft, paper: event.target.value })}>
            {printPaperSizes.map(paper => <option key={paper}>{paper}</option>)}
          </select></label>
          <label className="scanner-field">Orientation<select value={draft.orientation} disabled={state.busy}
            onChange={event => setDraft({ ...draft, orientation: event.target.value as PrintPreset["orientation"] })}>
            <option value="portrait">Portrait</option><option value="landscape">Landscape</option>
          </select></label>
          <label className="scanner-field">Color<select value={draft.color} disabled={state.busy}
            onChange={event => setDraft({ ...draft, color: event.target.value as PrintPreset["color"] })}>
            {printColors.map(color => <option value={color} key={color} disabled={!availability[color]}>{printColorLabels[color]}</option>)}
          </select></label>
        </div>
        {!availability[draft.color] && <p className="settings-error" role="alert">Choose an enabled printing option.</p>}
        <SaveActions state={state} label="Save preset" invalid={!draft.name.trim() || !availability[draft.color]}
          cancel={() => { setEditing(null); state.reset(); }} />
      </form>}
  </section>;
}
