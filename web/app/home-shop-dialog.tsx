"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import type { readPublicStorefront } from "@/lib/shop-storefront-data";

type Storefront = NonNullable<Awaited<ReturnType<typeof readPublicStorefront>>>;
type Result = { data: Storefront; StorefrontView: typeof import("@/components/shop-storefront").default } | { error: string };
type ShopLoad = { result: Result | null; request: Promise<Result>; freshUntil: number };

const shopLoads = new Map<number, ShopLoad>();
const shopFreshnessMs = 10_000;

async function fetchShop(shopId: number): Promise<Result> {
  try {
    const [response, { default: StorefrontView }] = await Promise.all([
      fetch(`/api/shop/${shopId}`, { signal: AbortSignal.timeout(12_000) }),
      import("@/components/shop-storefront"),
    ]);
    if (response.ok) return { data: await response.json() as Storefront, StorefrontView };
    if (response.status === 404) return { error: "This print shop could not be found." };
  } catch { /* Retry on the next open. */ }
  return { error: "Could not load this print shop." };
}

export function loadHomeShop(shopId: number) {
  const cached = shopLoads.get(shopId);
  if (cached && cached.freshUntil > Date.now()) return cached;
  shopLoads.delete(shopId);
  const load: ShopLoad = { result: null, request: fetchShop(shopId), freshUntil: Infinity };
  shopLoads.set(shopId, load);
  if (shopLoads.size > 4) shopLoads.delete(shopLoads.keys().next().value!);
  void load.request.then((result) => {
    load.result = result;
    load.freshUntil = Date.now() + shopFreshnessMs;
    if ("error" in result && shopLoads.get(shopId) === load) shopLoads.delete(shopId);
  });
  return load;
}

export default function HomeShopDialog({ load, name, address, onClose }: {
  load: ShopLoad; name: string; address: string; onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [result, setResult] = useState(load.result);
  const [showLoading, setShowLoading] = useState(false);

  useLayoutEffect(() => {
    const element = dialog.current;
    if (!element?.isConnected) return;
    const previousOverflow = document.body.style.overflow;
    if (element.open && !element.matches(":modal")) element.close();
    if (!element.open) element.showModal();
    document.body.style.overflow = "hidden";
    return () => {
      if (element.open) element.close();
      document.body.style.overflow = previousOverflow;
    };
  }, []);

  useEffect(() => {
    let active = true;
    const timer = load.result ? undefined : window.setTimeout(() => setShowLoading(true), 180);
    void load.request.then((value) => {
      window.clearTimeout(timer);
      if (active) setResult(value);
    });
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [load]);

  function dismiss() {
    dialog.current?.close();
    onClose();
  }

  return <dialog ref={dialog} className="home-shop-dialog" aria-label={name}
    onCancel={(event) => {
      event.preventDefault();
      dismiss();
    }}
    onClick={(event) => {
      if (event.target === event.currentTarget) dismiss();
    }}>
    <div className="home-shop-dialog-content">
      <div className="home-shop-dialog-controls">
        <button type="button" className="home-button home-shop-dialog-close" aria-label="Close shop details"
          onClick={dismiss}>
          <X size={21} aria-hidden="true" />
        </button>
      </div>
      <div className="home-shop-dialog-body">
        {!result ? <div className="home-shop-dialog-preview">
          <h2>{name}</h2>
          <p>{address}</p>
          {showLoading && <p role="status">Loading print shop…</p>}
        </div>
          : "data" in result ? <result.StorefrontView {...result.data} embedded />
          : <p className="home-shop-dialog-message" role="alert">{result.error}</p>}
      </div>
    </div>
  </dialog>;
}
