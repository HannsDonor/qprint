import { useId, useState, type FormEvent } from "react";
import { ChevronDown, FileSearch } from "lucide-react";
import { oppositePrintColor, parseColorPages, printColorLabels, type PrintColor } from "@/lib/print-colors";

export default function PageColorPicker({ name, pages, defaultColor, overrides, initiallyOpen, disabled, onChange, onPreview }: {
  name: string;
  pages: number[];
  defaultColor: PrintColor;
  overrides: Record<number, PrintColor> | undefined;
  initiallyOpen: boolean;
  disabled: boolean;
  onChange: (pages: number[], color: PrintColor | null) => void;
  onPreview: () => void;
}) {
  const [input, setInput] = useState("");
  const [error, setError] = useState("");
  const errorId = useId();
  const otherColor = oppositePrintColor(defaultColor);
  const otherLabel = printColorLabels[otherColor].toLowerCase();
  const marked = pages.filter((page) => overrides?.[page] === otherColor).length;

  function markPages(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    try {
      const selected = parseColorPages(input, pages);
      if (!selected.length) return;
      onChange(selected, otherColor);
      setInput("");
      setError("");
    } catch (failure) {
      setError((failure as Error).message);
    }
  }

  return (
    <details className="page-color-file" open={initiallyOpen || undefined}>
      <summary>
        <strong>{name}</strong>
        <span>{marked ? `${marked} ${otherLabel}` : `${pages.length} selected`}</span>
        <ChevronDown size={18} aria-hidden="true" />
      </summary>
      <div className="page-color-file-body">
        <button className="flow-button page-color-preview" type="button" aria-haspopup="dialog" onClick={onPreview}>
          <FileSearch size={17} aria-hidden="true" /> Preview and mark pages
        </button>
        <div className="page-color-grid" role="group" aria-label={`Mark ${otherLabel} pages in ${name}`}>
          {pages.map((page) => <label key={page} className="page-color-check">
            <input type="checkbox" disabled={disabled} checked={overrides?.[page] === otherColor}
              onChange={(event) => onChange([page], event.target.checked ? otherColor : null)} />
            <span>Page {page}</span>
          </label>)}
        </div>
        {pages.length > 1 && <>
          <form className="page-color-range" onSubmit={markPages}>
            <label className="settings-group">
              <span className="field-label">Mark a range</span>
              <input type="text" disabled={disabled} value={input} placeholder="e.g. 2, 5–8" maxLength={1400}
                aria-invalid={Boolean(error)} aria-describedby={error ? errorId : undefined}
                onChange={(event) => { setInput(event.target.value); setError(""); }} />
            </label>
            <button className="flow-button" type="submit" disabled={disabled || !input.trim()}>Mark pages</button>
          </form>
          {error && <p id={errorId} className="inline-error" role="alert">{error}</p>}
        </>}
      </div>
    </details>
  );
}
