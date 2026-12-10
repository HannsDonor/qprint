"use client";

import dynamic from "next/dynamic";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import type { readPublicStorefront } from "@/lib/shop-storefront-data";

type Storefront = NonNullable<Awaited<ReturnType<typeof readPublicStorefront>>>;
type Result = { data: Storefront } | { error: string };

const ShopStorefront = dynamic(() => import("@/components/shop-storefront"), {
  loading: () => <p className="home-shop-dialog-message" role="status">Loading print shop…</p>,
});

export default function HomeShopDialog({ shopId, name, onClose }: {
  shopId: number; name: string; onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [result, setResult] = useState<Result | null>(null);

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
    const request = new AbortController();
    fetch(`/api/shop/${shopId}`, { signal: request.signal })
      .then(async (response) => {
        if (response.ok) return { data: await response.json() as Storefront };
        return { error: response.status === 404 ? "This print shop could not be found." : "Could not load this print shop." };
      })
      .then((value) => { if (!request.signal.aborted) setResult(value); })
      .catch(() => {
        if (!request.signal.aborted) setResult({ error: "Could not load this print shop." });
      });
    return () => request.abort();
  }, [shopId]);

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
        {!result ? <p className="home-shop-dialog-message" role="status">Loading print shop…</p>
          : "data" in result ? <ShopStorefront {...result.data} embedded />
          : <p className="home-shop-dialog-message" role="alert">{result.error}</p>}
      </div>
    </div>
  </dialog>;
}
