"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { MapPin, Printer, Search } from "lucide-react";
import { printColorLabels, type PrintColor } from "@/lib/print-colors";
import { nextOpeningMessage } from "@/lib/shop-hours";
import { storefrontPath } from "@/lib/shop-storefront";
import HomeUploadStatus from "./home-upload-status";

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

  return <>
    <label className="home-search-label" htmlFor="home-shop-query">Shop name or location</label>
    <div className="home-shop-filter" role="search" aria-label="Print shops">
      <Search size={20} aria-hidden="true" />
      <input type="search" id="home-shop-query" value={query} onChange={(event) => setQuery(event.target.value)}
        onFocus={() => setFocused(true)} onBlur={() => setFocused(false)}
        aria-controls="home-shop-results" placeholder={exampleName ? `e.g. ${exampleName}` : "Search shops"} />
    </div>
    <div id="home-shop-results">
      {matches.length ? <ul className="home-shop-results" aria-label={search ? "Matching print shops" : "Print shops"} role="list">
        {matches.map((shop) => <li className="home-shop-card" key={shop.id}>
          <div className="home-shop-info">
            <span className="home-shop-mark"><Printer size={21} aria-hidden="true" /></span>
            <div className="home-shop-details">
              <h3>{shop.name}</h3>
              <p className="home-shop-address"><MapPin size={14} aria-hidden="true" /> <span>{shop.address}</span></p>
              {!shop.availability.open && <p className="home-shop-hours">{nextOpeningMessage(shop.availability.opensAt)}</p>}
            </div>
          </div>
          {shop.rates.length > 0 && <dl className="home-shop-rates">
            {shop.rates.map(({ mode, price, varies }) => <div key={mode}>
              <dt>{printColorLabels[mode]}</dt>
              <dd>{varies && "From "}<strong>{currency.format(price)}</strong><span> / page</span></dd>
            </div>)}
          </dl>}
          <div className="home-shop-actions">
            <Link className="home-shop-view" href={storefrontPath(shop.id)} aria-label={`View shop: ${shop.name}`} prefetch={false}>View shop</Link>
            <Link className="home-shop-select" href={`/order?shop=${shop.id}`} aria-label={`Select shop: ${shop.name}`}>
              Select shop <HomeUploadStatus />
            </Link>
          </div>
        </li>)}
      </ul> : <p className="home-shop-message" role="status">{shops.length ? "No shops match your search." : "No print shops are listed yet."}</p>}
    </div>
  </>;
}
