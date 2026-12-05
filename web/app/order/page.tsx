import Link from "next/link";
import { ArrowLeft, MapPin } from "lucide-react";
import { Suspense } from "react";
import { listPrintShops } from "@/lib/print-shops";
import OrderFlow from "./order-flow";
import "./order-flow.css";

async function OrderForShop({ searchParams }: { searchParams: PageProps<"/order">["searchParams"] }) {
  const { shop } = await searchParams;
  const id = typeof shop === "string" && /^\d+$/.test(shop) ? Number(shop) : undefined;
  const shopId = id && Number.isSafeInteger(id) ? id : undefined;
  const shops = shopId ? await listPrintShops().catch(() => []) : [];
  const selectedShop = shops.find(({ id }) => id === shopId);
  return <>
    {selectedShop && <div className="order-selected-shop">
      <MapPin size={16} aria-hidden="true" />
      <span><span className="sr-only">Selected shop </span><strong>{selectedShop.name}</strong></span>
    </div>}
    <OrderFlow key={shopId} shopId={shopId} />
  </>;
}

export default function OrderPage({ searchParams }: PageProps<"/order">) {
  return (
    <main className="order-page">
      <header className="order-header">
        <Link href="/" className="order-brand" aria-label="QPrint home">
          <span className="order-brand-mark"><i /><i /><i /><i /></span><span>qprint<span>.</span></span>
        </Link>
        <Link className="order-exit flow-button" href="/"><ArrowLeft size={16} aria-hidden="true" /> Back to home</Link>
      </header>
      <section className="order-shell">
        <div className="order-heading">
          <h1>Print documents</h1>
        </div>
        <Suspense fallback={<p className="shop-list-message" role="status">Loading print settings…</p>}>
          <OrderForShop searchParams={searchParams} />
        </Suspense>
      </section>
    </main>
  );
}
