import Link from "next/link";
import { connection } from "next/server";
import { ArrowLeft } from "lucide-react";
import { Suspense } from "react";
import { shopBrands } from "@/lib/shop-storefront-data";
import QPrintBrand from "@/components/qprint-brand";
import { listPrintShops } from "@/lib/print-shops";
import HomeResumeOrder from "../home-resume-order";
import OrderFlow from "./order-flow";
import "./order-flow.css";

async function OrderForShop({ searchParams }: { searchParams: PageProps<"/order">["searchParams"] }) {
  await connection();
  const { shop } = await searchParams;
  const id = typeof shop === "string" && /^\d+$/.test(shop) ? Number(shop) : undefined;
  const shopId = id && Number.isSafeInteger(id) ? id : undefined;
  const [shops, brands] = await Promise.all([shopId ? listPrintShops().catch(() => []) : [], shopBrands(shopId ? [shopId] : [])]);
  const selectedShop = shops.find(({ id }) => id === shopId);
  const badge = selectedShop ? { name: selectedShop.name, brand: brands.get(selectedShop.id) } : undefined;
  return <OrderFlow key={shopId} shopId={shopId} badge={badge} />;
}

export default function OrderPage({ searchParams }: PageProps<"/order">) {
  return (
    <main className="order-page">
      <header className="qp-topbar">
        <QPrintBrand />
        <Link className="qp-nav-action" href="/"><ArrowLeft size={16} aria-hidden="true" /> Back to home</Link>
      </header>
      <section className="order-shell">
        <div className="order-heading">
          <h1>Print documents</h1>
        </div>
        <HomeResumeOrder />
        <Suspense fallback={<p className="shop-list-message" role="status">Loading print settings…</p>}>
          <OrderForShop searchParams={searchParams} />
        </Suspense>
      </section>
    </main>
  );
}
