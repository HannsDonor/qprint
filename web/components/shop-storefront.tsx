import type { CSSProperties } from "react";
import Image from "next/image";
import Link from "next/link";
import { ArrowRight, Clock3, MapPin, Minus, Phone, Plus, Printer, Zap } from "lucide-react";
import { printColorLabels } from "@/lib/print-colors";
import { nextOpeningMessage, shopDays } from "@/lib/shop-hours";
import { storefrontColors, type StorefrontSettings, type StorefrontShop } from "@/lib/shop-storefront";
import "./shop-storefront.css";

const peso = new Intl.NumberFormat("en-PH", { style: "currency", currency: "PHP" });
const time = new Intl.DateTimeFormat("en-PH", { timeZone: "UTC", hour: "numeric", minute: "2-digit", hour12: true });
const week = [...shopDays.slice(1), shopDays[0]];

function timeLabel(value: string) {
  return time.format(new Date(`2000-01-01T${value}:00Z`));
}

function StorefrontBrand({ preview }: { preview: boolean }) {
  const brand = <><span className="order-brand-mark" aria-hidden="true"><i /><i /><i /><i /></span><span>qprint<span>.</span></span></>;
  return preview ? <span className="order-brand">{brand}</span> : <Link href="/" className="order-brand" aria-label="QPrint home">{brand}</Link>;
}

export default function ShopStorefront({ shop, settings, logo, cover, preview = false, embedded = false }: {
  shop: StorefrontShop; settings: StorefrontSettings; logo?: string; cover?: string; preview?: boolean; embedded?: boolean;
}) {
  const { accent, hero, actionInk } = storefrontColors(settings);
  const style = { "--storefront-accent": accent, "--storefront-hero": hero, "--storefront-action-ink": actionInk } as CSSProperties;
  const Heading = preview || embedded ? "h2" : "h1";
  const SectionHeading = preview || embedded ? "h3" : "h2";
  const hasRates = shop.rates.length > 0;
  const accepting = hasRates && shop.availability.open;
  const status = !hasRates ? "Printing prices coming soon" : accepting ? "Accepting print orders" : nextOpeningMessage(shop.availability.opensAt);
  const orderLabel = accepting ? "Start a print order" : "Prepare a print order";
  const about = settings.hideAbout ? null : settings.about.trim() || shop.description;
  const number = shop.contactNumber?.trim().replace(/[^+\d]/g, "");

  return <div className={preview ? "storefront qp-dark-theme" : "storefront"} style={style} data-palette={settings.palette}>
    {!embedded && <header className="storefront-topbar">
      <StorefrontBrand preview={preview} />
      {preview ? <span className="storefront-return">Find shops</span> : <Link className="storefront-return" href="/#find-a-shop">Find shops</Link>}
    </header>}
    <div className="storefront-content">
      <section className="storefront-hero" data-layout={settings.layout}>
        <div className="storefront-hero-copy">
          {(logo || !embedded) && <div className="storefront-logo" aria-hidden="true">
            {logo ? <Image src={logo} alt="" fill unoptimized loading="eager" /> : [...shop.name.trim()][0]?.toLocaleUpperCase("en-PH")}
          </div>}
          <div className="storefront-hero-text">
            <p className="storefront-status" data-open={accepting}><span />{status}</p>
            <Heading>{shop.name}</Heading>
            {settings.tagline.trim() && <p className="storefront-tagline">{settings.tagline.trim()}</p>}
          </div>
          {hasRates && (preview
            ? <span className="storefront-order">{orderLabel} <ArrowRight size={18} aria-hidden="true" /></span>
            : <Link href={`/order?shop=${shop.id}`} className="storefront-order">{orderLabel} <ArrowRight size={18} aria-hidden="true" /></Link>)}
        </div>
        <div className="storefront-hero-media" aria-hidden="true">
          {cover ? <Image src={cover} alt="" fill unoptimized loading="eager" />
            : <div className="storefront-paper-stack"><span /><span /><span><Printer size={38} strokeWidth={1.5} /></span></div>}
        </div>
      </section>
      <div className="storefront-details">
        <section className="storefront-panel">
          <SectionHeading>Printing prices</SectionHeading>
          {hasRates ? <dl className="storefront-rates">
            {shop.rates.map(({ mode, price, varies }) => <div key={mode}>
              <dt>{printColorLabels[mode]}</dt><dd>{varies && <span>From </span>}<strong>{peso.format(price)}</strong><span> / page</span></dd>
            </div>)}
          </dl> : <p className="storefront-muted">This shop hasn’t listed its printing prices yet.</p>}
          {hasRates && shop.priorityFeeCents !== null && <p className="storefront-priority"><Zap size={18} aria-hidden="true" />
            <span>Priority printing · {shop.priorityFeeCents ? `+${peso.format(shop.priorityFeeCents / 100)} per order` : "No extra fee"}</span>
          </p>}
        </section>
        <section className="storefront-panel">
          <SectionHeading>Visit the shop</SectionHeading>
          <ul className="storefront-visit" role="list">
            <li><MapPin size={18} aria-hidden="true" /><span>{shop.address}</span></li>
            {shop.contactNumber && <li><Phone size={18} aria-hidden="true" />
              {!preview && number && /^\+?\d+$/.test(number) ? <a href={`tel:${number}`}>{shop.contactNumber}</a> : <span>{shop.contactNumber}</span>}
            </li>}
            {shop.hours && <li className="storefront-hours"><Clock3 size={18} aria-hidden="true" />
              <details>
                <summary>Weekly hours <Plus size={16} className="storefront-hours-open" aria-hidden="true" /><Minus size={16} className="storefront-hours-close" aria-hidden="true" /></summary>
                <dl>{week.map((day) => {
                  const hours = shop.hours?.[day];
                  return <div key={day}><dt>{day}</dt><dd>{hours ? `${timeLabel(hours.opens)} – ${timeLabel(hours.closes)}` : "Closed"}</dd></div>;
                })}</dl>
              </details>
            </li>}
          </ul>
        </section>
        {about && <section className="storefront-panel storefront-about"><SectionHeading>About this shop</SectionHeading><p>{about}</p></section>}
      </div>
    </div>
  </div>;
}
