"use client";

import { useState, type FormEvent } from "react";
import type { PrintSettingsEditorData } from "@/lib/order-print-settings";
import { pageRangeTextLimit, printColorLabels, printColors } from "@/lib/print-colors";
import { printPaperSizes } from "@/lib/print-pdf";

export default function EditOrder({ jobCode, qrToken }: { jobCode: string; qrToken: string }) {
  const [editor, setEditor] = useState<PrintSettingsEditorData | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);

  async function send(action: "read" | "save", values?: object) {
    setBusy(true);
    setError("");
    setSaved(false);
    try {
      const response = await fetch("/api/orders/settings", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, jobCode, qrToken, ...values }),
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error ?? "Could not update your order.");
      setEditor(action === "read" ? body : null);
      setSaved(action === "save");
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Could not update your order.");
    } finally {
      setBusy(false);
    }
  }

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editor || busy) return;
    const fields = new FormData(event.currentTarget);
    void send("save", {
      revision: editor.revision, paper: fields.get("paper") ?? editor.settings.paper_size, orientation: fields.get("orientation") ?? editor.settings.orientation,
      color: fields.get("color"), copies: Number(fields.get("copies") ?? editor.settings.copies),
      ...(editor.settings.paper_sizes ? {} : { files: fields.getAll("pages") }),
    });
  }

  return <div className="track-action">
    {editor ? <form className="track-edit" onSubmit={save}>
      <div className="track-edit-fields">
        {editor.settings.paper_sizes ? <p>Paper: {editor.settings.paper_sizes.join(" / ")}</p> : <label>Paper<select name="paper" defaultValue={editor.settings.paper_size} disabled={busy}>
          {printPaperSizes.map((paper) => <option key={paper}>{paper}</option>)}
        </select></label>}
        {editor.settings.per_file_settings ? <p>Layout and copies use the settings saved for each file.</p> : <label>Orientation<select name="orientation" defaultValue={editor.settings.orientation} disabled={busy}>
          <option value="portrait">Portrait</option><option value="landscape">Landscape</option>
        </select></label>}
        <label>Color<select name="color" defaultValue={editor.settings.color_mode === "mixed" ? "keep" : editor.settings.color_mode} disabled={busy}>
          {editor.settings.color_mode === "mixed" && <option value="keep">Keep existing page colors</option>}
          {printColors.map((color) => <option key={color} value={color}>{printColorLabels[color]}</option>)}
        </select></label>
        {!editor.settings.per_file_settings && <label>Copies<input name="copies" type="number" min={1} max={999} required defaultValue={editor.settings.copies} disabled={busy} /></label>}
      </div>
      {!editor.settings.paper_sizes && <><p>Enter page numbers or ranges, for example 1–3, 5.</p>
      {editor.files.map((file) => <label key={file.id}>Pages to print from {file.name} ({file.pages})
        <input name="pages" required maxLength={pageRangeTextLimit(file.pages)} defaultValue={file.selection} disabled={busy} />
      </label>)}</>}
      <div className="track-edit-actions">
        <button className="flow-button" type="submit" disabled={busy}>{busy ? "Saving" : "Save changes"}</button>
        <button className="flow-button track-edit-cancel" type="button" disabled={busy} onClick={() => { setEditor(null); setError(""); }}>Cancel</button>
      </div>
    </form> : <button className="flow-button" type="button" disabled={busy} onClick={() => void send("read")}>{busy ? "Loading" : "Edit order"}</button>}
    {saved && <p role="status">Changes saved. Use the same order QR.</p>}
    {error && <p className="inline-error" role="alert">{error}</p>}
  </div>;
}
