"use client";

import Image from "next/image";
import { useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { readQrImage } from "../scanner/scan-qr";

export default function PaymentQrForm() {
  const [revision, setRevision] = useState(0);
  const [imageMissing, setImageMissing] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  async function upload(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!file || busy) return;
    const form = event.currentTarget;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      if (file.size > 2 * 1024 * 1024 || !["image/png", "image/jpeg"].includes(file.type)) {
        throw new Error("Choose a PNG or JPG QR image up to 2 MB.");
      }
      const qr = await readQrImage(file).catch(() => null);
      if (!qr) throw new Error("No readable QR code was found. Upload a clear image of your GCash QR.");
      const body = new FormData();
      body.set("image", file);
      const response = await fetch("/api/owner/payments/qr", { method: "PUT", body });
      const result = await response.json().catch(() => null);
      if (!response.ok) throw new Error(result?.error ?? "Could not save the payment QR.");
      form.reset();
      setFile(null);
      setRevision(Date.now());
      setImageMissing(false);
      setMessage("Payment QR saved.");
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Could not save the payment QR.");
    } finally {
      setBusy(false);
    }
  }

  return <form className="payment-qr-form" onSubmit={upload}>
    {!imageMissing ? <Image unoptimized src={`/api/owner/payments/qr?v=${revision}`} alt="Current shop GCash payment QR" width={160} height={160} className="shop-payment-qr-image" onError={() => setImageMissing(true)} />
      : <p>No saved payment QR is available.</p>}
    <label className="scanner-field">Upload a payment QR image
      <input type="file" accept="image/png,image/jpeg" disabled={busy} onChange={(event) => { setFile(event.target.files?.[0] ?? null); setError(""); setMessage(""); }} />
    </label>
    <Button type="submit" disabled={!file || busy}>{busy ? "Saving QR…" : "Save payment QR"}</Button>
    {error && <p className="scanner-error" role="alert">{error}</p>}
    {message && <p className="scanner-success" role="status">{message}</p>}
  </form>;
}
