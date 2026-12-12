import Link from "next/link";
import type { ReactNode } from "react";
import { ArrowUpRight, ClipboardList, LayoutDashboard, ListOrdered, ScanLine, Settings2, Store } from "lucide-react";
import OwnerLogout from "@/components/owner-logout";
import QPrintBrand from "@/components/qprint-brand";
import ShopStatusToggle from "@/components/shop-status-toggle";

const ownerNav = [
  { key: "dashboard", href: "/owner", label: "Dashboard", shortLabel: "Home", icon: LayoutDashboard },
  { key: "services", href: "/owner/services", label: "Services & pricing", shortLabel: "Services", icon: Settings2 },
  { key: "orders", href: "/owner/orders", label: "Print orders", shortLabel: "Orders", icon: ClipboardList },
  { key: "scanner", href: "/owner/scanner", label: "QR scanner", shortLabel: "Scan", icon: ScanLine },
  { key: "queue", href: "/owner/queue", label: "Printing queue", shortLabel: "Queue", icon: ListOrdered },
  { key: "storefront", href: "/owner/storefront", label: "Storefront", shortLabel: "Storefront", icon: Store },
] as const;

export default function OwnerShell({ children, ownerName, shopName, shopActive, active }: {
  children: ReactNode;
  ownerName: string;
  shopName: string;
  shopActive: boolean;
  active: typeof ownerNav[number]["key"];
}) {
  return (
    <main className="owner-app qp-page-art">
      <header className="qp-topbar owner-topbar">
        <QPrintBrand />
        <div className="owner-shop-context">
          <div className="owner-shop-identity"><strong>{shopName}</strong><small>{ownerName}</small></div>
          <ShopStatusToggle initialActive={shopActive} />
        </div>
        <div className="owner-topbar-actions">
          <Link href="/" className="qp-nav-action owner-view-site">Public site <ArrowUpRight size={15} aria-hidden="true" /></Link>
          <OwnerLogout />
        </div>
      </header>
      <nav className="owner-nav" aria-label="Shop owner navigation">
        {ownerNav.map(({ key, href, label, shortLabel, icon: Icon }) => (
          <Link key={key} href={href} aria-label={label} aria-current={active === key ? "page" : undefined}>
            <Icon className="owner-nav-icon" size={17} aria-hidden="true" />
            <span className="owner-nav-label-wide">{label}</span>
            <span className="owner-nav-label-compact">{shortLabel}</span>
          </Link>
        ))}
      </nav>
      <section className="owner-workspace">
        {children}
      </section>
    </main>
  );
}
