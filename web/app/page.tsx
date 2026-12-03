import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { ArrowRight } from "lucide-react";
import { listPrintShops } from "@/lib/print-shops";
import HomeShopSearch from "./home-shop-search";
import "./home.css";

async function AvailableShops() {
  await connection();
  const shops = await listPrintShops().catch((error: unknown) => {
    console.error("Could not load QPrint shops on the home page", error);
    return null;
  });
  if (!shops) return <div className="home-shop-message">
    <p role="status">Print shops are temporarily unavailable.</p>
  </div>;
  return <HomeShopSearch shops={shops.map(({ id, name, address, prices }) => ({
    id, name, address, price: Math.min(...prices.map((option) => option.price)),
  }))} />;
}

export default function Home() {
  return (
    <div className="qprint-home">
      <header className="home-header">
        <div className="home-container home-header-inner">
          <Link href="/" className="order-brand" aria-label="QPrint home">
            <span className="order-brand-mark" aria-hidden="true"><i /><i /><i /><i /></span>
            <span>qprint<span>.</span></span>
          </Link>
          <nav className="home-account-links" aria-label="Shop account">
            <Link href="/register/shop" className="home-register">Register shop</Link>
            <Link href="/login" className="home-button home-button-secondary">Shop sign in</Link>
          </nav>
        </div>
      </header>

      <main>
        <section className="home-hero" aria-labelledby="home-title">
          <div className="home-container home-hero-inner">
            <div className="home-intro">
              <h1 id="home-title">Print documents</h1>
              <p>Upload your PDFs, then use your order QR to pay at any participating shop.</p>
              <Link href="/order" className="home-button home-button-secondary home-upload">Upload files <ArrowRight size={19} aria-hidden="true" /></Link>
            </div>

            <section className="home-shop-search" id="find-a-shop" aria-labelledby="home-search-title">
              <h2 id="home-search-title">Print shops</h2>
              <Suspense fallback={<p className="home-shop-message" role="status">Loading print shops.</p>}>
                <AvailableShops />
              </Suspense>
            </section>
          </div>
        </section>
      </main>
    </div>
  );
}
