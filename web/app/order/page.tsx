import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { Suspense } from "react";
import OrderFlow from "./order-flow";
import "./order-flow.css";

async function OrderForShop({ searchParams }: { searchParams: PageProps<"/order">["searchParams"] }) {
  const { shop, draft } = await searchParams;
  const id = typeof shop === "string" && /^\d+$/.test(shop) ? Number(shop) : undefined;
  const shopId = id && Number.isSafeInteger(id) ? id : undefined;
  const draftId = typeof draft === "string" && /^\d+$/.test(draft) ? draft : undefined;
  return <OrderFlow key={`${shopId ?? ""}:${draftId ?? ""}`} shopId={shopId} draftId={draftId} />;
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
          <h1>Print order</h1>
        </div>
        <Suspense fallback={<p className="shop-list-message" role="status">Opening your print order…</p>}>
          <OrderForShop searchParams={searchParams} />
        </Suspense>
      </section>
    </main>
  );
}
