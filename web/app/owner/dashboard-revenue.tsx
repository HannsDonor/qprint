import Link from "next/link";
import { ChevronLeft, ChevronRight } from "lucide-react";
import type { CSSProperties } from "react";
import { dashboardPeriods, type DashboardPeriod } from "@/lib/dashboard-period";
import type { getOwnerDashboardData } from "@/lib/owner-data";
import DailySummary from "./daily-summary";
import "./dashboard-revenue.css";

const periods = {
  day: { label: "Day", current: "Today", summary: "Daily summary" },
  week: { label: "Week", current: "This week", summary: "Weekly summary" },
  month: { label: "Month", current: "This month", summary: "Monthly summary" },
};
const timeZone = "Asia/Manila";
const money = new Intl.NumberFormat("en-PH", { style: "currency", currency: "PHP" });
const axisMoney = new Intl.NumberFormat("en-PH", { style: "currency", currency: "PHP", minimumFractionDigits: 0 });
const number = new Intl.NumberFormat("en-PH");
const time = new Intl.DateTimeFormat("en-PH", { timeZone, hour: "numeric", hour12: true });
const weekday = new Intl.DateTimeFormat("en-PH", { timeZone, weekday: "short" });
const calendarDate = new Intl.DateTimeFormat("en-PH", { timeZone, month: "short", day: "numeric", year: "numeric" });
const month = new Intl.DateTimeFormat("en-PH", { timeZone, month: "long", year: "numeric" });

function reportLink(period: DashboardPeriod, date?: string) {
  return { pathname: "/owner", query: { period, ...(date && { date }) } };
}

function axisLabel(period: DashboardPeriod, startsAt: Date, index: number) {
  if (period === "week") return weekday.format(startsAt);
  if (period === "month") return index % 7 === 0 ? String(index + 1) : "";
  return index % 6 === 0 || index === 23 ? time.format(startsAt) : "";
}

export default function DashboardRevenue({ data }: { data: Awaited<ReturnType<typeof getOwnerDashboardData>> }) {
  const { range, metrics, paymentSummary: { cash, qr }, revenueSeries } = data;
  const { period } = range;
  const label = periods[period];
  const last = revenueSeries[revenueSeries.length - 1].startsAt;
  const dateLabel = period === "month" ? month.format(range.start) : calendarDate.formatRange(range.start, last);
  const amount = money.format(data.revenue);
  const peak = Math.max(0, ...revenueSeries.map(({ revenue }) => revenue));
  const bucketLabel = (date: Date) => period === "day" ? time.format(date) : calendarDate.format(date);

  return <section className="revenue-card owner-dashboard-revenue" aria-labelledby="dashboard-revenue-title">
    <div className="panel-heading">
      <h2 id="dashboard-revenue-title">Revenue</h2>
      <div className="dashboard-revenue-actions">
        <nav className="dashboard-periods" aria-label="Revenue period">
          {dashboardPeriods.map((option) => <Link key={option} href={reportLink(option, range.date === range.today ? undefined : range.date)}
            aria-current={period === option ? "page" : undefined} scroll={false} prefetch={false}>{periods[option].label}</Link>)}
        </nav>
        <DailySummary title={label.summary} date={dateLabel} revenue={amount} cash={money.format(cash.amount)} qr={money.format(qr.amount)}
          collected={Number(metrics.collected)} waitingToPrint={Number(metrics.waitingToPrint)} readyForPickup={Number(metrics.readyForPickup)} />
      </div>
    </div>

    <div className="dashboard-revenue-range">
      <div className="dashboard-revenue-date">
        <Link className="dashboard-range-arrow" aria-label={`Previous ${period}`} href={reportLink(period, range.previousDate)} scroll={false} prefetch={false}>
          <ChevronLeft size={18} aria-hidden="true" />
        </Link>
        <span>{dateLabel}</span>
        {range.nextDate ? <Link className="dashboard-range-arrow" aria-label={`Next ${period}`} href={reportLink(period, range.nextDate)} scroll={false} prefetch={false}>
          <ChevronRight size={18} aria-hidden="true" />
        </Link> : <button className="dashboard-range-arrow" type="button" aria-label={`Next ${period}`} disabled>
          <ChevronRight size={18} aria-hidden="true" />
        </button>}
      </div>
      {!range.isCurrent && <Link className="owner-secondary-link" href={reportLink(period)} scroll={false} prefetch={false}>{label.current}</Link>}
    </div>

    <dl className="dashboard-revenue-total">
      <dt>Total payments received</dt>
      <dd className="revenue-value">{amount}</dd>
    </dl>
    <dl className="daily-payment-summary">
      <div><dt>Paid in cash</dt><dd>{money.format(cash.amount)} <small>{number.format(cash.count)} {cash.count === 1 ? "payment" : "payments"}</small></dd></div>
      <div><dt>Paid by QR</dt><dd>{money.format(qr.amount)} <small>{number.format(qr.count)} {qr.count === 1 ? "payment" : "payments"}</small></dd></div>
      <div><dt>Orders received</dt><dd>{number.format(metrics.received)}</dd></div>
      <div><dt>Orders handed over</dt><dd>{number.format(metrics.collected)}</dd></div>
    </dl>

    {cash.count + qr.count > 0 ? <>
      <div className="dashboard-revenue-chart-heading">
        <h3>{period === "day" ? "Revenue by hour" : "Revenue by day"}</h3>
        <span>Philippine time</span>
      </div>
      <div className="dashboard-revenue-chart" style={{ "--revenue-columns": revenueSeries.length } as CSSProperties} aria-hidden="true">
        <div className="dashboard-revenue-scale">
          {peak > 0 && <><span>{axisMoney.format(peak)}</span><span>{axisMoney.format(peak / 2)}</span></>}
          <span>{axisMoney.format(0)}</span>
        </div>
        <div className="dashboard-revenue-bars">
          {revenueSeries.map(({ key, startsAt, revenue }) => <div key={key} title={`${bucketLabel(startsAt)} · ${money.format(revenue)}`}>
            {revenue > 0 && <i style={{ height: `${revenue / peak * 100}%` }} />}
          </div>)}
        </div>
        <div className="dashboard-revenue-axis">
          {revenueSeries.map(({ key, startsAt }, index) => <span key={key}>{axisLabel(period, startsAt, index)}</span>)}
        </div>
      </div>
      <details className="dashboard-revenue-details">
        <summary>{period === "day" ? "Hourly breakdown" : "Daily breakdown"}</summary>
        <table className="owner-table" aria-label="Confirmed payments by time">
          <thead><tr><th scope="col">{period === "day" ? "Hour" : "Date"}</th><th scope="col">Revenue</th></tr></thead>
          <tbody>{revenueSeries.map(({ key, startsAt, revenue }) => <tr key={key}>
            <th scope="row">{bucketLabel(startsAt)}</th><td>{money.format(revenue)}</td>
          </tr>)}</tbody>
        </table>
      </details>
    </> : <p className="dashboard-revenue-empty">No confirmed payments in this period.</p>}
  </section>;
}
