"use client";

import { ArrowDown, ArrowLeft, ArrowUp, ChevronRight, GripVertical, LockKeyhole, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { printColorLabels } from "@/lib/print-colors";
import { photoSlots, sectionLabels, type Section, type StorefrontShop } from "@/lib/shop-storefront";
import { HeaderPanel, ImagePicker } from "./design-panel";
import type { Studio } from "./use-studio";

export type Block = Section | "hero";
const names = { ...sectionLabels, hero: "Shop header" };

function Toggle({ name, checked, change }: { name: string; checked: boolean; change: (value: boolean) => void }) {
  return <button className="sf-toggle" role="switch" aria-label={name} aria-checked={checked} onClick={() => change(!checked)}><span /></button>;
}

export function SectionsPanel({ studio, shop, selected, select }: {
  studio: Studio; shop: StorefrontShop; selected: Block | null; select: (section: Block | null) => void;
}) {
  const { settings: s, update } = studio;
  const [drag, setDrag] = useState<Section | null>(null);
  const [target, setTarget] = useState<Section | null>(null);
  const [adding, setAdding] = useState(false);
  const visible = (key: Section) => !s.hidden.includes(key) && (key !== "about" || !s.hideAbout);
  function toggle(key: Section, show: boolean) {
    update({ hidden: show ? s.hidden.filter(item => item !== key) : [...new Set([...s.hidden, key])],
      ...(key === "about" && { hideAbout: !show }) });
  }
  function move(key: Section, index: number) {
    const sections = s.sections.filter(item => item !== key);
    sections.splice(index, 0, key);
    update({ sections });
  }
  const empty: Record<Section, boolean> = {
    prices: false, contact: !shop.contactNumber && !s.facebook && !s.instagram, hours: !shop.hours, location: false,
    services: !s.featured.length || !shop.rates.length, gallery: !photoSlots.some(studio.imageUrl),
    benefits: !s.benefits.some(Boolean), notice: !s.announcement, about: !s.about, faq: !s.faq.some(item => item.question),
  };
  const available = s.sections.filter(key => !visible(key) || empty[key]);
  if (!selected) return <>
    <h3>Page sections</h3>
    <p>Drag to reorder or use the arrows. Empty sections stay hidden from customers.</p>
    <button className="sf-header-edit" onClick={() => select("hero")}>Shop header & images <ChevronRight size={16} /></button>
    <div className="sf-list">
      {s.sections.map((key, i) => <div key={key} className="sf-row" data-target={key === target}
        onDragOver={event => { if (drag) { event.preventDefault(); setTarget(key); } }}
        onDrop={event => { event.preventDefault(); if (drag) move(drag, i); setTarget(null); setDrag(null); }}>
        <span draggable onDragStart={event => { event.dataTransfer.setData("text/plain", key); setDrag(key); }}
          onDragEnd={() => { setDrag(null); setTarget(null); }}><GripVertical size={16} /></span>
        <button className="sf-open" onClick={() => select(key)}>{names[key]}{empty[key] && <small>Empty</small>}</button>
        <button aria-label={`Move ${names[key]} up`} disabled={!i} onClick={() => move(key, i - 1)}><ArrowUp size={15} /></button>
        <button aria-label={`Move ${names[key]} down`} disabled={i === s.sections.length - 1} onClick={() => move(key, i + 1)}><ArrowDown size={15} /></button>
        {key === "prices" ? <span title="Prices always visible"><LockKeyhole size={16} /></span>
          : <Toggle name={`Show ${names[key]}`} checked={visible(key)} change={show => toggle(key, show)} />}
      </div>)}
    </div>
    {available.length > 0 && <button onClick={() => setAdding(!adding)} aria-expanded={adding}><Plus size={16} /> Add section</button>}
    {adding && available.map(key => <button key={key} onClick={() => {
      if (!visible(key)) toggle(key, true);
      select(key);
      setAdding(false);
    }}>{names[key]}</button>)}
  </>;

  const emptySlot = photoSlots.find(key => !studio.imageUrl(key));
  return <>
    <button className="sf-back" onClick={() => select(null)}><ArrowLeft size={15} /> All sections</button>
    <div className="sf-section-title"><h3>{names[selected]}</h3>
      {selected !== "hero" && selected !== "prices" && <Toggle name={`Show ${names[selected]}`} checked={visible(selected)} change={show => toggle(selected, show)} />}
    </div>
    {selected !== "hero" && !visible(selected) && <p>This section is switched off. Your content is saved when you publish.</p>}
    {selected === "hero" && <HeaderPanel studio={studio} />}
    {selected === "notice" && <label>Shop notice<input maxLength={140} value={s.announcement} onChange={e => update({ announcement: e.target.value }, "notice")} /></label>}
    {selected === "about" && <>
      <label>About heading<input maxLength={50} placeholder="About this shop" value={s.aboutTitle} onChange={e => update({ aboutTitle: e.target.value }, "aboutTitle")} /></label>
      <label>About your shop<textarea maxLength={600} rows={5} value={s.about} onChange={e => update({ about: e.target.value }, "about")} /></label>
      <p>Leave the description blank to hide this section.</p>
    </>}
    {selected === "location" && <><p>{shop.address}</p><label>Landmark or directions<input value={s.directions} maxLength={200}
      onChange={e => update({ directions: e.target.value }, "directions")} /></label><p>Get directions opens your address in Google Maps.</p></>}
    {selected === "contact" && <>
      {shop.contactNumber && <p>{shop.contactNumber}</p>}
      <p>Enter profile usernames without the @ sign.</p>
      {(["facebook", "instagram"] as const).map(key => <label key={key}>{key === "facebook" ? "Facebook" : "Instagram"}
        <input value={s[key]} maxLength={64} onChange={e => update({ [key]: e.target.value.replace(/^@/, "") }, key)} /></label>)}
    </>}
    {(selected === "prices" || selected === "hours") && <>
      <p>{selected === "prices" ? "Prices stay visible and update automatically with your listed rates."
        : shop.hours ? "Your weekly schedule updates automatically." : "Set regular hours to display your schedule here."}</p>
      <a href="/owner/services" target="_blank" rel="noopener">Open services & pricing</a>
    </>}
    {selected === "services" && <>
      <p>Highlight the services you offer. Only available options appear in your shop.</p>
      {([...shop.rates.map(rate => rate.mode), ...(shop.priorityFeeCents !== null ? ["priority" as const] : [])]).map(key => {
        const label = key === "priority" ? "Priority printing" : printColorLabels[key];
        return <div key={key} className="sf-section-title">{label}<Toggle name={label} checked={s.featured.includes(key)}
          change={show => update({ featured: show ? [...s.featured, key] : s.featured.filter(item => item !== key) })} /></div>;
      })}
    </>}
    {selected === "gallery" && <>
      <p>Show up to six examples of your work. Use PNG, JPG or WebP up to 3 MB each.</p>
      {photoSlots.map((slot, i) => (studio.imageUrl(slot) || slot === emptySlot) && <div className="sf-item" key={slot}>
        <ImagePicker studio={studio} asset={slot} label={`photo ${i + 1}`} />
        {studio.imageUrl(slot) && <label>Caption<input maxLength={100} value={s.captions[slot] || ""}
          onChange={e => update({ captions: { ...s.captions, [slot]: e.target.value } }, slot)} /></label>}
      </div>)}
    </>}
    {selected === "benefits" && <>
      {s.benefits.map((item, i) => <div className="sf-item" key={i}>
        <label>Highlight {i + 1}<input maxLength={100} value={item} onChange={e => update({ benefits: s.benefits.map((v,j) => i === j ? e.target.value : v) }, "benefit" + i)} /></label>
        <button className="sf-remove" onClick={() => update({ benefits: s.benefits.filter((_, j) => i !== j) })}><Trash2 size={15} /> Remove</button>
      </div>)}
      {s.benefits.length < 6 && <button onClick={() => update({ benefits: [...s.benefits, ""] })}><Plus size={16} /> Add highlight</button>}
    </>}
    {selected === "faq" && <>
      {s.faq.map((entry, i) => <div className="sf-item" key={i}>
        {(["question","answer"] as const).map(field => <label key={field}>{field === "question" ? "Question" : "Answer"}
          <input value={entry[field]} maxLength={field === "question" ? 120 : 400}
            onChange={e => update({ faq: s.faq.map((v,j) => i === j ? { ...v, [field]: e.target.value } : v) }, field + i)} /></label>)}
        <button className="sf-remove" onClick={() => update({ faq: s.faq.filter((_, j) => i !== j) })}><Trash2 size={15} /> Remove</button>
      </div>)}
      {s.faq.length < 8 && <button onClick={() => update({ faq: [...s.faq, { question: "", answer: "" }] })}><Plus size={16} /> Add question</button>}
    </>}
  </>;
}
