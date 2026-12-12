"use client";

import { Check, ChevronLeft, ChevronRight, FileText, Layers, ListOrdered, X } from "lucide-react";
import { useRef, useState } from "react";
import { formatPages, pageNumbers, pageRangeTextLimit, parsePageSelection, type PrintRange } from "@/lib/print-colors";
import { usePrintDialog } from "./use-print-dialog";

export type PageSelection = { pageRanges: PrintRange[]; pageRangeText: string | null };
type PageFile = { id: string; source: File; pageCount: number } & PageSelection;

function getSelection(pageRangeText: string | null, pageCount: number): { selection: PageSelection; error?: string } {
  try {
    const pageRanges = pageRangeText === null ? [{ start: 1, end: pageCount }] : parsePageSelection(pageRangeText, pageCount);
    return { selection: { pageRangeText, pageRanges } };
  } catch (error) {
    return {
      selection: { pageRangeText, pageRanges: [] },
      error: error instanceof Error ? error.message : "Check the page numbers.",
    };
  }
}

const pagesPerGroup = 24;

function PageNumberPicker({ pageCount, ranges, disabled, onToggle }: {
  pageCount: number; ranges: PrintRange[]; disabled: boolean; onToggle: (page: number) => void;
}) {
  const [group, setGroup] = useState(() => Math.floor(((ranges[0]?.start ?? 1) - 1) / pagesPerGroup));
  const first = group * pagesPerGroup + 1;
  const last = Math.min(first + pagesPerGroup - 1, pageCount);

  return <div className="page-number-picker">
    <div className="page-number-grid" role="group" aria-label="Select individual pages">
      {Array.from({ length: last - first + 1 }, (_, index) => {
        const page = first + index;
        const included = ranges.some(({ start, end }) => start <= page && page <= end);
        return <button className="flow-button" type="button" key={page} disabled={disabled}
          aria-label={`Page ${page}`} aria-pressed={included} onClick={() => onToggle(page)}>{page}</button>;
      })}
    </div>
    {pageCount > pagesPerGroup && <div className="page-number-navigation">
      <span aria-live="polite">Pages {first}–{last} of {pageCount}</span>
      <button className="flow-button" type="button" disabled={group === 0} aria-label="Previous page numbers"
        onClick={() => setGroup(group - 1)}><ChevronLeft size={17} aria-hidden="true" /></button>
      <button className="flow-button" type="button" disabled={last === pageCount} aria-label="Next page numbers"
        onClick={() => setGroup(group + 1)}><ChevronRight size={17} aria-hidden="true" /></button>
    </div>}
  </div>;
}

export default function PagesDialog({ files, onApply, onClose }: {
  files: PageFile[];
  onApply: (selections: Record<string, PageSelection>) => void;
  onClose: () => void;
}) {
  const [fileId, setFileId] = useState(files[0].id);
  const [draft, setDraft] = useState<Record<string, string | null>>(() =>
    Object.fromEntries(files.map(({ id, pageRangeText }) => [id, pageRangeText])));
  const dialog = useRef<HTMLDialogElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  usePrintDialog(dialog, closeButton);

  const file = files.find(({ id }) => id === fileId) ?? files[0];
  const results = Object.fromEntries(files.map(({ id, pageCount }) => [id, getSelection(draft[id] ?? null, pageCount)]));
  const counts = Object.fromEntries(files.map(({ id }) => [id,
    results[id].selection.pageRanges.reduce((sum, { start, end }) => sum + end - start + 1, 0),
  ]));
  const invalid = files.find(({ id }) => !counts[id]);
  const { selection: { pageRangeText, pageRanges }, error } = results[file.id];
  const batch = files.length > 1;
  const totalPages = files.reduce((sum, item) => sum + item.pageCount, 0);
  const totalSelected = files.reduce((sum, { id }) => sum + counts[id], 0);

  function editPages(next: string | null) {
    setDraft((previous) => ({ ...previous, [file.id]: next }));
  }

  function togglePage(page: number) {
    const pages = pageNumbers(pageRanges);
    const next = pages.includes(page) ? pages.filter((selected) => selected !== page) : [...pages, page].sort((a, b) => a - b);
    editPages(formatPages(next));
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
          <span><strong>{item.source.name}</strong><small>{counts[item.id] === 0 ? "Choose pages"
            : item.pageCount === 1 ? "Page 1 included" : counts[item.id] === item.pageCount ? `All ${item.pageCount} pages`
              : `${counts[item.id]} of ${item.pageCount} pages`}</small></span>
        </button>)}
      </div> : <div className="page-file">
        <span className="page-file-icon"><FileText size={19} aria-hidden="true" /></span>
        <span><strong>{file.source.name}</strong><small>{file.pageCount} pages</small></span>
      </div>}
      <div className="pages-dialog-editor" role="group" aria-label={`Pages for ${file.source.name}`}>
        {file.pageCount === 1 && pageRangeText === null ? <p className="pages-dialog-included"><Check size={18} aria-hidden="true" /> Page 1 will print.</p> :
          <div className="order-range-actions">
            <button className="flow-button" type="button" aria-pressed={pageRangeText === null} onClick={() => editPages(null)}>
              <Layers size={16} aria-hidden="true" /> All pages
            </button>
            <button className="flow-button" type="button" aria-pressed={pageRangeText !== null} onClick={() => {
              if (pageRangeText === null) editPages("");
            }}><ListOrdered size={16} aria-hidden="true" /> Custom pages</button>
          </div>}
        {pageRangeText !== null && <div className="order-file-pages">
          <label htmlFor="document-page-selection">Pages to include</label>
          <input id="document-page-selection" type="text" value={pageRangeText} placeholder="e.g. 1, 5, 8–10"
            maxLength={pageRangeTextLimit(file.pageCount)} autoComplete="off" aria-invalid={Boolean(error)}
            aria-describedby={error ? "page-selection-help page-selection-error" : "page-selection-help"}
            onChange={(event) => editPages(event.target.value)} />
          <p id="page-selection-help">Tap pages below or enter numbers and ranges separated by commas.</p>
          {error && <p className="inline-error" id="page-selection-error" role="alert">{error}</p>}
          <PageNumberPicker key={file.id} pageCount={file.pageCount} ranges={pageRanges} disabled={Boolean(error)} onToggle={togglePage} />
        </div>}
      </div>
    </div>
    <footer className="pages-dialog-footer">
      <div className="pages-dialog-selection">
        <p role="status">{invalid ? <>Check pages for <strong>{invalid.source.name}</strong>.</> :
          <><strong>{totalSelected === totalPages ? totalSelected : `${totalSelected} of ${totalPages}`}</strong> {totalPages === 1 ? "page" : "pages"} selected</>}</p>
        {batch && Object.values(draft).some((value) => value !== null) && <button className="flow-button" type="button" onClick={() => setDraft({})}>All pages for every file</button>}
      </div>
      <button className="continue-button" type="button" disabled={Boolean(invalid)}
        onClick={() => onApply(Object.fromEntries(files.map(({ id }) => [id, results[id].selection])))}>Apply pages</button>
    </footer>
  </dialog>;
}
