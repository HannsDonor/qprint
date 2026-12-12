import { Suspense } from "react";
import Link from "next/link";
import OwnerLogout from "@/components/owner-logout";
import OwnerShell from "@/components/owner-shell";
import QPrintBrand from "@/components/qprint-brand";
import { getCounterContext, getOwnerQueue } from "@/lib/owner-data";
import Scanner from "./scanner";

async function ScannerContent() {
  const owner = await getCounterContext();
  // Restricted counter sessions have no access to the owner's dedicated queue page.
  const counterQueue = owner.counterOnly ? await getOwnerQueue(owner.shopId) : undefined;
  const content = (
    <div className="owner-page-content">
      <div className="owner-page-heading"><div><h1>Counter scanner</h1><p>{owner.shopName}</p></div></div>
      <Scanner initialQueue={counterQueue} />
    </div>
  );
  if (owner.counterOnly) return <main className="owner-app counter-only">
    <header className="qp-topbar owner-topbar">
      <QPrintBrand href="/owner/scanner" linkLabel="QPrint counter scanner" />
      <div className="owner-topbar-actions"><Link href="/login" className="qp-nav-action">Owner sign in</Link><OwnerLogout /></div>
    </header>
    {content}
  </main>;

  return <OwnerShell active="scanner">
    {content}
  </OwnerShell>;
}

export default function OwnerScannerPage() {
  return <Suspense fallback={<div className="owner-loading">Loading QR scanner…</div>}><ScannerContent /></Suspense>;
}
