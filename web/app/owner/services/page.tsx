import { Suspense } from "react";
import OwnerShell from "@/components/owner-shell";
import { db } from "@/lib/db";
import { getOwnerContext, getOwnerServices } from "@/lib/owner-data";
import { paymongoMerchant } from "@/lib/paymongo";
import { readShopHours, readShopPresets, readShopPrioritySettings } from "@/lib/shop-print-settings";
import ServicesSettings from "./services-settings";

async function ServicesContent() {
  const owner = await getOwnerContext();
  const paymongo = paymongoMerchant(owner.shopId);
  const [services, hours, presets, prioritySettings] = await Promise.all([
    getOwnerServices(owner.shopId), readShopHours(db, [owner.shopId]), readShopPresets(db, owner.shopId),
    readShopPrioritySettings(db, [owner.shopId]),
  ]);
  const prices = services[0]?.prices ?? [];
  const bw = prices.find(rate => rate.color_mode === "black_white");
  const color = prices.find(rate => rate.color_mode === "colored");
  return <OwnerShell active="services">
    <ServicesSettings key={owner.shopId} initialActive={owner.shopActive} initialTime={new Date().getTime()}
      initialHours={hours.get(owner.shopId) ?? null} initialPresets={presets}
      initialRates={{
        prices: { black_white: bw?.price ?? "0.00", colored: color?.price ?? "0.00" },
        availability: { black_white: bw?.is_available === 1 && Number(bw.price) > 0, colored: color?.is_available === 1 && Number(color.price) > 0 },
      }}
      priority={prioritySettings.get(owner.shopId) ?? { enabled: false, feeCents: 0 }}
      paymongo={paymongo ? (paymongo.live ? "Live" : "Test") : null} />
  </OwnerShell>;
}

export default function OwnerServicesPage() {
  return <Suspense fallback={<div className="owner-loading">Loading services and pricing.</div>}><ServicesContent /></Suspense>;
}
