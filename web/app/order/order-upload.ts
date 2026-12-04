export const acceptedFileTypes = ".pdf,application/pdf";

// The route transition carries the files in memory until the order page reads them.
let pending: { draft: string; files: File[] } | undefined;
let nextDraft = 0;

export function stageOrderUpload(files: File[]) {
  const draft = String(++nextDraft);
  pending = { draft, files };
  return draft;
}

export function takeOrderUpload(draft: string | undefined) {
  if (!pending || pending.draft !== draft) return undefined;
  const files = pending.files;
  pending = undefined;
  return files;
}
