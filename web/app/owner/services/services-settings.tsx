"use client";

import { useState } from "react";
import { Clock3, CreditCard, Printer } from "lucide-react";
import type { PrintPreset } from "@/lib/print-presets";
import type { PrintRates } from "@/lib/print-rates";
import type { ShopHours } from "@/lib/shop-hours";
import ServiceCreateForm from "./service-create-form";
import PaymentQrForm from "./payment-qr-form";
import OrderAvailability from "./order-availability";
import { HoursForm, PresetsForm, PriorityForm } from "./shop-print-forms";
import "./shop-print-forms.css";

type ServicesProps = {
  initialActive: boolean;
  initialTime: number;
  initialHours: ShopHours | null;
  initialPresets: PrintPreset[];
  initialRates: PrintRates;
  priority: { enabled: boolean; feeCents: number };
  paymongo: "Live" | "Test" | null;
};

export default function ServicesSettings({ initialActive, initialTime, initialHours, initialPresets, initialRates, priority, paymongo }: ServicesProps) {
  const [hours, setHours] = useState(initialHours);
  const [rates, setRates] = useState(initialRates);

  return <div className="owner-page-content services-settings">
    <header className="owner-page-heading">
      <h1>Services &amp; pricing</h1>
      <OrderAvailability initialActive={initialActive} hours={hours} initialTime={initialTime} />
    </header>
    <section className="services-group" aria-labelledby="printing-heading">
      <h2 id="printing-heading"><Printer aria-hidden="true" /> Printing</h2>
      <div className="owner-settings-grid">
        <ServiceCreateForm rates={rates} onSaved={setRates} />
        <PriorityForm initialEnabled={priority.enabled} initialFee={(priority.feeCents / 100).toFixed(2)} />
      </div>
      <PresetsForm initialPresets={initialPresets} availability={rates.availability} />
    </section>
    <section className="services-group" aria-labelledby="payments-heading">
      <h2 id="payments-heading"><CreditCard aria-hidden="true" /> Payments</h2>
      <div className="owner-settings-panel">
        <h3>Payment methods</h3>
        <div className="payment-method">
          <div><h4>Cash</h4><p>Confirm payment at the counter.</p></div>
          <span className="settings-badge">Accepted</span>
        </div>
        {paymongo ? <div className="payment-method">
          <div><h4>GCash &amp; QR Ph via PayMongo</h4>
            <p>The scanner generates a QR per order. PayMongo confirms payment automatically.</p></div>
          <span className="settings-badge" data-muted={paymongo === "Test"}>{paymongo} mode</span>
        </div> : <PaymentQrForm />}
      </div>
    </section>
    <section className="services-group" aria-labelledby="operations-heading">
      <h2 id="operations-heading"><Clock3 aria-hidden="true" /> Operations</h2>
      <HoursForm savedHours={hours} onSaved={setHours} />
    </section>
  </div>;
}
