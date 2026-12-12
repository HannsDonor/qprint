import { useMemo, useSyncExternalStore } from "react";

const key = "qprint-saved-order-link";
const prefix = `${key}:`;

type SavedOrderLink = { path: string; expiresAt: string; pending: boolean; savedAt: number };

function subscribe(refresh: () => void) {
  window.addEventListener("storage", refresh);
  window.addEventListener(key, refresh);
  return () => {
    window.removeEventListener("storage", refresh);
    window.removeEventListener(key, refresh);
  };
}

function readSavedLink(storageKey: string): SavedOrderLink | null {
  try {
    const saved = JSON.parse(window.localStorage.getItem(storageKey) ?? "null");
    if (typeof saved?.path === "string" && /^\/track#jobCode=QP-[A-F0-9]{10}&token=[\w-]{43}$/i.test(saved.path)
      && typeof saved.expiresAt === "string" && Date.parse(saved.expiresAt) > Date.now()) {
      return { path: saved.path, expiresAt: saved.expiresAt, pending: saved.pending === true, savedAt: Number(saved.savedAt) || 0 };
    }
  } catch { /* Storage can be blocked or cleared. */ }
  return null;
}

function savedOrderSnapshot() {
  try {
    const orders = new Map<string, SavedOrderLink>();
    for (const storageKey of Object.keys(window.localStorage)) {
      if (storageKey !== key && !storageKey.startsWith(prefix)) continue;
      const saved = readSavedLink(storageKey);
      if (saved && (!orders.has(saved.path) || storageKey !== key)) orders.set(saved.path, saved);
    }
    return JSON.stringify([...orders.values()].sort((a, b) => b.savedAt - a.savedAt));
  } catch { return "[]"; }
}

export function useSavedOrderLinks() {
  const snapshot = useSyncExternalStore(subscribe, savedOrderSnapshot, () => "[]");
  return useMemo(() => JSON.parse(snapshot) as SavedOrderLink[], [snapshot]);
}

export function saveOrderLink(path: string, expiresAt: string, { pending = false, onlyIfSaved = false } = {}) {
  const storageKey = prefix + path;
  const previous = readSavedLink(storageKey);
  const legacy = readSavedLink(key)?.path === path;
  if (onlyIfSaved && !previous && !legacy) return;
  if (previous?.expiresAt === expiresAt && previous.pending === pending) return;
  window.localStorage.setItem(storageKey, JSON.stringify({ path, expiresAt, pending, savedAt: previous?.savedAt ?? Date.now() }));
  if (legacy) window.localStorage.removeItem(key);
  window.dispatchEvent(new Event(key));
}

export function removeOrderLink(path: string) {
  window.localStorage.removeItem(prefix + path);
  if (readSavedLink(key)?.path === path) window.localStorage.removeItem(key);
  window.dispatchEvent(new Event(key));
}
