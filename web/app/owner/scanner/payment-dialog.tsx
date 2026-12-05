"use client";

import { X } from "lucide-react";
import { useEffect, useId, useRef, type ReactNode } from "react";
import "../daily-summary.css";

export default function PaymentDialog({ title, jobCode, busy, onDismiss, children }: {
  title: string;
  jobCode: string;
  busy: boolean;
  onDismiss: () => void;
  children: ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const titleId = useId();

  useEffect(() => {
    const modal = dialog.current;
    if (!modal) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    modal.showModal();
    heading.current?.focus({ preventScroll: true });
    return () => {
      if (modal.open) modal.close();
      document.body.style.overflow = previousOverflow;
    };
  }, []);

  return <dialog ref={dialog} className="owner-daily-summary scanner-payment-dialog" aria-labelledby={titleId}
    onCancel={(event) => { event.preventDefault(); if (!busy) onDismiss(); }}>
    <header className="daily-summary-heading">
      <div>
        <h2 id={titleId} ref={heading} tabIndex={-1}>{title}</h2>
        <p>{jobCode}</p>
      </div>
      <button type="button" className="daily-summary-close" aria-label="Close order review" disabled={busy} onClick={onDismiss}>
        <X size={18} aria-hidden="true" />
      </button>
    </header>
    <div className="scanner-payment-content scanner-payment-dialog-body">{children}</div>
  </dialog>;
}
