import Link from "next/link";
import { ArrowRight, ClipboardList, Clock3, PackageCheck, Paintbrush, Printer } from "lucide-react";
import { Suspense } from "react";
import OwnerShell from "@/components/owner-shell";
import { getOwnerContext, getOwnerDashboardData, getOwnerDashboardSetup, type OwnerContext } from "@/lib/owner-data";
import DailySummary from "./daily-summary";

function money(amount: number) {
  return new Intl.NumberFormat("en-PH", { style: "currency", currency: "PHP" }).format(amount);
}

function titleStatus(status: string) {
  if (status === "completed") return "Collected";
  return status.replaceAll("_", " ").replace(/\b\w/g, (letter) => letter.toUpperCase());
}

async function DashboardContent() {
  const owner = await getOwnerContext();

  return (
    <OwnerShell ownerName={owner.fullName} shopName={owner.shopName} shopActive={owner.shopActive} active="dashboard">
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
          <DashboardStats shopId={owner.shopId} />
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
          <h2 id="owner-next-step-title">Open your shop</h2>
          <p>Turn orders back on to accept payments during shop hours.</p>
        </div>
      </> : <>
        <div>
          <h2 id="owner-next-step-title">Try your first print order</h2>
          <ol>
            <li>Upload a PDF and get an order QR.</li>
            <li>Open QR scanner in the sidebar and present the order QR to the counter camera. Confirm payment there.</li>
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

async function DashboardStats({ shopId }: { shopId: number }) {
  const data = await getOwnerDashboardData(shopId);
  const { metrics } = data;
  const cards = [
    { label: "Total print orders", value: Number(metrics.totalOrders ?? 0), icon: ClipboardList },
    { label: "Awaiting payment", value: Number(metrics.awaitingPayment ?? 0), icon: Clock3 },
    { label: "Waiting to print", value: Number(metrics.waitingToPrint ?? 0), icon: Printer },
    { label: "Ready for pickup", value: Number(metrics.readyForPickup ?? 0), icon: PackageCheck },
  ];
  const hourly = Array.from({ length: 12 }, (_, index) => {
    const hour = index + 8;
    return data.hourlyRevenue.find((item) => item.hour === hour)?.revenue ?? 0;
  });
  const peakHour = Math.max(...hourly, 0);

  return (
    <>
      <section className="owner-metrics" aria-label="Order counts">
        {cards.map(({ label, value, icon: Icon }) => (
          <article className="owner-metric-card" key={label}>
            <div className="owner-metric-icon"><Icon size={19} aria-hidden="true" /></div>
            <div><span>{label}</span><strong>{value.toLocaleString("en-PH")}</strong></div>
          </article>
        ))}
      </section>

      <section className="revenue-card owner-dashboard-revenue">
        <div className="panel-heading">
          <h2>Today&apos;s revenue</h2>
          <DailySummary
            date={data.dayStart.toLocaleDateString("en-PH", { timeZone: "Asia/Manila", weekday: "short", month: "short", day: "numeric" })}
            revenue={money(data.revenueToday)}
            cash={money(data.paymentSummary.cash.amount)}
            qr={money(data.paymentSummary.qr.amount)}
            collectedToday={Number(metrics.collectedToday ?? 0)}
            waitingToPrint={Number(metrics.waitingToPrint ?? 0)}
            readyForPickup={Number(metrics.readyForPickup ?? 0)}
          />
        </div>
        <strong className="revenue-value">{money(data.revenueToday)}</strong>
        <span className="revenue-caption">Confirmed payments</span>
        <dl className="daily-payment-summary">
          <div><dt>Cash</dt><dd>{money(data.paymentSummary.cash.amount)} <small>{data.paymentSummary.cash.count} paid</small></dd></div>
          <div><dt>QR payments</dt><dd>{money(data.paymentSummary.qr.amount)} <small>{data.paymentSummary.qr.count} paid</small></dd></div>
        </dl>
        <div className="revenue-chart" aria-label="Hourly confirmed payment revenue">
          <div className="chart-gridline gridline-one" />
          <div className="chart-gridline gridline-two" />
          <div className="chart-gridline gridline-three" />
          <div className="chart-bars">
            {hourly.map((amount, index) => (
              <i key={index} title={formatHour(index + 8) + " · " + money(amount)} style={{ height: peakHour ? (amount / peakHour * 100) + "%" : "0" }} />
            ))}
          </div>
          <div className="chart-labels" aria-hidden="true"><span>8 AM</span><span>11 AM</span><span>2 PM</span><span>5 PM</span><span>7 PM</span></div>
        </div>
        <small className="chart-data-note">{peakHour === 0 ? "No payments recorded from 8 AM to 7 PM." : "Payments recorded by hour, 8 AM to 7 PM."}</small>
      </section>

      <section className="recent-orders-panel">
        <div className="panel-heading"><h2>Recent print orders</h2></div>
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
                    <td className="order-cell-date" role="cell">{new Date(job.created_at).toLocaleDateString("en-PH", { month: "short", day: "numeric" })}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="owner-empty-state">
            <strong>No print orders yet</strong>
            <p>Customer orders will appear here.</p>
          </div>
        )}
      </section>
    </>
  );
}

function formatHour(hour: number) {
  return (hour % 12 || 12) + (hour < 12 ? " AM" : " PM");
}

export default function OwnerDashboardPage() {
  return <Suspense fallback={<div className="owner-loading">Loading your shop dashboard.</div>}><DashboardContent /></Suspense>;
}
