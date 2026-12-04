"use client";

import { useEffect, useState } from "react";
import type { PrintColor } from "@/lib/print-colors";
import { estimatePrintTotal } from "@/lib/print-estimate";
import type { PrintShop } from "@/lib/print-shops";
import { nextOpeningMessage } from "@/lib/shop-hours";

const money = new Intl.NumberFormat("en-PH", { style: "currency", currency: "PHP" });

export default function PrintEstimates({ paper, pages, copies, preferredShopId }: {
  paper: string; pages: Record<PrintColor, number>; copies: number; preferredShopId?: number;
}) {
  const [shops, setShops] = useState<PrintShop[] | null>();
  useEffect(() => {
    const controller = new AbortController();
    async function loadRates() {
      try {
        const response = await fetch("/api/shops?view=print-order", { signal: controller.signal, cache: "no-store" });
        if (!response.ok) throw new Error("Prices are unavailable.");
        const result = await response.json();
        if (!Array.isArray(result.shops)) throw new Error("Prices are unavailable.");
        if (!controller.signal.aborted) setShops(result.shops);
      } catch {
        if (!controller.signal.aborted) setShops(null);
      }
    }
    void loadRates();
    return () => controller.abort();
  }, []);

  const preferred = shops?.find((shop) => shop.id === preferredShopId);
  function printerSupports(shop: PrintShop) {
    const printer = shop.live?.printer;
    return !printer || (printer.paperSizes.includes(paper) && (pages.colored === 0 || printer.color));
  }
  const preferredTotal = preferred ? estimatePrintTotal(preferred.prices, paper, pages, copies) : null;
  const estimates = shops?.flatMap((shop) => {
    if (shop.id === preferredShopId || !printerSupports(shop)) return [];
    const total = estimatePrintTotal(shop.prices, paper, pages, copies);
    return total === null ? [] : [{ shop, total, confirmed: Boolean(shop.live?.available && shop.live.printer) }];
  }).sort((a, b) => Number(b.shop.availability.open) - Number(a.shop.availability.open)
    || Number(b.confirmed) - Number(a.confirmed)
    || (a.shop.live?.orders ?? Infinity) - (b.shop.live?.orders ?? Infinity)
    || a.total - b.total).slice(0, 3) ?? [];
  return <section className="order-price-estimates" aria-labelledby="order-price-estimates-title">
    <h3 id="order-price-estimates-title">{preferred ? "Estimated price at your shop" : "Estimated prices"}</h3>
    {shops === undefined && <p role="status">Checking shop prices…</p>}
    {shops === null && <p role="status">Shop prices are temporarily unavailable. Confirm the price at the counter.</p>}
    {shops && preferredShopId && !preferred && <p>The shop you chose is currently unavailable.</p>}
    {preferred && <div className="preferred-shop-price">
      <div>
        <strong>{preferred.name}</strong><small>{preferred.address}</small>
        {!preferred.availability.open && <small>{nextOpeningMessage(preferred.availability.opensAt)}</small>}
      </div>
      {preferredTotal !== null ? <b>{money.format(preferredTotal / 100)}</b> : <p>This shop doesn’t list a price for these settings.</p>}
      {!printerSupports(preferred) && <p>This shop’s printer doesn’t currently support these settings.</p>}
    </div>}
    {estimates.length > 0 && <>
      {preferred && <h4>Other print shops</h4>}
      <ul>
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
      </ul>
    </>}
    {shops && !estimates.length && !preferred && <p>No shop shows matching prices and print settings right now.</p>}
    {(preferredTotal !== null || estimates.length > 0) && <small>Confirm the final price at the counter.</small>}
  </section>;
}
