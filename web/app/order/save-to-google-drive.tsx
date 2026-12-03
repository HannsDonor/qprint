"use client";

import { useEffect, useRef, useState } from "react";
import { loadGoogleDriveClient, requestGoogleDriveToken, saveOriginalsToDrive, type DriveSaveBatch } from "@/lib/google-drive";

type Phase = "closed" | "loading" | "ready" | "authorizing" | "saving" | "complete";

export default function SaveToGoogleDrive({ clientId, files }: { clientId: string; files: readonly File[] }) {
  const [phase, setPhase] = useState<Phase>("closed");
  const [savedCount, setSavedCount] = useState(0);
  const [error, setError] = useState("");
  const batch = useRef<DriveSaveBatch>({ savedCount: 0 });
  const pending = useRef<AbortController | null>(null);

  useEffect(() => () => {
    const request = pending.current;
    pending.current = null;
    request?.abort();
  }, []);

  async function handleSave() {
    if (pending.current) return;
    const request = new AbortController();
    pending.current = request;
    setError("");

    try {
      if (phase === "closed") {
        setPhase("loading");
        await loadGoogleDriveClient();
        if (pending.current === request) setPhase("ready");
        return;
      }

      setPhase("authorizing");
      const token = await requestGoogleDriveToken(clientId, request.signal);
      request.signal.throwIfAborted();
      setPhase("saving");
      await saveOriginalsToDrive(files, token, batch.current, request.signal, (count) => {
        if (pending.current === request) setSavedCount(count);
      });
      if (pending.current === request) setPhase("complete");
    } catch (failure) {
      if (pending.current !== request) return;
      setPhase(phase);
      setError(request.signal.aborted
        ? "Save canceled. Any copies already saved stay in your Drive."
        : failure instanceof Error ? failure.message : "Could not save to Google Drive. Try again.");
    } finally {
      if (pending.current === request) pending.current = null;
    }
  }

  const busy = phase === "loading" || phase === "authorizing" || phase === "saving";
  const buttonText = {
    closed: "Save a copy to Google Drive",
    loading: "Loading Google Drive…",
    ready: savedCount ? "Choose Google account and continue" : "Choose Google account and save",
    authorizing: "Waiting for Google…",
    saving: "Saving to Google Drive…",
  };

  return (
    <div className="drive-copy">
      {phase !== "complete" && <>
        <div className="drive-copy-actions">
          <button className="flow-button" type="button" disabled={busy} onClick={handleSave}>{buttonText[phase]}</button>
          {phase === "saving" && <button className="flow-button" type="button" onClick={() => pending.current?.abort()}>Cancel save</button>}
        </div>
      </>}
      <div role="status">
        {(phase === "saving" || (phase === "ready" && savedCount > 0)) && <p>{savedCount} of {files.length} saved to Google Drive.</p>}
        {phase === "complete" && <p className="drive-copy-complete">{files.length === 1 ? "Your file was" : "Your files were"} saved to Google Drive.</p>}
      </div>
      {error && <p className="inline-error" role="alert">{error}</p>}
    </div>
  );
}
