"use client";

import { estimateShopPrintTotal, printerSupportsEstimate, type PaperEstimate } from "@/lib/print-estimate";
import type { PrintShop } from "@/lib/print-shops";
import { nextOpeningMessage } from "@/lib/shop-hours";

const money = new Intl.NumberFormat("en-PH", { style: "currency", currency: "PHP" });

export default function PrintEstimates({ shops, runs, preferredShopId, priority }: {
  shops: PrintShop[] | null | undefined; runs: PaperEstimate[]; preferredShopId?: number; priority: boolean;
}) {
  const preferred = shops?.find((shop) => shop.id === preferredShopId);
  const preferredTotal = preferred ? estimateShopPrintTotal(preferred, runs, priority) : null;
  const estimates = shops?.flatMap((shop) => {
    if (shop.id === preferredShopId || !printerSupportsEstimate(shop, runs)) return [];
    const total = estimateShopPrintTotal(shop, runs, priority);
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
        {preferred.availability.open && !preferred.live?.available && <small className="estimate-warning">Printer availability unconfirmed. Check the wait with staff before paying.</small>}
        {!preferred.availability.open && <small>{nextOpeningMessage(preferred.availability.opensAt)}</small>}
      </div>
      {preferredTotal !== null ? <div className="estimate-amount"><b>{money.format(preferredTotal / 100)}</b>
        {priority && <small>Priority fee {money.format((preferred.priorityFeeCents ?? 0) / 100)}</small>}</div>
        : <p>{priority && preferred.priorityFeeCents == null ? "This shop doesn’t offer priority printing." : "This shop doesn’t list a price for these settings."}</p>}
      {!printerSupportsEstimate(preferred, runs) && <p>This shop’s printer doesn’t currently support these settings.</p>}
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
              : priority ? "Priority printing available" : confirmed ? wait : "Check printer availability with the shop"}</small>
          </span>
          <span className="estimate-amount"><b>{money.format(total / 100)}</b>
            {priority && <small>Priority fee {money.format((shop.priorityFeeCents ?? 0) / 100)}</small>}</span>
        </li>;
      })}
      </ul>
    </>}
    {shops && !estimates.length && !preferred && <p>No shop shows matching prices and print settings right now.</p>}
    {(preferredTotal !== null || estimates.length > 0) && <small>Confirm the final price at the counter.</small>}
  </section>;
}
