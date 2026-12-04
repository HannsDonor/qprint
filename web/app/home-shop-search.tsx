"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { ArrowUpRight, LoaderCircle, MapPin, Printer, Search, Upload } from "lucide-react";
import { printColorLabels, type PrintColor } from "@/lib/print-colors";
import { nextOpeningMessage } from "@/lib/shop-hours";
import HomeShopMap from "./home-shop-map";
import HomeUploadStatus from "./home-upload-status";
import { acceptedFileTypes, stageOrderUpload } from "./order/order-upload";

export type ShopSummary = {
  id: number;
  name: string;
  address: string;
  rates: { mode: PrintColor; price: number; varies: boolean }[];
  availability: { open: boolean; opensAt: string | null };
};

const currency = new Intl.NumberFormat("en-PH", { style: "currency", currency: "PHP" });
const exampleIntervalMs = 10_000;

export default function HomeShopSearch({ shops, exampleNames }: { shops: ShopSummary[]; exampleNames: string[] }) {
  const router = useRouter();
  const [query, setQuery] = useState("");
  const [focused, setFocused] = useState(false);
  const [exampleIndex, setExampleIndex] = useState(0);
  const [uploadingShop, setUploadingShop] = useState<number>();
  const [openingOrder, startTransition] = useTransition();
  const filePicker = useRef<HTMLInputElement>(null);
  const selectedShop = useRef<number>(null);
  const exampleCount = exampleNames.length;
  const exampleName = exampleNames[exampleIndex] ?? exampleNames[0];
  const search = query.trim().toLowerCase();
  const matches = shops.filter((shop) => `${shop.name} ${shop.address}`.toLowerCase().includes(search));

  useEffect(() => {
    if (query || focused || exampleCount < 2) return;
    const timer = window.setInterval(() => setExampleIndex((index) => (index + 1) % exampleCount), exampleIntervalMs);
    return () => window.clearInterval(timer);
  }, [query, focused, exampleCount]);

  function chooseFiles(shopId: number) {
    selectedShop.current = shopId;
    filePicker.current?.click();
  }

  function openOrder(input: HTMLInputElement) {
    const files = Array.from(input.files ?? []);
    input.value = "";
    const shopId = selectedShop.current;
    if (!files.length || shopId === null) return;
    const draft = stageOrderUpload(files);
    setUploadingShop(shopId);
    startTransition(() => router.push(`/order?shop=${shopId}&draft=${draft}`));
  }

  return <>
    <label className="home-search-label" htmlFor="home-shop-query">Shop name or location</label>
    <div className="home-shop-toolbar">
      <div className="home-shop-filter" role="search" aria-label="Print shops">
        <Search size={20} aria-hidden="true" />
        <input type="search" id="home-shop-query" value={query} onChange={(event) => setQuery(event.target.value)}
          onFocus={() => setFocused(true)} onBlur={() => setFocused(false)}
          aria-controls="home-shop-results" placeholder={exampleName ? `e.g. ${exampleName}` : "Search shops"} />
      </div>
      <HomeShopMap shops={matches} />
    </div>
    <input ref={filePicker} type="file" accept={acceptedFileTypes} multiple hidden onChange={(event) => openOrder(event.currentTarget)} />
    <span className="sr-only" role="status">{openingOrder ? "Opening your print order." : ""}</span>
    <div id="home-shop-results">
      {matches.length ? <ul className="home-shop-results" aria-label={search ? "Matching print shops" : "Print shops"} role="list">
        {matches.map((shop) => <li className="home-shop-card" key={shop.id}>
          <span className="home-shop-mark"><Printer size={25} aria-hidden="true" /></span>
          <h3>{shop.name}</h3>
          <p className="home-shop-address"><MapPin size={15} aria-hidden="true" /> <span>{shop.address}</span></p>
          {!shop.availability.open && <p className="home-shop-hours">{nextOpeningMessage(shop.availability.opensAt)}</p>}
          <dl className="home-shop-rates">
            {shop.rates.map(({ mode, price, varies }) => <div key={mode}>
              <dt>{printColorLabels[mode]}</dt>
              <dd>{varies && "From "}<strong>{currency.format(price)}</strong> / page</dd>
            </div>)}
          </dl>
          <button type="button" className="home-shop-upload" disabled={openingOrder} onClick={() => chooseFiles(shop.id)}
            aria-label={`Upload PDFs for ${shop.name}`}>
            {openingOrder && uploadingShop === shop.id ? <LoaderCircle size={16} aria-hidden="true" className="motion-safe:animate-spin" /> : <Upload size={16} aria-hidden="true" />}
            <span>{openingOrder && uploadingShop === shop.id ? "Opening order…" : "Upload PDF"}</span>
            <ArrowUpRight size={16} aria-hidden="true" className="home-upload-arrow" />
          </button>
        </li>)}
      </ul> : <p className="home-shop-message" role="status">{shops.length ? "No shops match your search." : "No print shops are listed yet."}</p>}
      {!shops.length && <Link href="/order" className="home-button home-upload-fallback">Upload PDFs <HomeUploadStatus /></Link>}
    </div>
  </>;
}
