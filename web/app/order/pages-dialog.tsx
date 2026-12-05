"use client";

import { Check, FileText, Layers, ListOrdered, Plus, X } from "lucide-react";
import { useRef, useState } from "react";
import { usePrintDialog } from "./use-print-dialog";

type PageRangeInput = { id: number; from: string; to: string };
export type PageSelection = { pageRanges: { start: number; end: number }[]; rangeInputs: PageRangeInput[] | null };
type PageFile = { id: string; source: File; pageCount: number } & PageSelection;

function getSelection(rangeInputs: PageRangeInput[] | null, pageCount: number): PageSelection {
  if (!rangeInputs) return { rangeInputs, pageRanges: [{ start: 1, end: pageCount }] };
  const pageRanges = rangeInputs.map(({ from, to }) => ({ start: Number(from), end: Number(to) }));
  pageRanges.sort((a, b) => a.start - b.start);
  const valid = pageRanges.every(({ start, end }, index) => Number.isInteger(start) && Number.isInteger(end)
    && start >= 1 && end >= start && end <= pageCount && (index === 0 || start > pageRanges[index - 1].end));
  return { rangeInputs, pageRanges: valid ? pageRanges : [] };
}

export default function PagesDialog({ files, onApply, onClose }: {
  files: PageFile[];
  onApply: (selections: Record<string, PageSelection>) => void;
  onClose: () => void;
}) {
  const [fileId, setFileId] = useState(files[0].id);
  const [draft, setDraft] = useState<Record<string, PageRangeInput[] | null>>(() =>
    Object.fromEntries(files.map(({ id, rangeInputs }) => [id, rangeInputs])));
  const dialog = useRef<HTMLDialogElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  usePrintDialog(dialog, closeButton);

  const file = files.find(({ id }) => id === fileId) ?? files[0];
  const selections = Object.fromEntries(files.map(({ id, pageCount }) => [id, getSelection(draft[id] ?? null, pageCount)]));
  const counts = Object.fromEntries(files.map(({ id }) => [id,
    selections[id].pageRanges.reduce((sum, { start, end }) => sum + end - start + 1, 0),
  ]));
  const invalid = files.find(({ id }) => !selections[id].pageRanges.length);
  const { rangeInputs, pageRanges } = selections[file.id];
  const chosen = counts[file.id];
  const batch = files.length > 1;
  const totalPages = files.reduce((sum, item) => sum + item.pageCount, 0);
  const totalSelected = files.reduce((sum, { id }) => sum + counts[id], 0);
  const canAddRange = chosen > 0 && chosen < file.pageCount;

  function editRanges(next: PageRangeInput[] | null) {
    setDraft((previous) => ({ ...previous, [file.id]: next }));
  }

  return <dialog ref={dialog} className="pages-dialog" data-batch={batch || undefined} aria-labelledby="pages-dialog-title"
    onCancel={(event) => { event.preventDefault(); onClose(); }}>
    <header className="pages-dialog-header">
      <h2 id="pages-dialog-title">Pages to print</h2>
      <button ref={closeButton} className="flow-button pages-dialog-close" type="button" aria-label="Close" onClick={onClose}>
        <X size={19} aria-hidden="true" />
      </button>
    </header>
    <div className="pages-dialog-content">
      {batch ? <div className="page-file-list" role="group" aria-label="Files">
        {files.map((item) => <button className="flow-button page-file" type="button" key={item.id}
          aria-pressed={file.id === item.id} onClick={() => setFileId(item.id)}>
          <span className="page-file-icon"><FileText size={17} aria-hidden="true" /></span>
          <span><strong>{item.source.name}</strong><small>{item.pageCount === 1 ? "Page 1 included"
            : counts[item.id] === item.pageCount ? `All ${item.pageCount} pages` : `${counts[item.id]} of ${item.pageCount} pages`}</small></span>
        </button>)}
      </div> : <div className="page-file">
        <span className="page-file-icon"><FileText size={19} aria-hidden="true" /></span>
        <span><strong>{file.source.name}</strong><small>{file.pageCount} pages</small></span>
      </div>}
      <div className="pages-dialog-editor" role="group" aria-label={`Pages for ${file.source.name}`}>
        {file.pageCount === 1 ? <p className="pages-dialog-included"><Check size={18} aria-hidden="true" /> Page 1 will print.</p> :
          <div className="order-range-actions">
            <button className="flow-button" type="button" aria-pressed={rangeInputs === null} onClick={() => editRanges(null)}>
              <Layers size={16} aria-hidden="true" /> All pages
            </button>
            <button className="flow-button" type="button" aria-pressed={rangeInputs !== null} onClick={() => {
              if (!rangeInputs) editRanges([{ id: 1, from: "1", to: String(file.pageCount) }]);
            }}><ListOrdered size={16} aria-hidden="true" /> Page range</button>
          </div>}
        {rangeInputs && <div className="order-file-pages">
          {rangeInputs.map((range, index) => <div className="order-range-row" key={range.id}>
            {(["from", "to"] as const).map((bound) => <label key={bound}>
              <span>{bound === "from" ? "From" : "To"}</span>
              <input type="number" inputMode="numeric" min={1} max={file.pageCount} value={range[bound]}
                aria-label={`${bound === "from" ? "From" : "To"} page${index ? `, range ${index + 1}` : ""}`}
                onFocus={(event) => event.currentTarget.select()}
                onChange={(event) => editRanges(rangeInputs.map((current) =>
                  current.id === range.id ? { ...current, [bound]: event.target.value } : current))} />
            </label>)}
            {rangeInputs.length > 1 && <button className="remove-file-button" type="button" aria-label={`Remove range ${index + 1}`}
              onClick={() => editRanges(rangeInputs.filter(({ id }) => id !== range.id))}><X size={16} aria-hidden="true" /></button>}
          </div>)}
          {rangeInputs.every(({ from, to }) => from && to) && !pageRanges.length && <p className="inline-error" role="alert">
            Use pages 1–{file.pageCount} and enter ranges that don’t overlap.
          </p>}
          {(rangeInputs.length > 1 || canAddRange) && <button className="flow-button" type="button" disabled={!canAddRange}
            onClick={() => editRanges([...rangeInputs, { id: Math.max(...rangeInputs.map(({ id }) => id)) + 1, from: "", to: "" }])}>
            <Plus size={15} aria-hidden="true" /> Add range
          </button>}
        </div>}
        {invalid && invalid.id !== file.id && <p className="inline-error" role="alert">Check the page ranges for {invalid.source.name}.</p>}
      </div>
    </div>
    <footer className="pages-dialog-footer">
      <div className="pages-dialog-selection">
        <p role="status">{!invalid && <><strong>{totalSelected === totalPages ? totalSelected : `${totalSelected} of ${totalPages}`}</strong> {totalPages === 1 ? "page" : "pages"} selected</>}</p>
        {batch && Object.values(draft).some(Boolean) && <button className="flow-button" type="button" onClick={() => setDraft({})}>All pages for every file</button>}
      </div>
      <button className="continue-button" type="button" disabled={Boolean(invalid)} onClick={() => onApply(selections)}>Apply pages</button>
    </footer>
  </dialog>;
}
