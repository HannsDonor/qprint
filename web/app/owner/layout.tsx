import { Suspense, type ReactNode } from "react";
import { canOperateCounter, getOwnerSession } from "@/lib/session";
import { ScannerProvider } from "./scanner/scanner";
import "./owner-base.css";
import "../owner-services.css";

async function ShopWorkspace({ children }: { children: ReactNode }) {
  const session = await getOwnerSession();
  if (!canOperateCounter(session)) return children;
  return <ScannerProvider key={session.userId} role={session.role}>{children}</ScannerProvider>;
}

export default function OwnerLayout({ children }: { children: ReactNode }) {
  return <Suspense fallback={<div className="owner-loading">Loading shop…</div>}>
    <ShopWorkspace>{children}</ShopWorkspace>
  </Suspense>;
}
