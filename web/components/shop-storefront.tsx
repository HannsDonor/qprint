"use client";

import { useRef, type CSSProperties, type ReactNode } from "react";
import Image from "next/image";
import Link from "next/link";
import { ArrowLeft, ArrowRight, Check, Clock3, MapPin, Maximize2, Phone, Printer, X, Zap } from "lucide-react";
import QPrintBrand from "@/components/qprint-brand";
import { printColorLabels } from "@/lib/print-colors";
import { nextOpeningMessage, shopDays } from "@/lib/shop-hours";
import { type Section, type Photo, storefrontColors, type StorefrontSettings, type StorefrontShop } from "@/lib/shop-storefront";
import "./shop-storefront.css";

const peso = new Intl.NumberFormat("en-PH", { style: "currency", currency: "PHP" });
const time = new Intl.DateTimeFormat("en-PH", { timeZone: "UTC", hour: "numeric", minute: "2-digit", hour12: true });
const week = [...shopDays.slice(1), shopDays[0]];

function timeLabel(value: string) {
  return time.format(new Date(`2000-01-01T${value}:00Z`));
}

function GalleryPhoto({ src, caption, preview }: { src: string; caption: string; preview: boolean }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const image = <Image src={src} fill unoptimized alt={caption} loading="lazy" />;
  return <figure>
    {preview ? <div>{image}</div> : <button type="button" onClick={() => dialog.current?.showModal()} aria-label={`Enlarge ${caption}`}>
      {image}<Maximize2 size={18} /></button>}
    {!preview && <dialog ref={dialog} aria-label={caption} onClick={event => {
      if (event.target === event.currentTarget) dialog.current?.close();
    }}>
      <button type="button" aria-label="Close photo" onClick={() => dialog.current?.close()}><X /></button>
      <Image src={src} fill unoptimized alt={caption} loading="lazy" />
    </dialog>}
  </figure>;
}

export default function ShopStorefront({ shop, settings, logo, cover, photos = [], preview = false, embedded = false }: {
  photos?: { slot: Photo; src: string }[];
  shop: StorefrontShop; settings: StorefrontSettings; logo?: string; cover?: string; preview?: boolean; embedded?: boolean;
}) {
  const { accent, hero, actionInk, button, text } = storefrontColors(settings);
  const font = { System: "inherit", Georgia: "Georgia, serif", Helvetica: "Helvetica, Arial, sans-serif",
    Trebuchet: '"Trebuchet MS", sans-serif', Verdana: "Verdana, sans-serif" }[settings.font];
  const style = { "--storefront-accent": accent, "--storefront-hero": hero, "--storefront-action-ink": actionInk,
    "--sf-secondary": settings.secondary || accent, "--sf-bg": settings.background, "--sf-text": text,
    "--sf-button": button, "--sf-font": font, "--sf-logo": settings.logoSize + "px", "--sf-shade": settings.shade + "%",
    "--sf-align": { Left: "start", Center: "center", Right: "end" }[settings.align],
    "--sf-radius": { Square: "2px", Rounded: "18px", Pill: "30px" }[settings.corners],
    "--sf-logo-radius": { Square: "0", Rounded: "20%", Circle: "50%" }[settings.logoShape],
  } as CSSProperties;
  const focus = settings.coverPosition === "center" ? `${settings.focusX}% ${settings.focusY}%` : settings.coverPosition;
  const Heading = preview || embedded ? "h2" : "h1";
  const SectionHeading = preview || embedded ? "h3" : "h2";
  const hasRates = shop.rates.length > 0;
  const accepting = hasRates && shop.availability.open;
  const status = !hasRates ? "Printing prices coming soon" : accepting ? "Accepting print orders" : nextOpeningMessage(shop.availability.opensAt);
  const orderLabel = accepting ? "Start a print order" : "Prepare a print order";
  const about = settings.hideAbout ? "" : settings.about.trim();
  const number = shop.contactNumber?.trim().replace(/[^+\d]/g, "");

  const findShops = <><ArrowLeft size={16} aria-hidden="true" /> Find shops</>;

  const external = (href: string, label: string) => preview ? <span className="sf-link">{label}</span>
    : <a href={href} target="_blank" rel="noopener noreferrer" className="sf-link">{label}</a>;
  const features = [
    ...shop.rates.filter(rate => settings.featured.includes(rate.mode)).map(({ mode }) => printColorLabels[mode] + " printing"),
    ...(hasRates && shop.priorityFeeCents !== null && settings.featured.includes("priority") ? ["Priority printing"] : []),
  ];
  const panel = (title: string, body: ReactNode) => <><SectionHeading>{title}</SectionHeading>{body}</>;
  const blocks: Record<Section, ReactNode> = {
    notice: settings.announcement.trim() && <p className="storefront-announcement">{settings.announcement.trim()}</p>,
    services: features.length > 0 && panel("Featured services", <ul className="sf-features">{features.map(feature =>
      <li key={feature}><Printer size={20} />{feature}</li>)}</ul>),
    gallery: photos.length > 0 && panel("Our work", <div className="sf-gallery">{photos.map(({ slot, src }, index) =>
      <div key={slot}><GalleryPhoto src={src} caption={settings.captions[slot] || `${shop.name} photo ${index + 1}`} preview={preview} />
        {settings.captions[slot] && <p>{settings.captions[slot]}</p>}</div>)}</div>),
    prices: panel("Printing prices", <>
      {hasRates ? <dl className="storefront-rates">
        {shop.rates.map(({ mode, price, varies }) => <div key={mode}>
          <dt>{printColorLabels[mode]}</dt><dd>{varies && <span>From </span>}<strong>{peso.format(price)}</strong><span> / page</span></dd>
        </div>)}
      </dl> : <p>This shop hasn’t listed its printing prices yet.</p>}
      {hasRates && shop.priorityFeeCents !== null && <p className="storefront-priority"><Zap size={18} />
        Priority printing · {shop.priorityFeeCents ? `+${peso.format(shop.priorityFeeCents / 100)} per order` : "No extra fee"}
      </p>}
    </>),
    about: about && panel(settings.aboutTitle.trim() || "About this shop", <p>{about}</p>),
    benefits: settings.benefits.some(item => item.trim()) && panel("Why choose us", <ul className="sf-features">
      {settings.benefits.map((item, i) => item.trim() && <li key={i}><Check size={18} />{item}</li>)}</ul>),
    faq: settings.faq.some(item => item.question.trim()) && panel("Frequently asked questions", settings.faq.map(({question, answer}, i) =>
      question.trim() && <details key={i}><summary>{question}</summary><p>{answer}</p></details>)),
    location: panel("Visit the shop", <>
      <p className="sf-info"><MapPin size={18} />{shop.address}</p>
      {settings.directions && <p>{settings.directions}</p>}
      {external("https://www.google.com/maps/search/?api=1&query=" + encodeURIComponent(shop.address), "View map")}
      {external("https://www.google.com/maps/dir/?api=1&destination=" + encodeURIComponent(shop.address), "Get directions")}
    </>),
    contact: (shop.contactNumber || settings.facebook || settings.instagram) && panel("Contact", <>
      {shop.contactNumber && <div className="sf-info"><Phone size={17} />
        {!preview && number && /^\+?\d+$/.test(number) ? <a href={`tel:${number}`}>{shop.contactNumber}</a> : shop.contactNumber}</div>}
      {settings.facebook && external("https://www.facebook.com/" + settings.facebook, "Facebook")}
      {settings.instagram && external("https://www.instagram.com/" + settings.instagram, "Instagram")}
    </>),
    hours: shop.hours && panel("Business hours", <div className="storefront-hours">
      <p className="sf-info"><Clock3 size={17} /> Philippine time</p>
      <dl>{week.map(day => {
        const hours = shop.hours?.[day];
        return <div key={day}><dt>{day}</dt><dd>{hours ? `${timeLabel(hours.opens)} – ${timeLabel(hours.closes)}` : "Closed"}</dd></div>;
      })}</dl>
    </div>),
  };

  return <div className="storefront" style={style} data-template={settings.template} data-button={settings.button}
    data-corners={settings.corners} data-bg={settings.backdrop} data-preview={preview || undefined}>
    {!embedded && <header className="qp-topbar storefront-topbar">
      <QPrintBrand preview={preview} />
      {preview ? <span className="qp-nav-action">{findShops}</span> : <Link className="qp-nav-action" href="/#find-a-shop">{findShops}</Link>}
    </header>}
    <div className="storefront-content">
      <section data-section="hero" className="storefront-hero" data-layout={settings.layout}>
        <div className="storefront-hero-copy">
          <div className="storefront-logo" aria-hidden="true">
            {logo ? <Image src={logo} alt="" fill unoptimized loading="eager" /> : [...shop.name.trim()][0]?.toLocaleUpperCase("en-PH")}
          </div>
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
          {cover ? <Image src={cover} alt="" fill unoptimized loading="eager" style={{ objectPosition: focus, transformOrigin: focus, transform: `scale(${settings.zoom / 100})` }} />
            : <div className="storefront-paper-stack"><span /><span /><span><Printer size={38} strokeWidth={1.5} /></span></div>}
        </div>
      </section>
      <div className="storefront-details">
        {settings.sections.map(key => !settings.hidden.includes(key) && Boolean(blocks[key]) &&
          <section key={key} data-section={key} className={key === "notice" ? "sf-notice" : "storefront-panel"}>{blocks[key]}</section>)}
      </div>
    </div>
  </div>;
}
