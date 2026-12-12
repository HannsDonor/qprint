"use client";

import { X } from "lucide-react";
import { useId, useRef } from "react";
import "./daily-summary.css";

type DailySummaryProps = {
  title: string;
  date: string;
  revenue: string;
  cash: string;
  qr: string;
  collected: number;
  waitingToPrint: number;
  readyForPickup: number;
};

export default function DailySummary({
  title, date, revenue, cash, qr, collected, waitingToPrint, readyForPickup,
}: DailySummaryProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const trigger = useRef<HTMLButtonElement>(null);

  return (
    <>
      <button
        ref={trigger}
        type="button"
        className="owner-secondary-link daily-summary-trigger"
        aria-haspopup="dialog"
        onClick={() => dialog.current?.showModal()}
      >
        {title}
      </button>
      <dialog
        ref={dialog}
        className="owner-daily-summary"
        aria-labelledby={titleId}
        onClose={() => trigger.current?.focus()}
      >
        <header className="daily-summary-heading">
          <div>
            <h2 id={titleId}>{title}</h2>
            <p>{date}</p>
          </div>
          <button type="button" className="daily-summary-close" aria-label="Close summary" onClick={() => dialog.current?.close()}>
            <X size={18} aria-hidden="true" />
          </button>
        </header>

        <dl className="daily-summary-payments">
          <div className="daily-summary-total">
            <dt>Confirmed payments</dt>
            <dd>{revenue}</dd>
          </div>
          <div><dt>Cash</dt><dd>{cash}</dd></div>
          <div><dt>QR payments</dt><dd>{qr}</dd></div>
        </dl>

        <dl className="daily-summary-orders">
          <div className="daily-summary-collected">
            <dt>Orders handed over</dt><dd>{collected.toLocaleString("en-PH")}</dd>
          </div>
          <div><dt>Today’s orders waiting to print</dt><dd>{waitingToPrint.toLocaleString("en-PH")}</dd></div>
          <div><dt>Today’s orders ready</dt><dd>{readyForPickup.toLocaleString("en-PH")}</dd></div>
        </dl>
      </dialog>
    </>
  );
}
