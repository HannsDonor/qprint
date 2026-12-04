import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import type { RowDataPacket } from "mysql2";
import { db } from "@/lib/db";
import { printColors } from "@/lib/print-colors";
import { listPrintShops } from "@/lib/print-shops";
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
  return <HomeShopSearch exampleNames={await searchExamples(shops)} shops={shops.map(({ id, name, address, prices, availability }) => ({
    id, name, address, availability,
    rates: printColors.flatMap((mode) => {
      const amounts = prices.filter(({ colorMode }) => colorMode === mode).map(({ price }) => price);
      if (!amounts.length) return [];
      const price = Math.min(...amounts);
      return [{ mode, price, varies: amounts.some((amount) => amount !== price) }];
    }),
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
              <p>Upload a PDF, Word document, JPG, or PNG, then use your order QR to pay at any participating shop.</p>
              <Link href="/order" className="home-button home-button-secondary home-upload">Upload files <HomeUploadStatus /></Link>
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
