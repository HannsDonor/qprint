"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import { useEffect, useState } from "react";
import { QRCodeSVG } from "qrcode.react";
import { Download } from "lucide-react";
import { expirySecondsLeft, formatExpiryCountdown } from "@/lib/expiry-countdown";

const SaveToGoogleDrive = dynamic(() => import("./save-to-google-drive"));
const driveClientId = process.env.NEXT_PUBLIC_GOOGLE_DRIVE_CLIENT_ID?.trim();

export type OrderResult = {
  jobCode: string;
  qrToken: string;
  expiresAt: string;
  priority?: boolean;
};

export default function OrderConfirmation({ order, files }: { order: OrderResult; files: File[] }) {
  const { jobCode, qrToken, expiresAt } = order;
  const [secondsLeft, setSecondsLeft] = useState(() => expirySecondsLeft(expiresAt));
  const expired = secondsLeft === 0;

  useEffect(() => {
    const timer = window.setInterval(() => setSecondsLeft(expirySecondsLeft(expiresAt)), 1000);
    return () => window.clearInterval(timer);
  }, [expiresAt]);

  function downloadQRCode() {
    const svg = document.getElementById("pickup-qr");
    if (!(svg instanceof SVGSVGElement)) return;
    const source = new XMLSerializer().serializeToString(svg);
    const url = URL.createObjectURL(new Blob([source], { type: "image/svg+xml;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = `${jobCode}.svg`;
    link.click();
    URL.revokeObjectURL(url);
  }

  return <>
    <div className="qr-preview-card">
      {!expired && <div className="qr-code-frame">
        <QRCodeSVG id="pickup-qr" title="QPrint order QR code" value={JSON.stringify({ jobCode, qrToken })}
          size={184} level="H" marginSize={4} fgColor="#000000" bgColor="#ffffff" />
      </div>}
      <strong className="qr-reference">{jobCode}</strong>
      {order.priority && <strong className="order-priority-label">Priority printing</strong>}
      {expired ? <p className="qr-reference-hint" role="status">The payment window ended. Track this order to check its status.</p> : <>
        <p className="qr-reference-hint">{order.priority ? "Show this QR at a shop that offers priority printing." : "Show this QR at the counter to pay."}</p>
        <div className={`document-countdown ${secondsLeft < 300 ? "urgent" : ""}`}>
          <span>QR expires in</span><strong>{formatExpiryCountdown(secondsLeft)}</strong>
        </div>
        <button type="button" className="qr-download" onClick={downloadQRCode}>
          <Download size={16} aria-hidden="true" /> Save QR code
        </button>
      </>}
      <Link className="flow-button" href={`/track#${new URLSearchParams({ jobCode, token: qrToken })}`}>Track this order</Link>
    </div>
    {driveClientId && files.length > 0 && <SaveToGoogleDrive clientId={driveClientId} files={files} />}
  </>;
}
