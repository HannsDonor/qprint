"use client";

import { useEffect, useRef, useState } from "react";
import { assets, parseStorefrontSettings, storefrontImagePath, storefrontLimits,
  type StorefrontAppearance, type StorefrontAsset, type StorefrontSettings } from "@/lib/shop-storefront";

type Images = Partial<Record<StorefrontAsset, File | null>>;
type Draft = { settings: StorefrontSettings; images: Images };
type History = { past: Draft[]; current: Draft; future: Draft[] };

function openDrafts() {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open("qprint-storefront", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("drafts");
    request.onerror = () => reject(request.error);
    request.onsuccess = () => resolve(request.result);
  });
}

async function draftStore(key: string, value?: Draft | null) {
  const db = await openDrafts();
  try {
    return await new Promise<Draft | undefined>((resolve, reject) => {
      const tx = db.transaction("drafts", value === undefined ? "readonly" : "readwrite");
      const store = tx.objectStore("drafts");
      const read = value === undefined ? store.get(key) : undefined;
      if (value === null) store.delete(key);
      else if (value) store.put(value, key);
      tx.oncomplete = () => resolve(read?.result);
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

function historyFor(settings: StorefrontSettings): History {
  return { past: [], current: { settings, images: {} }, future: [] };
}

// Limit the outgoing form even with six photos. The server also validates and re-encodes every upload.
async function prepareImage(file: File, asset: StorefrontAsset) {
  if (!["image/png", "image/jpeg", "image/webp"].includes(file.type) || !file.size || file.size > storefrontLimits.imageBytes) {
    throw new Error("Choose a PNG, JPG or WebP up to 3 MB.");
  }
  const bitmap = await createImageBitmap(file).catch(() => null);
  if (!bitmap) throw new Error("This image could not be opened. Choose another file.");
  try {
    if (bitmap.width * bitmap.height > 25_000_000) throw new Error("Choose an image up to 25 megapixels.");
    const size = asset === "logo" ? 400 : asset === "cover" ? 1600 : 1200;
    const canvas = document.createElement("canvas");
    const scale = Math.min(1, size / Math.max(bitmap.width, bitmap.height));
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Could not prepare the image.");
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    for (const quality of [0.9, 0.76, 0.56]) {
      const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, "image/webp", quality));
      if (blob && blob.size <= (asset === "cover" ? 950000 : 420000)) return new File([blob], asset + ".webp", { type: blob.type });
    }
    throw new Error("Choose a smaller image for this space.");
  } finally { bitmap.close(); }
}

export function useStudio(shopId: number, initial: StorefrontAppearance) {
  const [published, setPublished] = useState(initial);
  const [history, setHistory] = useState(() => historyFor(initial.settings));
  const { current, past, future } = history;
  const { settings, images } = current;
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [draftStatus, setDraftStatus] = useState("");
  const [urls, setUrls] = useState<Partial<Record<StorefrontAsset, string>>>({});
  const last = useRef({ key: "", at: 0 });
  const key = "shop-" + shopId + "-v" + published.revision;
  const dirty = JSON.stringify(settings) !== JSON.stringify(published.settings) || Object.keys(images).length > 0;
  const saveQueue = useRef(Promise.resolve());

  useEffect(() => {
    let active = true;
    const initialKey = "shop-" + shopId + "-v" + initial.revision;
    void draftStore(initialKey).then(draft => {
      if (!active || !draft) return;
      setHistory({ past: [], current: draft, future: [] });
      setNotice("Restored your unpublished changes.");
    }).catch(() => {
      if (active) setDraftStatus("Draft storage unavailable");
    }).finally(() => { if (active) setReady(true); });
    return () => { active = false; };
  }, [initial.revision, shopId]);

  useEffect(() => {
    if (!ready || (!dirty && past.length === 0 && future.length === 0)) return;
    let active = true;
    saveQueue.current = saveQueue.current.then(async () => {
      // Skip superseded snapshots when a slider moves faster than IndexedDB can write.
      if (!active) return;
      try {
        await draftStore(key, dirty ? current : null);
        if (active) setDraftStatus(dirty ? "Draft saved on this device" : "");
      } catch { if (active) setDraftStatus("Draft could not be saved"); }
    });
    return () => { active = false; };
  }, [ready, key, current, dirty, past.length, future.length]);

  useEffect(() => {
    if (!dirty || draftStatus === "Draft saved on this device") return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ""; };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty, draftStatus]);

  useEffect(() => {
    const next: typeof urls = {};
    for (const asset of assets) {
      const file = images[asset];
      if (file) next[asset] = URL.createObjectURL(file);
    }
    const frame = requestAnimationFrame(() => setUrls(next));
    return () => { cancelAnimationFrame(frame); Object.values(next).forEach(url => URL.revokeObjectURL(url)); };
  }, [images]);

  function imageUrl(asset: StorefrontAsset) {
    if (images[asset] !== undefined) return images[asset] === null ? undefined : urls[asset];
    const exists = asset === "logo" ? published.hasLogo : asset === "cover" ? published.hasCover : published.photos.includes(asset);
    return exists ? storefrontImagePath(shopId, asset, published.revision) : undefined;
  }

  function changed() {
    setError(""); setNotice(""); setDraftStatus("Saving draft…");
  }

  function update(patch: Partial<StorefrontSettings>, group = "", edits?: Images) {
    if (busy || !ready) return;
    const now = performance.now();
    const merge = group && last.current.key === group && now - last.current.at < 700;
    last.current = { key: group, at: now };
    changed();
    setHistory(h => ({ past: merge ? h.past : [...h.past.slice(-29), h.current], future: [],
      current: { settings: { ...h.current.settings, ...patch }, images: edits ?? h.current.images } }));
  }

  function travel(back: boolean) {
    if (busy || (back ? !past.length : !future.length)) return;
    last.current.key = "";
    changed();
    setHistory(back ? { current: past.at(-1)!, past: past.slice(0, -1), future: [current, ...future] }
      : { current: future[0], past: [...past, current], future: future.slice(1) });
  }

  async function changeImage(asset: StorefrontAsset, file: File | null) {
    if (!ready || busy) return;
    setBusy(true);
    try {
      const next = file ? await prepareImage(file, asset) : null;
      const captions = { ...settings.captions };
      if (asset !== "logo" && asset !== "cover" && !file) delete captions[asset];
      update({ captions }, "", { ...images, [asset]: next });
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Could not prepare this image.");
    } finally { setBusy(false); }
  }

  async function publish() {
    if (!ready || busy || !dirty) return;
    const next = parseStorefrontSettings(settings);
    if (!next) {
      setError("Check your shop link, social usernames and any incomplete FAQ pairs.");
      return;
    }
    setBusy(true);
    setError(""); setNotice("");
    try {
      const body = new FormData();
      body.set("settings", JSON.stringify(next));
      body.set("revision", String(published.revision));
      for (const asset of assets) {
        const file = images[asset];
        body.set(asset + "Action", file === undefined ? "keep" : file ? "upload" : "remove");
        if (file) body.set(asset, file);
      }
      const response = await fetch("/api/owner/storefront", { method: "PUT", body });
      const result = await response.json().catch(() => null);
      if (!response.ok || !result) throw new Error(result?.error ?? "Could not publish. Try again.");
      await saveQueue.current;
      await draftStore(key, null).catch(() => undefined);
      setPublished(result);
      setHistory(historyFor(result.settings));
      last.current.key = "";
      setNotice("Your storefront is live.");
      setDraftStatus("");
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Could not publish. Try again.");
    } finally { setBusy(false); }
  }

  return { settings, published, error, notice, busy: busy || !ready, dirty, update, imageUrl, changeImage, publish,
    draftStatus: ready ? dirty ? draftStatus : "Published design" : "Opening editor…",
    canUndo: past.length > 0, canRedo: future.length > 0, travel,
    restore: () => update(published.settings, "", {}) };
}

export type Studio = ReturnType<typeof useStudio>;
