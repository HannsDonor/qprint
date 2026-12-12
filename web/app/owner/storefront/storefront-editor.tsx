"use client";

import { useEffect, useRef, useState } from "react";
import { ArrowUpRight, Copy, Download, Laptop, Layers, Maximize2, Minimize2, Palette, QrCode, Redo2, RotateCcw, Smartphone, Tablet, Undo2 } from "lucide-react";
import { QRCodeCanvas } from "qrcode.react";
import ShopStorefront from "@/components/shop-storefront";
import { photoSlots, storefrontColors, storefrontImagePath, storefrontPath, validSlug, type StorefrontAppearance, type StorefrontShop } from "@/lib/shop-storefront";
import { useStudio, type Studio } from "./use-studio";
import { DesignPanel } from "./design-panel";
import { SectionsPanel, type Block } from "./sections-panel";
import "./storefront-editor.css";

const tabs = { Design: Palette, Sections: Layers, Share: QrCode };
const sizes = { Desktop: [Laptop, 1160], Tablet: [Tablet, 768], Phone: [Smartphone, 390] } as const;

function Share({ studio, shop, path }: { studio: Studio; shop: StorefrontShop; path: string }) {
  const { settings: s, published, update } = studio;
  const qr = useRef<HTMLCanvasElement>(null);
  const [feedback, setFeedback] = useState("");
  // This panel opens only on interaction.
  const url = new URL(path, window.location.origin).href;
  const { hero } = storefrontColors(published.settings);

  async function download() {
    if (!qr.current) return;
    const card = document.createElement("canvas");
    card.width = 1000; card.height = 1250;
    const ctx = card.getContext("2d");
    if (!ctx) return;
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, 1000, 1250);
    ctx.fillStyle = hero;
    ctx.fillRect(0, 0, 1000, 16);
    ctx.drawImage(qr.current, 50, 216, 900, 900);
    if (published.hasLogo) {
      const logo = new Image();
      logo.src = storefrontImagePath(shop.id, "logo", published.revision);
      try {
        await logo.decode();
        const k = 100 / Math.max(logo.width, logo.height);
        ctx.drawImage(logo, 500 - logo.width * k / 2, 84 - logo.height * k / 2, logo.width * k, logo.height * k);
      } catch { /* The name and code can still be printed. */ }
    }
    ctx.textAlign = "center";
    ctx.font = "bold 56px Arial";
    ctx.fillText(shop.name, 500, published.hasLogo ? 203 : 150, 910);
    ctx.font = "bold 36px Arial";
    ctx.fillText("Scan to visit our shop on QPrint", 500, 1140);
    ctx.font = "27px Arial";
    ctx.fillText(url, 500, 1195, 900);
    const link = document.createElement("a");
    link.href = card.toDataURL("image/png");
    link.download = `QPrint-${published.settings.slug || shop.id}.png`;
    link.click();
  }

  return <>
    <h3>Shop link</h3>
    <label>Custom address<span className="sf-slug">/shop/<input value={s.slug} maxLength={48} placeholder={String(shop.id)}
      onChange={e => update({ slug: e.target.value.toLowerCase() }, "slug")} /></span></label>
    <p>Use 3–48 letters, numbers or hyphens with at least one letter. Leave blank to use your shop number.</p>
    {s.slug && !validSlug(s.slug) && <p role="alert">Use single hyphens between words only. Try a name like kyah-print.</p>}
    {s.slug !== published.settings.slug && <p>Publish to share the new address. Older links will still work.</p>}
    <h3>Published storefront</h3>
    <input readOnly aria-label="Published link" value={url} onFocus={e => e.target.select()} />
    <button onClick={async () => {
      try { await navigator.clipboard.writeText(url); setFeedback("Link copied"); }
      catch { setFeedback("Select the published link above to copy it."); }
    }}><Copy size={16} /> Copy link</button>
    {feedback && <p role="status">{feedback}</p>}
    <div className="sf-qr">
      <strong>{shop.name}</strong>
      <QRCodeCanvas ref={qr} value={url} size={900} marginSize={4} level="M" fgColor={hero} title="Storefront QR" />
      <button onClick={() => void download()}><Download size={16} /> Download QR poster</button>
    </div>
    {["localhost", "127.0.0.1", "[::1]"].includes(location.hostname) &&
      <p>Local preview only. Download from your public site before printing for customers.</p>}
  </>;
}

export default function StorefrontEditor({ shop, appearance }: { shop: StorefrontShop; appearance: StorefrontAppearance & { canPublish: boolean } }) {
  const studio = useStudio(shop.id, appearance);
  const { settings, published, dirty, busy, imageUrl } = studio;
  const [tab, setTab] = useState<keyof typeof tabs>("Design");
  const [selected, setSelected] = useState<Block | null>(null);
  const [size, setSize] = useState<keyof typeof sizes>("Desktop");
  const [width, setWidth] = useState(0);
  const [full, setFull] = useState(false);
  const [showPreview, setShowPreview] = useState(false);
  const stage = useRef<HTMLDivElement>(null);
  const controls = useRef<HTMLDivElement>(null);
  const root = useRef<HTMLDivElement>(null);
  const path = storefrontPath(shop.id, published.settings.slug);
  const photos = photoSlots.flatMap(slot => {
    const src = imageUrl(slot);
    return src ? [{ slot, src }] : [];
  });

  useEffect(() => {
    const observer = new ResizeObserver(entries => setWidth(entries[0].contentRect.width));
    observer.observe(stage.current!);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!full) return;
    const original = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const escape = (event: KeyboardEvent) => { if (event.key === "Escape") setFull(false); };
    document.addEventListener("keydown", escape);
    return () => { document.removeEventListener("keydown", escape); document.body.style.overflow = original; };
  }, [full]);

  function chooseTab(next: keyof typeof tabs, block: Block | null = null) {
    setTab(next); setSelected(block); setShowPreview(false); setFull(false);
    requestAnimationFrame(() => {
      controls.current?.scrollTo(0, 0);
      if (root.current && root.current.getBoundingClientRect().top < 0) root.current.scrollIntoView({ block: "start" });
    });
  }
  const scale = width ? Math.min(1, width / sizes[size][1]) : 1;

  return <div className="sf-editor" ref={root}>
    <header className="sf-title" aria-label="Storefront controls">
      <div><h1>Customize storefront</h1><p>{shop.name} <span>·</span> {studio.draftStatus}</p></div>
      <div className="sf-actions">
        <a href={path} target="_blank" rel="noopener">View shop <ArrowUpRight size={16} /></a>
        <button aria-label="Undo" title="Undo" disabled={busy || !studio.canUndo} onClick={() => studio.travel(true)}><Undo2 size={17} /></button>
        <button aria-label="Redo" title="Redo" disabled={busy || !studio.canRedo} onClick={() => studio.travel(false)}><Redo2 size={17} /></button>
        <button className="sf-publish" disabled={busy || !dirty || !appearance.canPublish} onClick={() => void studio.publish()}>Publish changes</button>
      </div>
    </header>
    {!appearance.canPublish && <p role="alert">Apply the QPrint database update to enable publishing.</p>}
    {studio.error && <p role="alert">{studio.error}</p>}
    {studio.notice && <p className="sf-success" role="status">{studio.notice}</p>}
    <div className="sf-mobile">
      <button aria-pressed={!showPreview} onClick={() => setShowPreview(false)}>Edit design</button>
      <button aria-pressed={showPreview} onClick={() => { setShowPreview(true); setSize("Phone"); }}>Preview</button>
    </div>
    <div className="sf-studio" data-preview={showPreview}>
      <aside className="sf-sidebar">
        <div className="sf-tabs">
          {(Object.keys(tabs) as (keyof typeof tabs)[]).map(key => {
            const Icon = tabs[key];
            return <button key={key} aria-pressed={tab === key} onClick={() => chooseTab(key)}><Icon size={16} />{key}</button>;
          })}
        </div>
        <div className="sf-scroll" ref={controls}>
          <fieldset disabled={busy}>
            {tab === "Design" && <>
              <button className="sf-header-edit" onClick={() => chooseTab("Sections", "hero")}>Edit logo, cover & tagline <ArrowUpRight size={16} /></button>
              <DesignPanel studio={studio} />
            </>}
            {tab === "Sections" && <SectionsPanel studio={studio} selected={selected} select={block => chooseTab("Sections", block)} shop={shop} />}
            {tab === "Share" && <Share key={path} studio={studio} shop={shop} path={path} />}
          </fieldset>
          {dirty && <button className="sf-restore" disabled={busy} onClick={studio.restore}><RotateCcw size={15} /> Restore published design</button>}
        </div>
      </aside>
      <section className="sf-preview" data-full={full} aria-label="Storefront preview">
        <header>
          <strong>Live preview</strong>
          <div className="sf-devices">
            {(Object.keys(sizes) as (keyof typeof sizes)[]).map(key => {
              const Icon = sizes[key][0];
              return <button key={key} aria-pressed={size === key} aria-label={key} title={key} onClick={() => setSize(key)}><Icon size={17} /><span>{key}</span></button>;
            })}
          </div>
          <button aria-label={full ? "Exit full screen" : "Full screen"} title={full ? "Exit full screen" : "Full screen"} onClick={() => setFull(!full)}>
            {full ? <Minimize2 size={17} /> : <Maximize2 size={17} />}</button>
        </header>
        <div className="sf-stage" ref={stage}>
          <div className="sf-device" style={{ width: sizes[size][1], zoom: scale }} onClick={event => {
            const key = (event.target as Element).closest<HTMLElement>("[data-section]")?.dataset.section;
            if (key && !full && !(event.target as Element).closest("summary")) chooseTab("Sections", key as Block);
          }}>
            <ShopStorefront shop={shop} settings={settings} logo={imageUrl("logo")} cover={imageUrl("cover")} photos={photos} preview />
          </div>
        </div>
        {!full && <p>Choose a section in the preview to edit it.</p>}
      </section>
    </div>
  </div>;
}
