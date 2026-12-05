import { useState, type FormEvent, type ReactNode } from "react";
import { Minus, Plus, Settings2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { PrintQueueData } from "@/lib/print-queue";

export default function ReaderSetup({ monitor, printer, selectable, onChange, children }: {
  monitor: PrintQueueData["monitor"]; printer: PrintQueueData["printer"]; selectable?: boolean; onChange: () => void;
  children?: ReactNode;
}) {
  const [choice, setChoice] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const selected = printer?.switchingTo ?? printer?.name;
  const name = choice || selected || "";

  async function changePrinter(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving || !printer?.installed?.includes(name) || name === selected) return;
    setSaving(true);
    setError("");
    try {
      const response = await fetch("/api/owner/queue/reader/select", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ printerName: name }),
      });
      if (!response.ok) throw new Error((await response.json().catch(() => null))?.error ?? "Could not change printers.");
      setChoice("");
      onChange();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Could not change printers.");
    } finally {
      setSaving(false);
    }
  }

  return <details className="printer-settings">
    <summary>
      <span><Settings2 size={17} aria-hidden="true" /> Printer settings</span>
      <Plus className="printer-settings-expand" size={16} aria-hidden="true" />
      <Minus className="printer-settings-collapse" size={16} aria-hidden="true" />
    </summary>
    <div className="printer-settings-body">
      {selectable && printer?.installed ? <form className="printer-settings-grid" onSubmit={changePrinter}>
        <label className="scanner-field">Printer
          <select value={name} disabled={saving} onChange={(event) => setChoice(event.target.value)}>
            {!printer.installed.includes(name) && <option value={name} disabled>Choose a printer</option>}
            {printer.installed.map((item) => <option key={item} value={item}>{item}</option>)}
          </select>
        </label>
        <Button type="submit" variant="outline" disabled={saving || name === selected || !printer.installed.includes(name)}>
          {saving ? "Saving…" : "Use this printer"}
        </Button>
        {error && <p className="scanner-error" role="alert">{error}</p>}
      </form> : monitor === "unavailable"
        ? <p>Printer setup is unavailable. Contact whoever set up QPrint for your shop.</p>
        : monitor === "unpaired"
          ? <p>Open QPrint printer setup on the shop computer. Choose a printer and select <strong>Approve printer</strong> in your browser.</p>
          : !printer
            ? <p>Make sure the shop computer and printer are on. QPrint reconnects automatically.</p>
            : null}
      {children}
    </div>
  </details>;
}
