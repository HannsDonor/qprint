"use client";

import { useEffect, useState } from "react";
import { Pause, Play } from "lucide-react";
import { Button } from "@/components/ui/button";
import { nextOpeningMessage, shopAvailability, type ShopHours } from "@/lib/shop-hours";
import { SaveStatus, useSettingsSave } from "./settings-controls";

export default function OrderAvailability({ initialActive, hours, initialTime }: {
  initialActive: boolean; hours: ShopHours | null; initialTime: number;
}) {
  const [active, setActive] = useState(initialActive);
  const [now, setNow] = useState(() => new Date(initialTime));
  const state = useSettingsSave(false);
  const { open, opensAt } = shopAvailability(active, hours, now);

  useEffect(() => {
    const tick = () => setNow(new Date());
    const timer = window.setInterval(tick, 15000);
    window.addEventListener("focus", tick);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", tick);
    };
  }, []);

  function updateAvailability() {
    if (active && !window.confirm("Pause new orders for this shop?")) return;
    void state.save(async () => {
      const response = await fetch("/api/owner/shop-status", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ active: !active }),
      });
      const result = await response.json().catch(() => null);
      if (!response.ok || typeof result?.active !== "boolean") throw new Error(result?.error ?? "Could not update order availability.");
      setActive(result.active);
      setNow(new Date());
    });
  }

  return <div className="shop-order-availability" id="order-availability">
    <span className="settings-badge" role="status" data-muted={!open}>
      {!active ? "Paused" : open ? "Open" : "Closed"}
    </span>
    {opensAt && <small>{nextOpeningMessage(opensAt, now)}</small>}
    <Button type="button" variant="outline" onClick={updateAvailability} disabled={state.busy}>
      {active ? <Pause aria-hidden="true" /> : <Play aria-hidden="true" />}
      {active ? "Pause new orders" : "Resume new orders"}
    </Button>
    <SaveStatus state={state} />
  </div>;
}
