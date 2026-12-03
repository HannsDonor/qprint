"use client";

import { useEffect, useState } from "react";
import type { PrintColor } from "@/lib/print-colors";
import { estimatePrintTotal } from "@/lib/print-estimate";
import type { PrintShop } from "@/lib/print-shops";
import { nextOpeningMessage } from "@/lib/shop-hours";

const money = new Intl.NumberFormat("en-PH", { style: "currency", currency: "PHP" });

export default function PrintEstimates({ paper, pages, copies }: {
  paper: string; pages: Record<PrintColor, number>; copies: number;
}) {
  const [shops, setShops] = useState<PrintShop[] | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    async function loadRates() {
      try {
        const response = await fetch("/api/shops?view=print-order", { signal: controller.signal, cache: "no-store" });
        if (!response.ok) return;
        const result = await response.json();
        if (!controller.signal.aborted && Array.isArray(result.shops)) setShops(result.shops);
      } catch {
        // The customer can still create the order if the shop directory is unavailable.
      }
    }
    void loadRates();
    return () => controller.abort();
  }, []);

  if (!shops) return null;
  const estimates = shops.flatMap((shop) => {
    const printer = shop.live?.printer;
    if (printer && (!printer.paperSizes.includes(paper) || (pages.colored > 0 && !printer.color))) return [];
    const total = estimatePrintTotal(shop.prices, paper, pages, copies);
    return total === null ? [] : [{ shop, total, confirmed: Boolean(shop.live?.available && printer) }];
  }).sort((a, b) => Number(b.shop.availability.open) - Number(a.shop.availability.open)
    || Number(b.confirmed) - Number(a.confirmed)
    || (a.shop.live?.orders ?? Infinity) - (b.shop.live?.orders ?? Infinity)
    || a.total - b.total).slice(0, 3);
  return <section className="order-price-estimates" aria-labelledby="order-price-estimates-title">
    <h3 id="order-price-estimates-title">Print shops</h3>
    {estimates.length ? <ul>
      {estimates.map(({ shop, total, confirmed }) => {
        const ahead = shop.live?.orders ?? 0;
        const wait = ahead === 0 ? "No orders ahead" : `${ahead} ${ahead === 1 ? "order" : "orders"} ahead`;
        return <li key={shop.id}>
          <span><strong>{shop.name}</strong><small>{shop.address}</small>
            <small>{!shop.availability.open ? nextOpeningMessage(shop.availability.opensAt)
              : confirmed ? wait : "Check printer availability with the shop"}</small>
          </span>
          <b>{money.format(total / 100)}</b>
        </li>;
      })}
    </ul> : <p>No open shop shows matching prices and print settings right now.</p>}
    {estimates.length > 0 && <small>Prices are estimates.</small>}
  </section>;
}
