import { useRef, useState } from "react";
import { X } from "lucide-react";
import { usePrintDialog } from "./use-print-dialog";

export default function CopyFileSettings({ files, onApply, onClose }: {
  files: { id: string; source: File }[];
  onApply: (sourceId: string, targetIds: string[]) => void;
  onClose: () => void;
}) {
  const [sourceId, setSourceId] = useState(files[0].id);
  const [targets, setTargets] = useState<string[]>([]);
  const dialog = useRef<HTMLDialogElement>(null);
  const close = useRef<HTMLButtonElement>(null);
  usePrintDialog(dialog, close);

  return <dialog ref={dialog} className="pages-dialog" aria-labelledby="copy-file-title"
    onCancel={(event) => { event.preventDefault(); onClose(); }}>
    <header className="pages-dialog-header">
      <h2 id="copy-file-title">Copy file settings</h2>
      <button className="flow-button pages-dialog-close" ref={close} type="button" aria-label="Close" onClick={onClose}><X size={18} aria-hidden="true" /></button>
    </header>
    <div className="pages-dialog-content copy-file-content">
      <p>Copy paper size, orientation, print mode, and copies. Page selections and individual page colors stay with each file.</p>
      <label>Copy from
        <select value={sourceId} onChange={(event) => {
          const next = event.target.value;
          setSourceId(next);
          setTargets((previous) => previous.filter((id) => id !== next));
        }}>
          {files.map(({ id, source }) => <option key={id} value={id}>{source.name}</option>)}
        </select>
      </label>
      <fieldset>
        <legend>Apply to</legend>
        {files.filter(({ id }) => id !== sourceId).map(({ id, source }) => <label key={id}>
          <input type="checkbox" checked={targets.includes(id)} onChange={(event) => {
            const checked = event.target.checked;
            setTargets((previous) => checked ? [...previous, id] : previous.filter((target) => target !== id));
          }} /> {source.name}
        </label>)}
      </fieldset>
    </div>
    <footer className="pages-dialog-footer">
      <button className="continue-button" type="button" disabled={!targets.length} onClick={() => onApply(sourceId, targets)}>Apply settings</button>
    </footer>
  </dialog>;
}
