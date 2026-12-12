import Link from "next/link";
import { ArrowRight, ClipboardList, Clock3, PackageCheck, Paintbrush, Printer } from "lucide-react";
import { Suspense } from "react";
import OwnerShell from "@/components/owner-shell";
import { getOwnerContext, getOwnerDashboardData, getOwnerDashboardSetup, type OwnerContext } from "@/lib/owner-data";
import DashboardRevenue from "./dashboard-revenue";
import OrderDayRefresh from "./order-day-refresh";

type DashboardQuery = Promise<{ period?: string | string[]; date?: string | string[] }>;

function money(amount: number) {
  return new Intl.NumberFormat("en-PH", { style: "currency", currency: "PHP" }).format(amount);
}

function titleStatus(status: string) {
  if (status === "ready_for_pickup") return "Prints ready";
  if (status === "completed") return "Handed over";
  return status.replaceAll("_", " ").replace(/\b\w/g, (letter) => letter.toUpperCase());
}

async function DashboardContent({ searchParams }: { searchParams: DashboardQuery }) {
  const owner = await getOwnerContext();

  return (
    <OwnerShell active="dashboard">
      <div className="owner-page-content">
        <header className="owner-page-heading">
          <div>
            <h1>Shop dashboard</h1>
            <p>Orders and payments for {owner.shopName}.</p>
          </div>
          <div className="owner-heading-actions">
            <Link href="/owner/storefront" className="owner-secondary-link"><Paintbrush size={17} aria-hidden="true" /> Customize storefront</Link>
            <Link href="/owner/orders" className="owner-secondary-link">View print orders <ArrowRight size={17} aria-hidden="true" /></Link>
          </div>
        </header>
        <Suspense fallback={null}><DashboardNextStep owner={owner} /></Suspense>
        <Suspense fallback={<p className="owner-dashboard-loading" role="status">Loading order counts and revenue.</p>}>
          <DashboardStats shopId={owner.shopId} searchParams={searchParams} />
        </Suspense>
      </div>
    </OwnerShell>
  );
}

async function DashboardNextStep({ owner }: { owner: OwnerContext }) {
  const { hasOrders, hasPrices } = await getOwnerDashboardSetup(owner.shopId);
  if (hasOrders && hasPrices && owner.shopActive) return null;

  return (
    <section className="owner-next-step" aria-labelledby="owner-next-step-title">
      {!hasPrices ? <>
        <div>
          <h2 id="owner-next-step-title">Set your printing prices</h2>
          <p>Save a per-page price for at least one printing mode. Then come back here to place a test order.</p>
        </div>
        <Link href="/owner/services" className="owner-primary-link">Set prices <ArrowRight size={17} aria-hidden="true" /></Link>
      </> : !owner.shopActive ? <>
        <div>
          <h2 id="owner-next-step-title">New orders are paused</h2>
          <p>Resume new orders in your shop hours settings.</p>
        </div>
        <Link href="/owner/services#order-availability" className="owner-primary-link">Manage new orders <ArrowRight size={17} aria-hidden="true" /></Link>
      </> : <>
        <div>
          <h2 id="owner-next-step-title">Try your first print order</h2>
          <ol>
            <li>Upload a PDF and get an order QR.</li>
            <li>Turn on the scanner in the header and show the order QR to the camera. Confirm payment here.</li>
            <li>Open Printing queue to find the paid order and its files.</li>
          </ol>
        </div>
        <Link href="/order" className="owner-primary-link" target="_blank" rel="noopener">
          Open test order <ArrowRight size={17} aria-hidden="true" />
        </Link>
      </>}
    </section>
  );
}

async function DashboardStats({ shopId, searchParams }: { shopId: number; searchParams: DashboardQuery }) {
  const { period, date } = await searchParams;
  const data = await getOwnerDashboardData(shopId, period, date);
  const { metrics } = data;
  const cards = [
    { label: "Orders today", value: Number(metrics.totalOrders ?? 0), icon: ClipboardList },
    { label: "Awaiting payment", value: Number(metrics.awaitingPayment ?? 0), icon: Clock3 },
    { label: "Waiting to print", value: Number(metrics.waitingToPrint ?? 0), icon: Printer },
    { label: "Orders ready", value: Number(metrics.readyForPickup ?? 0), icon: PackageCheck },
  ];
  return (
    <>
      <OrderDayRefresh today={data.range.today} />
      <section className="owner-metrics" aria-label="Today's order counts">
        {cards.map(({ label, value, icon: Icon }) => (
          <article className="owner-metric-card" key={label}>
            <div className="owner-metric-icon"><Icon size={19} aria-hidden="true" /></div>
            <div><span>{label}</span><strong>{value.toLocaleString("en-PH")}</strong></div>
          </article>
        ))}
      </section>

      <DashboardRevenue data={data} />

      <section className="recent-orders-panel">
        <div className="panel-heading">
          <h2>Today’s print orders</h2>
          <Link className="owner-secondary-link" href="/owner/orders?view=history" prefetch={false}>History <ArrowRight size={16} aria-hidden="true" /></Link>
        </div>
        {data.recentJobs.length ? (
          <div className="owner-table-wrap">
            <table className="owner-table recent-orders-table" role="table">
              <thead role="rowgroup"><tr role="row"><th scope="col" role="columnheader">Job</th><th scope="col" role="columnheader">Document</th><th scope="col" role="columnheader">Status</th><th scope="col" role="columnheader">Total</th><th scope="col" role="columnheader">Received</th></tr></thead>
              <tbody role="rowgroup">
                {data.recentJobs.map((job) => (
                  <tr key={job.job_code} role="row">
                    <td className="order-cell-code" role="cell"><strong className="job-code">{job.job_code}</strong></td>
                    <td className="order-cell-document" role="cell">{job.document_name ?? "Document"}</td>
                    <td className="order-cell-status" role="cell"><span className={"job-status " + job.status.replaceAll("_", "-")}>{titleStatus(job.status)}</span></td>
                    <td className="order-cell-amount" role="cell">{money(Number(job.total_price))}</td>
                    <td className="order-cell-date" role="cell">{new Date(job.created_at_seconds * 1000).toLocaleTimeString("en-PH", { timeZone: "Asia/Manila", hour: "numeric", minute: "2-digit" })}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="owner-empty-state">
            <strong>No orders today</strong>
            <p>Find earlier orders in History.</p>
          </div>
        )}
      </section>
    </>
  );
}

export default function OwnerDashboardPage({ searchParams }: { searchParams: DashboardQuery }) {
  return <Suspense fallback={<div className="owner-loading">Loading your shop dashboard.</div>}><DashboardContent searchParams={searchParams} /></Suspense>;
}
