"use client";

import Link from "next/link";
import { useSyncExternalStore } from "react";
import QPrintBrand from "@/components/qprint-brand";
import LiveOrder from "./live-order";
import "../order/order-flow.css";

function subscribeToHash(refresh: () => void) {
  window.addEventListener("hashchange", refresh);
  return () => window.removeEventListener("hashchange", refresh);
}

export default function TrackOrder() {
  const hash = useSyncExternalStore(subscribeToHash, () => window.location.hash, () => "");
  return <main className="order-page track-page">
    <header className="qp-topbar">
      <QPrintBrand />
      <Link href="/#find-a-shop" className="qp-nav-action">Find shops</Link>
    </header>
    <div className="order-shell track-shell">
      <LiveOrder key={hash} hash={hash} />
    </div>
  </main>;
}
