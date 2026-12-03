"use client";

import { useEffect, useState } from "react";
import { printColorLabels, type PrintColor } from "@/lib/print-colors";
import { nextOpeningMessage } from "@/lib/shop-hours";

type ShopSummary = {
  id: number;
  name: string;
  address: string;
  rates: { mode: PrintColor; price: number; varies: boolean }[];
  availability: { open: boolean; opensAt: string | null };
};

const currency = new Intl.NumberFormat("en-PH", { style: "currency", currency: "PHP" });
const exampleIntervalMs = 10_000;

export default function HomeShopSearch({ shops, exampleNames }: { shops: ShopSummary[]; exampleNames: string[] }) {
  const [query, setQuery] = useState("");
  const [focused, setFocused] = useState(false);
  const [exampleIndex, setExampleIndex] = useState(0);
  const exampleCount = exampleNames.length;
  const exampleName = exampleNames[exampleIndex] ?? exampleNames[0];
  const search = query.trim().toLowerCase();
  const matches = shops.filter((shop) => `${shop.name} ${shop.address}`.toLowerCase().includes(search));

  useEffect(() => {
    if (query || focused || exampleCount < 2) return;
    const timer = window.setInterval(() => setExampleIndex((index) => (index + 1) % exampleCount), exampleIntervalMs);
    return () => window.clearInterval(timer);
  }, [query, focused, exampleCount]);

  if (!shops.length) return <p className="home-shop-message" role="status">No print shops are listed yet.</p>;

  return <>
    <div className="home-shop-filter" role="search" aria-label="Print shops">
      <label htmlFor="home-shop-query">Shop name or area</label>
      <input type="search" id="home-shop-query" value={query} onChange={(event) => setQuery(event.target.value)}
        onFocus={() => setFocused(true)} onBlur={() => setFocused(false)}
        placeholder={exampleName ? `e.g. ${exampleName}` : undefined} aria-controls="home-shop-results" />
    </div>
    <div id="home-shop-results">
      {matches.length ? <ul key={search} className="home-shop-results" aria-label="Matching print shops" tabIndex={matches.length > 1 ? 0 : undefined} role="list">
        {matches.map((shop) => <li className="home-shop-result" key={shop.id}>
          <div className="home-shop-details">
            <h3>{shop.name}</h3>
            <p>{shop.address}</p>
            {!shop.availability.open && <p className="home-shop-hours">{nextOpeningMessage(shop.availability.opensAt)}</p>}
          </div>
          <dl className="home-shop-rates">
            {shop.rates.map(({ mode, price, varies }) => <div key={mode}>
              <dt>{printColorLabels[mode]}</dt>
              <dd>{varies && "From "}<strong>{currency.format(price)}</strong> / page</dd>
            </div>)}
          </dl>
        </li>)}
      </ul> : <p className="home-shop-message" role="status">No shops match your search.</p>}
    </div>
  </>;
}
