"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";

export default function OrderAvailability({ initialActive }: { initialActive: boolean }) {
  const router = useRouter();
  const [active, setActive] = useState(initialActive);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function updateAvailability() {
    if (busy) return;
    const nextActive = !active;
    if (active && !window.confirm("Pause new orders for this shop?")) {
      return;
    }
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/owner/shop-status", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ active: nextActive }),
      });
      const result = await response.json().catch(() => null);
      if (!response.ok || typeof result?.active !== "boolean") throw new Error(result?.error ?? "Could not update order availability.");
      setActive(result.active);
      router.refresh();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Could not update order availability.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="shop-order-availability" id="order-availability">
      <div>
        <h3>New orders</h3>
        <p role="status">{active ? "Customers can place orders during your shop hours." : "New orders are paused."}</p>
      </div>
      <Button type="button" variant="outline" onClick={updateAvailability} disabled={busy}>
        {busy ? "Saving…" : active ? "Pause new orders" : "Resume new orders"}
      </Button>
      {error && <p className="scanner-error" role="alert">{error}</p>}
    </div>
  );
}
