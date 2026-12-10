import type { Viewport } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { listPrintShops, summarizePrintRates } from "@/lib/print-shops";
import HomeShopSearch from "./home-shop-search";
import HomeSplitFlapTitle from "./home-split-flap-title";
import "./home.css";

export const viewport: Viewport = { themeColor: "#ffffff", colorScheme: "light" };

async function AvailableShops() {
  await connection();
  const shops = await listPrintShops().catch((error: unknown) => {
    console.error("Could not load QPrint shops on the home page", error);
    return null;
  });
  if (!shops) return <div className="home-shop-message">
    <p role="status">Print shops are temporarily unavailable.</p>
  </div>;
  return <HomeShopSearch shops={shops.map(({ id, name, address, prices, availability }) => ({
    id, name, address, availability, rates: summarizePrintRates(prices),
  }))} />;
}

export default function Home() {
  return (
    <div className="qprint-home qp-glass-theme qp-glass-canvas">
      <header className="home-container home-glass home-header">
        <Link href="/" className="order-brand" aria-label="QPrint home">
          <span className="order-brand-mark" aria-hidden="true"><i /><i /><i /><i /></span>
          <span>qprint<span>.</span></span>
        </Link>
        <nav className="home-account-links" aria-label="Main navigation">
          <Link href="/register/shop" className="home-button">Register shop</Link>
          <Link href="/login" className="home-button home-button-primary">Shop sign in</Link>
        </nav>
      </header>

      <main className="home-container home-main">
        <section className="home-glass home-hero" aria-labelledby="home-title">
          <HomeSplitFlapTitle />
        </section>
        <section className="home-glass home-shop-search" id="find-a-shop" aria-labelledby="home-search-title">
          <div className="home-search-heading">
            <h2 id="home-search-title">Find a print shop</h2>
            {process.env.NEXT_PUBLIC_GOOGLE_DRIVE_CLIENT_ID?.trim() && <Link href="/order#saved-orders" className="home-button home-saved-link">
              Saved orders
            </Link>}
          </div>
          <Suspense fallback={<p className="home-shop-message" role="status">Loading print shops…</p>}>
            <AvailableShops />
          </Suspense>
        </section>
      </main>
    </div>
  );
}
