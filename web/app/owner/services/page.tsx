import { Suspense } from "react";
import Link from "next/link";
import OwnerShell from "@/components/owner-shell";
import { getOwnerContext, getOwnerServices } from "@/lib/owner-data";
import { paymongoMerchant } from "@/lib/paymongo";
import ServiceCreateForm from "./service-create-form";
import PaymentQrForm from "./payment-qr-form";
import { db } from "@/lib/db";
import { readShopHours, readShopPresets, readShopPrioritySettings } from "@/lib/shop-print-settings";
import { HoursForm, PresetsForm, PriorityForm } from "./shop-print-forms";

async function ServicesContent() {
  const owner = await getOwnerContext();
  const paymongo = paymongoMerchant(owner.shopId);
  const [services, hours, presets, prioritySettings] = await Promise.all([
    getOwnerServices(owner.shopId), readShopHours(db, [owner.shopId]), readShopPresets(db, owner.shopId),
    readShopPrioritySettings(db, [owner.shopId]),
  ]);
  const priority = prioritySettings.get(owner.shopId);
  const prices = new Map((services[0]?.prices ?? []).map((price) => [price.color_mode, price]));
  const initialPrices = {
    black_white: prices.get("black_white")?.price ?? "0.00",
    colored: prices.get("colored")?.price ?? "0.00",
  };

  return <OwnerShell ownerName={owner.fullName} shopName={owner.shopName} shopActive={owner.shopActive} active="services">
    <div className="owner-page-content">
      <header className="owner-page-heading"><h1>Services &amp; pricing</h1>
        <Link href="/owner/storefront" className="owner-secondary-link">Customize storefront</Link>
      </header>
      <div className="owner-settings-grid">
        <section className="owner-settings-panel" aria-labelledby="print-rates-title">
          <h2 id="print-rates-title">Printing prices</h2>
          <p>Set what customers pay per page. New prices apply to future orders.</p>
          <ServiceCreateForm initialPrices={initialPrices} />
        </section>
        <PriorityForm initialEnabled={priority?.enabled ?? false} initialFee={((priority?.feeCents ?? 0) / 100).toFixed(2)} />
        <section className="owner-settings-panel" aria-labelledby="payment-qr-title">
          <h2 id="payment-qr-title">{paymongo ? "PayMongo QR Ph" : "GCash payment QR"}</h2>
          {paymongo
            ? <p>The counter generates a QR for each order and confirms payment automatically. {paymongo.live ? "Live mode." : "Test mode."}</p>
            : <><p>Customers scan this code at the counter to pay by GCash.</p><PaymentQrForm /></>}
        </section>
        <HoursForm initialHours={hours.get(owner.shopId) ?? null} />
        <PresetsForm initialPresets={presets} />
      </div>
    </div>
  </OwnerShell>;
}

export default function OwnerServicesPage() {
  return <Suspense fallback={<div className="owner-loading">Loading services and pricing.</div>}><ServicesContent /></Suspense>;
}
