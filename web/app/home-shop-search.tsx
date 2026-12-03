"use client";

import { useState } from "react";

type ShopSummary = { id: number; name: string; address: string; price: number };

const currency = new Intl.NumberFormat("en-PH", { style: "currency", currency: "PHP" });

export default function HomeShopSearch({ shops }: { shops: ShopSummary[] }) {
  const [query, setQuery] = useState("");
  const search = query.trim().toLowerCase();
  const matches = shops.filter((shop) => `${shop.name} ${shop.address}`.toLowerCase().includes(search));

  if (!shops.length) return <p className="home-shop-message" role="status">No print shops are accepting orders right now.</p>;

  return <>
    <div className="home-shop-filter" role="search" aria-label="Print shops">
      <label htmlFor="home-shop-query">Shop name or area</label>
      <input type="search" id="home-shop-query" value={query} onChange={(event) => setQuery(event.target.value)}
        placeholder="e.g. Calatagan" aria-controls="home-shop-results" />
    </div>
    <div id="home-shop-results">
      {matches.length ? <ul className="home-shop-results" aria-label="Available print shops">
        {matches.map((shop) => <li key={shop.id}>
          <div className="home-shop-result">
            <strong>{shop.name}</strong><span>{shop.address}</span><span>From {currency.format(shop.price)} per page</span>
          </div>
        </li>)}
      </ul> : <p className="home-shop-message" role="status">No shops match your search.</p>}
    </div>
  </>;
}
