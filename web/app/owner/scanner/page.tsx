import { Suspense } from "react";
import Link from "next/link";
import OwnerLogout from "@/components/owner-logout";
import OwnerShell from "@/components/owner-shell";
import QPrintBrand from "@/components/qprint-brand";
import { getCounterContext, getOwnerQueue } from "@/lib/owner-data";
import Scanner from "./scanner";
import StartCounterMode from "./start-counter-mode";

async function ScannerContent() {
  const owner = await getCounterContext();
  const queue = await getOwnerQueue(owner.shopId);
  const content = (
    <div className="owner-page-content">
      <div className="owner-page-heading"><h1>Counter scanner</h1>
        {!owner.counterOnly && <StartCounterMode />}
      </div>
      <Scanner initialQueue={queue} />
    </div>
  );
  if (owner.counterOnly) return <main className="owner-app counter-only qp-page-art">
    <header className="qp-topbar owner-topbar">
      <QPrintBrand />
      <div className="owner-shop-context">
        <div className="owner-shop-identity"><strong>{owner.shopName}</strong></div>
      </div>
      <div className="owner-topbar-actions"><Link href="/login" className="qp-nav-action owner-view-site">Owner sign in</Link><OwnerLogout /></div>
    </header>
    {content}
  </main>;

  return <OwnerShell ownerName={owner.fullName} shopName={owner.shopName} shopActive={owner.shopActive} active="scanner">
    {content}
  </OwnerShell>;
}

export default function OwnerScannerPage() {
  return <Suspense fallback={<div className="owner-loading">Loading QR scanner…</div>}><ScannerContent /></Suspense>;
}
