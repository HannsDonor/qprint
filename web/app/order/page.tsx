import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import OrderFlow from "./order-flow";
import "./order-flow.css";

export default function OrderPage() {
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
        <OrderFlow />
      </section>
    </main>
  );
}
