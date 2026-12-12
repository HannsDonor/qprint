import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { LogIn, QrCode, Search, SlidersHorizontal, Upload } from "lucide-react";
import type { RowDataPacket } from "mysql2";
import QPrintBrand from "@/components/qprint-brand";
import { db } from "@/lib/db";
import { listPrintShops, summarizePrintRates } from "@/lib/print-shops";
import { shopBrands } from "@/lib/shop-storefront-data";
import HomePrintDemo from "./home-print-demo";
import HomeResumeOrder from "./home-resume-order";
import HomeShopSearch from "./home-shop-search";
import HomeUploadStatus from "./home-upload-status";
import "./home.css";

async function searchExamples(shops: Awaited<ReturnType<typeof listPrintShops>>) {
  const names = shops.map(({ name }) => name);
  if (shops.length < 2) return names;

  const [mostUsed] = await db.query<(RowDataPacket & { shop_id: number })[]>(`SELECT shop_id
    FROM print_jobs
    WHERE shop_id IN (?) AND paid_at >= CURRENT_TIMESTAMP - INTERVAL 30 DAY
      AND status IN ('paid', 'queued', 'printing', 'ready_for_pickup', 'completed')
    GROUP BY shop_id ORDER BY COUNT(*) DESC, shop_id LIMIT 5`, [shops.map(({ id }) => id)]).catch((error: unknown) => {
    console.error("Could not rank QPrint shops", error);
    return [[]] as const;
  });
  const namesById = new Map(shops.map(({ id, name }) => [id, name]));
  const popularNames = mostUsed.map(({ shop_id }) => namesById.get(shop_id)).filter((name) => name !== undefined);
  return [...new Set([...popularNames, ...names])].slice(0, 5);
}

async function AvailableShops() {
  await connection();
  const shops = await listPrintShops().catch((error: unknown) => {
    console.error("Could not load QPrint shops on the home page", error);
    return null;
  });
  if (!shops) return <div className="home-shop-message">
    <p role="status">Print shops are temporarily unavailable.</p>
  </div>;
  const [examples, brands] = await Promise.all([searchExamples(shops), shopBrands(shops.map(shop => shop.id))]);
  return <HomeShopSearch exampleNames={examples} shops={shops.map(({ id, name, address, prices, availability }) => ({
    id, name, address, availability, brand: brands.get(id), rates: summarizePrintRates(prices),
  }))} />;
}

const steps = [
  { icon: Upload, title: "Upload files", description: "Choose a shop and add a PDF, Word document, JPG, or PNG." },
  { icon: SlidersHorizontal, title: "Set up your print", description: "Pick your pages and print settings." },
  { icon: QrCode, title: "Get your QR code", description: "Review the price, then show your QR at the counter." },
];

export default function Home() {
  return (
    <div className="qprint-home">
      <header>
        <div className="qp-topbar home-header-inner">
          <QPrintBrand />
          <nav className="home-account-links" aria-label="Main navigation">
            <a href="#find-a-shop" className="home-nav-link"><Search size={16} aria-hidden="true" /> Find shops</a>
            <Link href="/register/shop" className="home-nav-link">Register shop</Link>
            <Link href="/login" className="home-nav-link home-nav-sign-in"><LogIn size={16} aria-hidden="true" /> Shop sign in</Link>
          </nav>
        </div>
      </header>

      <main className="home-main">
        <section className="home-hero" aria-labelledby="home-title">
          <div className="home-container">
            <h1 id="home-title" className="sr-only">QPrint</h1>
            <HomePrintDemo />
            <ol className="home-steps" aria-label="How to print">
              {steps.map(({ icon: Icon, title, description }) => <li key={title}>
                <span className="home-step-icon"><Icon size={21} aria-hidden="true" /></span>
                <div><strong>{title}</strong><p>{description}</p></div>
              </li>)}
            </ol>
          </div>
        </section>
        <section className="home-container home-shop-search" id="find-a-shop" aria-labelledby="home-search-title">
          <h2 id="home-search-title">Find a print shop</h2>
          <HomeResumeOrder />
          <Suspense fallback={<p className="home-shop-message" role="status">Loading print shops…</p>}>
            <AvailableShops />
          </Suspense>
          <div className="home-shop-footer">
            <Link href="/order" className="home-button home-upload-fallback">Upload without choosing a shop <HomeUploadStatus /></Link>
            {process.env.NEXT_PUBLIC_GOOGLE_DRIVE_CLIENT_ID?.trim() && <Link href="/order#saved-orders" className="home-button">Saved orders</Link>}
          </div>
        </section>
      </main>
    </div>
  );
}
