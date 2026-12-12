"use client";

import { useEffect, useState } from "react";
import QPrintBrand from "@/components/qprint-brand";

type Display = { shopName: string; entries: { code: string; status: string }[]; ready: string[] };

export default function CounterDisplay({ initialShop }: { initialShop: string }) {
  const [data, setData] = useState<Display | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    let timer: number | undefined;
    async function refresh() {
      try {
        const response = await fetch("/api/owner/queue/display", { signal: controller.signal, cache: "no-store" });
        const body = await response.json();
        if (!response.ok) throw new Error(body.error);
        if (!controller.signal.aborted) { setData(body); setError(""); }
      } catch (failure) {
        if (!controller.signal.aborted) setError(failure instanceof Error ? failure.message : "Could not refresh the display.");
      }
      if (!controller.signal.aborted) timer = window.setTimeout(() => void refresh(), 4_000);
    }
    void refresh();
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, []);
  return <main className="pickup-display qp-page-art">
    <header className="qp-topbar"><QPrintBrand /></header>
    <div className="pickup-display-content">
      <h1>{data?.shopName ?? initialShop}</h1>
      {error && <p role="alert">{error}</p>}
      <div className="pickup-display-grid">
        <section><h2>Ready for pickup</h2><ul>{data?.ready.map((code) => <li key={code}><strong>{code}</strong></li>)}</ul>
          {data && !data.ready.length && <p>No orders ready yet.</p>}</section>
        <section><h2>In progress</h2><ul>{data?.entries.map(({ code, status }) => <li key={code}><strong>{code}</strong><span>{status}</span></li>)}</ul>
          {data && !data.entries.length && <p>No orders waiting.</p>}</section>
      </div>
    </div>
  </main>;
}
