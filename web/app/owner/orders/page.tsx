import { Suspense } from "react";
import Link from "next/link";
import { CalendarDays, ChevronLeft, ChevronRight, History, Search } from "lucide-react";
import OwnerShell from "@/components/owner-shell";
import { getOwnerContext, getOwnerOrders } from "@/lib/owner-data";
import { collectedFileRetentionHours, paidFileRetentionDays, paymentWindowHours } from "@/lib/order-retention";
import { paymongoMerchant } from "@/lib/paymongo";
import OrdersList from "./orders-list";
import OrderDayRefresh from "../order-day-refresh";
import "./orders.css";

type Props = PageProps<"/owner/orders">;
const historyPath = "/owner/orders?view=history";

async function OrdersContent({ searchParams }: Pick<Props, "searchParams">) {
  const owner = await getOwnerContext();
  const { orders, history, today, yesterday, date, search, page, hasNext } = await getOwnerOrders(owner.shopId, await searchParams);
  const dayLabel = new Date(today + "T00:00:00Z").toLocaleDateString("en-PH", {
    timeZone: "Asia/Manila", month: "long", day: "numeric", year: "numeric",
  });
  const pageLink = (number: number) => ({ pathname: "/owner/orders", query: {
    ...(history && { view: "history" }), ...(date && { date }), ...(search && { q: search }), page: number,
  } });
  const filtered = Boolean(date || search);
  return <OwnerShell active="orders">
    <OrderDayRefresh today={today} />
    <div className="owner-page-content">
      <header className="owner-page-heading"><div><h1>Print orders</h1><p>{owner.shopName} · Philippine time</p></div></header>
      <section className="orders-panel" aria-label="Shop orders">
        <div className="orders-toolbar">
          <nav aria-label="Order period" className="orders-period">
            <Link href="/owner/orders" prefetch={false} aria-current={!history ? "page" : undefined}><CalendarDays size={17} />Today</Link>
            <Link href={historyPath} prefetch={false} aria-current={history ? "page" : undefined}><History size={17} />History</Link>
          </nav>
          <span>{history ? "Orders placed before today" : dayLabel}</span>
        </div>
        {history && <form className="orders-filters" action="/owner/orders" method="get" key={JSON.stringify([date, search])}>
          <input type="hidden" name="view" value="history" />
          <label>Order code<input type="search" name="q" defaultValue={search} maxLength={32} placeholder="Full or partial code" /></label>
          <label>Order date<input type="date" name="date" max={yesterday} defaultValue={date} /></label>
          <button type="submit"><Search size={16} />Search</button>
          {filtered && <Link href={historyPath} prefetch={false}>Clear filters</Link>}
        </form>}
        {orders.length ? <OrdersList key={orders.map((order) => `${order.id}-${order.status}`).join(",")}
          manualGcash={!paymongoMerchant(owner.shopId)} initialOrders={orders} />
          : <div className="orders-empty">
            {history ? <History size={28} /> : <CalendarDays size={28} />}
            <strong>{filtered || page > 1 ? "No matching orders" : history ? "No earlier orders" : "No orders today"}</strong>
            <p>{filtered ? "Try another order code or date." : page > 1 ? "Return to the previous page."
              : history ? "Past orders will appear here after midnight." : "New orders will appear here. Find earlier orders in History."}</p>
          </div>}
        {(page > 1 || hasNext) && <nav className="orders-pages" aria-label="Order pages">
          {page > 1 && <Link href={pageLink(page - 1)} prefetch={false}><ChevronLeft size={16} />Previous</Link>}
          <span>Page {page}</span>
          {hasNext && <Link href={pageLink(page + 1)} prefetch={false}>Next<ChevronRight size={16} /></Link>}
        </nav>}
        {orders.length > 0 && <details className="orders-policy">
          <summary>Payment and file retention</summary>
          <p>Customers have {paymentWindowHours} hour to pay. Paid files expire after {paidFileRetentionDays} days or within {collectedFileRetentionHours} hours of confirmed receipt, whichever comes first.</p>
        </details>}
      </section>
    </div>
  </OwnerShell>;
}

export default function OwnerOrdersPage({ searchParams }: Props) {
  return <Suspense fallback={<div className="owner-loading">Loading print orders…</div>}><OrdersContent searchParams={searchParams} /></Suspense>;
}
