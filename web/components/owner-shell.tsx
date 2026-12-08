import Link from "next/link";
import type { ReactNode } from "react";
import { ArrowUpRight, ClipboardList, LayoutDashboard, ListOrdered, ScanLine, Settings2 } from "lucide-react";
import OwnerLogout from "@/components/owner-logout";
import ShopStatusToggle from "@/components/shop-status-toggle";

const ownerNav = [
  { key: "dashboard", href: "/owner", label: "Dashboard", shortLabel: "Home", icon: LayoutDashboard },
  { key: "services", href: "/owner/services", label: "Services & pricing", shortLabel: "Services", icon: Settings2 },
  { key: "orders", href: "/owner/orders", label: "Print orders", shortLabel: "Orders", icon: ClipboardList },
  { key: "scanner", href: "/owner/scanner", label: "QR scanner", shortLabel: "Scan", icon: ScanLine },
  { key: "queue", href: "/owner/queue", label: "Printing queue", shortLabel: "Queue", icon: ListOrdered },
] as const;

export default function OwnerShell({ children, ownerName, shopName, shopActive, active }: { children: ReactNode; ownerName: string; shopName: string; shopActive: boolean; active?: "dashboard" | "services" | "orders" | "scanner" | "queue" }) {
  return (
    <main className="owner-app">
      <aside className="owner-sidebar">
        <Link href="/" className="owner-logo" aria-label="QPrint home"><span className="order-brand-mark" aria-hidden="true"><i /><i /><i /><i /></span><span>qprint<span>.</span></span></Link>
        <nav className="owner-nav" aria-label="Shop owner navigation">
          {ownerNav.map(({ key, href, label, shortLabel, icon: Icon }) => (
            <Link key={key} href={href} className={active === key ? "active" : undefined} aria-current={active === key ? "page" : undefined}>
              <Icon className="owner-nav-icon" size={17} aria-hidden="true" />
              <span className="owner-nav-label-wide">{label}</span>
              <span className="owner-nav-label-compact">{shortLabel}</span>
            </Link>
          ))}
        </nav>
        <div className="owner-sidebar-bottom">
          <div className="owner-profile">
            <span className="owner-profile-avatar" aria-hidden="true">{ownerName.trim().split(/\s+/).slice(0, 2).map((part) => part[0]).join("").toUpperCase()}</span>
            <span><strong>{ownerName}</strong><small>Shop owner</small></span>
          </div>
        </div>
      </aside>
      <section className="owner-workspace">
        <header className="owner-topbar">
          <div><span className="owner-topbar-shop">{shopName}</span><ShopStatusToggle initialActive={shopActive} /></div>
          <div className="owner-topbar-actions">
            <Link href="/" className="owner-view-site">Public site <ArrowUpRight size={15} aria-hidden="true" /></Link>
            <OwnerLogout />
          </div>
        </header>
        {children}
      </section>
    </main>
  );
}
