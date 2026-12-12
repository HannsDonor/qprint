import Link from "next/link";
import { Suspense } from "react";
import LoginForm from "@/app/login/login-form";
import { findOwnerShop } from "@/lib/owner-data";
import { readPrinterApproval } from "@/lib/printer-pairing";
import { getPrinterMonitor } from "@/lib/printer-monitor";
import { getOwnerSession } from "@/lib/session";
import ApprovePrinter from "./approve-printer";
import "../../../register.css";
import QPrintBrand from "@/components/qprint-brand";

async function PairPrinter({ searchParams }: { searchParams: Promise<{ ticket?: string | string[] }> }) {
  const { ticket } = await searchParams;
  const approval = readPrinterApproval(ticket);
  if (!approval || typeof ticket !== "string") return <section className="login-card">
    <h1>Printer setup expired</h1>
    <p className="login-intro">Open QPrint printer setup again on the shop computer.</p>
    <Link className="login-back" href="/owner/queue">Back to printing queue</Link>
  </section>;

  const session = await getOwnerSession();
  if (!session.userId || session.role !== "shop_owner") {
    return <LoginForm returnTo={`/owner/queue/pair?ticket=${encodeURIComponent(ticket)}`} />;
  }
  const shop = await findOwnerShop(session.userId);
  if (!shop) return <section className="login-card">
    <h1>Register your shop</h1>
    <p className="login-intro">Connect the printer after creating your shop.</p>
    <Link className="login-back" href="/register/shop">Register shop</Link>
  </section>;

  const { paired } = await getPrinterMonitor(shop.shopId);
  return <section className="login-card" aria-labelledby="pair-printer-title">
    <h1 id="pair-printer-title">Connect a printer</h1>
    <p className="login-intro">Connect <strong>{approval.printerName}</strong> to <strong>{shop.shopName}</strong>. Approve if you just opened QPrint printer setup.</p>
    {paired && <p className="login-intro">Your shop will start printing from this computer.</p>}
    <ApprovePrinter ticket={ticket} />
  </section>;
}

export default function PairPrinterPage({ searchParams }: { searchParams: Promise<{ ticket?: string | string[] }> }) {
  return <main className="login-page qp-page-art">
    <header className="qp-topbar"><QPrintBrand /></header>
    <Suspense fallback={<p className="owner-loading">Loading printer approval.</p>}>
      <PairPrinter searchParams={searchParams} />
    </Suspense>
  </main>;
}

