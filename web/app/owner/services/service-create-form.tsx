"use client";

import { useState, type FormEvent } from "react";
import { printColors, printColorLabels } from "@/lib/print-colors";
import { parsePrintRates, type PrintRates } from "@/lib/print-rates";
import { SaveActions, ShopPrintSwitch, useSettingsSave } from "./settings-controls";

export default function ServiceCreateForm({ rates, onSaved }: { rates: PrintRates; onSaved: (rates: PrintRates) => void }) {
  const [prices, setPrices] = useState(rates.prices);
  const [availability, setAvailability] = useState(rates.availability);
  const state = useSettingsSave(printColors.some(mode =>
    prices[mode] !== rates.prices[mode] || availability[mode] !== rates.availability[mode]));
  const parsed = parsePrintRates({ prices, availability });

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!state.dirty || "error" in parsed) return;
    void state.save(async () => {
      const response = await fetch("/api/owner/services", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(parsed),
      });
      if (!response.ok) throw new Error((await response.json().catch(() => null))?.error ?? "Could not save printing prices.");
      setPrices(parsed.prices);
      onSaved(parsed);
    });
  }

  return <section className="owner-settings-panel" aria-labelledby="print-rates-title">
    <h3 id="print-rates-title">Printing prices</h3>
    <p>Set a price per page. Turning an option off keeps its price.</p>
    <form className="shop-print-form" onSubmit={submit} aria-busy={state.busy} onChange={state.reset}>
      {printColors.map(mode => <div className="print-rate-field" key={mode}>
        <ShopPrintSwitch label={printColorLabels[mode]} checked={availability[mode]} disabled={state.busy}
          onChange={enabled => {
            setAvailability({ ...availability, [mode]: enabled });
            if (!enabled) setPrices({ ...prices, [mode]: rates.prices[mode] });
          }} />
        <label className="print-rate-input">
          <span aria-hidden="true">₱</span>
          <input type="number" min="0.01" max="99999999.99" step="0.01" inputMode="decimal" required
            aria-label={printColorLabels[mode] + " price per page"} disabled={state.busy || !availability[mode]}
            value={prices[mode]} onChange={event => setPrices({ ...prices, [mode]: event.target.value })} />
        </label>
      </div>)}
      {"error" in parsed && <p className="settings-error" role="alert">{parsed.error}</p>}
      <SaveActions state={state} label="Save prices" invalid={"error" in parsed} />
    </form>
  </section>;
}
