"use client";

import Link from "next/link";
import { useLayoutEffect, useState } from "react";
import { MapPin, Search } from "lucide-react";
import { printColorLabels, type PrintColor } from "@/lib/print-colors";
import { nextOpeningMessage } from "@/lib/shop-hours";
import HomeShopDialog from "./home-shop-dialog";
import HomeShopPixelCard from "./home-shop-pixel-card";
import HomeUploadStatus from "./home-upload-status";

type ShopSummary = {
  id: number;
  name: string;
  address: string;
  rates: { mode: PrintColor; price: number; varies: boolean }[];
  availability: { open: boolean; opensAt: string | null };
};

const currency = new Intl.NumberFormat("en-PH", { style: "currency", currency: "PHP" });
export default function HomeShopSearch({ shops }: { shops: ShopSummary[] }) {
  const [query, setQuery] = useState("");
  const [selectedShop, setSelectedShop] = useState<ShopSummary | null>(null);
  const search = query.trim().toLowerCase();
  const matches = shops.filter((shop) => `${shop.name} ${shop.address}`.toLowerCase().includes(search));

  useLayoutEffect(() => {
    // Next.js can keep the home page mounted while another page is visible.
    return () => setSelectedShop(null);
  }, []);

  return <>
    <div className="home-shop-filter" role="search" aria-label="Print shops">
      <label className="sr-only" htmlFor="home-shop-query">Search by name or location</label>
      <Search size={18} aria-hidden="true" />
      <input type="search" id="home-shop-query" value={query} onChange={(event) => setQuery(event.target.value)}
        aria-controls="home-shop-results" placeholder="Search by name or location" />
    </div>
    <div id="home-shop-results">
      {matches.length ? <ul className="home-shop-results" aria-label={search ? "Matching print shops" : "Print shops"} role="list">
        {matches.map((shop) => <HomeShopPixelCard key={shop.id}>
          <div>
            <div className="home-shop-title">
              <h3>{shop.name}</h3>
              <span className="home-shop-status" data-open={shop.availability.open}>
                {shop.availability.open ? "Open now" : "Closed"}
              </span>
            </div>
            <p className="home-shop-address"><MapPin size={14} aria-hidden="true" /> <span>{shop.address}</span></p>
            {!shop.availability.open && shop.availability.opensAt && <p className="home-shop-hours">{nextOpeningMessage(shop.availability.opensAt)}</p>}
          </div>
          {shop.rates.length > 0 && <dl className="home-shop-rates">
            {shop.rates.map(({ mode, price, varies }) => <div key={mode}>
              <dt>{printColorLabels[mode]}</dt>
              <dd>{varies && "From "}<strong>{currency.format(price)}</strong><span> / page</span></dd>
            </div>)}
          </dl>}
          <div className="home-shop-actions">
            <button type="button" className="home-button home-shop-view" aria-label={`View shop: ${shop.name}`} aria-haspopup="dialog"
              onClick={() => setSelectedShop(shop)}>View shop</button>
            <Link className="home-button home-shop-select" href={`/order?shop=${shop.id}`} aria-label={`Select shop: ${shop.name}`}>
              <HomeUploadStatus />
            </Link>
          </div>
        </HomeShopPixelCard>)}
      </ul> : <p className="home-shop-message" role="status">{shops.length ? "No shops match your search." : "No print shops are listed yet."}</p>}
    </div>
    {selectedShop && <HomeShopDialog key={selectedShop.id} shopId={selectedShop.id} name={selectedShop.name}
      onClose={() => setSelectedShop(null)} />}
  </>;
}
