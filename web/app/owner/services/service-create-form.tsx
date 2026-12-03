"use client";

import { CircleCheck } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";

type InitialPrices = { black_white: string; colored: string };

const printModes = [
  { key: "black_white", label: "Black & white" },
  { key: "colored", label: "Color" },
] as const;

export default function ServiceCreateForm({ initialPrices }: { initialPrices: InitialPrices }) {
  const router = useRouter();
  const [prices, setPrices] = useState(initialPrices);
  const [savedPrices, setSavedPrices] = useState(initialPrices);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [savedThisVisit, setSavedThisVisit] = useState(false);
  const hasChanges = prices.black_white !== savedPrices.black_white || prices.colored !== savedPrices.colored;
  const hasSavedPrice = Number(savedPrices.black_white) > 0 || Number(savedPrices.colored) > 0;

  function updatePrice(mode: keyof InitialPrices, value: string) {
    setError("");
    setPrices((current) => ({ ...current, [mode]: value }));
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !hasChanges) return;
    setError("");
    setBusy(true);
    try {
      const response = await fetch("/api/owner/services", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ prices }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error ?? "Could not save printing prices.");
      setSavedPrices(prices);
      setSavedThisVisit(true);
      router.refresh();
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : "Could not save printing prices.");
    } finally {
      setBusy(false);
    }
  }

  return <form className="print-rates-form" onSubmit={submit} aria-busy={busy}>
    <p id="print-rate-help" className="print-rate-help">Enter ₱0.00 to turn off a printing option.</p>
    <div className="print-rates-fields">
      {printModes.map(({ key, label }) => <div className="print-rate-field" key={key}>
        <label htmlFor={`rate-${key}`}>{label}</label>
        <div className="print-rate-input">
          <span aria-hidden="true">₱</span>
          <input id={`rate-${key}`} type="number" min="0" max="99999999.99" step="0.01" inputMode="decimal" required disabled={busy}
            value={prices[key]} onChange={(event) => updatePrice(key, event.target.value)}
            aria-describedby="print-rate-help" placeholder="0.00" />
        </div>
      </div>)}
    </div>
    {error && <p className="service-form-error" role="alert">{error}</p>}
    <div className="service-form-footer">
      <div className="service-price-status" role="status" aria-atomic="true">
        {!busy && hasChanges && <span>Unsaved changes</span>}
        {!busy && !hasChanges && (savedThisVisit || hasSavedPrice) && (
          <span className="service-price-saved"><CircleCheck size={21} aria-hidden="true" /> Prices saved</span>
        )}
      </div>
      <button className="service-submit" type="submit" disabled={busy || !hasChanges}>
        {busy ? "Saving…" : "Save prices"}
      </button>
    </div>
  </form>;
}
