"use client";

import Image from "next/image";
import Link from "next/link";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { ArrowRight, MapPin, Printer, Search } from "lucide-react";
import { printColorLabels, type PrintColor } from "@/lib/print-colors";
import { nextOpeningMessage } from "@/lib/shop-hours";
import { storefrontPath } from "@/lib/shop-storefront";
import HomeShopDialog, { loadHomeShop } from "./home-shop-dialog";

type ShopSummary = {
  id: number;
  brand?: { logo?: string; accent: string; slug: string };
  name: string;
  address: string;
  rates: { mode: PrintColor; price: number; varies: boolean }[];
  availability: { open: boolean; opensAt: string | null };
};

const currency = new Intl.NumberFormat("en-PH", { style: "currency", currency: "PHP" });
const exampleIntervalMs = 10_000;

export default function HomeShopSearch({ shops, exampleNames }: { shops: ShopSummary[]; exampleNames: string[] }) {
  const [query, setQuery] = useState("");
  const [selection, setSelection] = useState<{ shop: ShopSummary; load: ReturnType<typeof loadHomeShop> } | null>(null);
  const firstCard = useRef<HTMLAnchorElement>(null);
  const warmedFirstShop = useRef(false);
  const [focused, setFocused] = useState(false);
  const [exampleIndex, setExampleIndex] = useState(0);
  const exampleCount = exampleNames.length;
  const exampleName = exampleNames[exampleIndex] ?? exampleNames[0];
  const search = query.trim().toLowerCase();
  const matches = shops.filter((shop) => `${shop.name} ${shop.address}`.toLowerCase().includes(search));
  const firstShopId = matches[0]?.id;

  useEffect(() => {
    if (query || focused || exampleCount < 2) return;
    const timer = window.setInterval(() => setExampleIndex((index) => (index + 1) % exampleCount), exampleIntervalMs);
    return () => window.clearInterval(timer);
  }, [query, focused, exampleCount]);

  useEffect(() => {
    if (firstShopId === undefined || !firstCard.current || warmedFirstShop.current) return;
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry?.isIntersecting) return;
      warmedFirstShop.current = true;
      observer.disconnect();
      loadHomeShop(firstShopId);
    }, { rootMargin: "120px 0px" });
    observer.observe(firstCard.current);
    return () => observer.disconnect();
  }, [firstShopId]);

  useLayoutEffect(() => {
    // Next.js can keep the home page mounted while another page is visible.
    return () => setSelection(null);
  }, []);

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
        {matches.map((shop) => <li key={shop.id}>
          <Link className="home-shop-card" ref={shop.id === firstShopId ? firstCard : undefined} href={storefrontPath(shop.id, shop.brand?.slug)} aria-label={`View shop: ${shop.name}`}
            onPointerEnter={() => loadHomeShop(shop.id)} onFocus={() => loadHomeShop(shop.id)}
            aria-describedby={shop.rates.length ? `shop-location-${shop.id} shop-rates-${shop.id}` : `shop-location-${shop.id}`} prefetch={false} onNavigate={(event) => {
              event.preventDefault();
              setSelection({ shop, load: loadHomeShop(shop.id) });
            }}>
            <div className="home-shop-info">
              <span className="home-shop-mark" style={shop.brand ? { borderColor: shop.brand.accent, background: shop.brand.logo ? "white" : shop.brand.accent + "15" } : undefined}>
                {shop.brand?.logo ? <Image unoptimized src={shop.brand.logo} width={36} height={36} style={{ width: 36, height: 36, objectFit: "contain", borderRadius: 8 }} alt="" />
                  : <Printer size={21} aria-hidden="true" />}
              </span>
              <div className="home-shop-details">
                <h3>{shop.name}</h3>
                <div id={`shop-location-${shop.id}`}>
                  <p className="home-shop-address"><MapPin size={14} aria-hidden="true" /> <span>{shop.address}</span></p>
                  {!shop.availability.open && <p className="home-shop-hours">{nextOpeningMessage(shop.availability.opensAt)}</p>}
                </div>
              </div>
            </div>
            {shop.rates.length > 0 && <dl className="home-shop-rates" id={`shop-rates-${shop.id}`}>
              {shop.rates.map(({ mode, price, varies }) => <div key={mode}>
                <dt>{printColorLabels[mode]}</dt>
                <dd>{varies && "From "}<strong>{currency.format(price)}</strong><span> / page</span></dd>
              </div>)}
            </dl>}
            <span className="home-shop-view">View shop <ArrowRight size={16} aria-hidden="true" /></span>
          </Link>
        </li>)}
      </ul> : <p className="home-shop-message" role="status">{shops.length ? "No shops match your search." : "No print shops are listed yet."}</p>}
    </div>
    {selection && <HomeShopDialog key={selection.shop.id} load={selection.load} name={selection.shop.name} address={selection.shop.address}
      onClose={() => setSelection(null)} />}
  </>;
}
