"use client";

import Image from "next/image";
import { useRef } from "react";
import { Check, ImagePlus, Move, RotateCcw, Trash2 } from "lucide-react";
import { applyTemplate, defaultStorefront, designOptions, normalizeStorefrontAccent, storefrontAccent, storefrontColors, storefrontLayouts,
  storefrontPalettes, type StorefrontAsset } from "@/lib/shop-storefront";
import type { Studio } from "./use-studio";

export function ImagePicker({ studio, asset, label }: { studio: Studio; asset: StorefrontAsset; label: string }) {
  const input = useRef<HTMLInputElement>(null);
  const picker = useRef<HTMLButtonElement>(null);
  const src = studio.imageUrl(asset);
  return <div className="sf-picker" data-asset={asset}>
    <span>{src ? <Image src={src} fill unoptimized alt={label} /> : <ImagePlus size={22} />}</span>
    <input type="file" hidden ref={input} accept="image/png,image/jpeg,image/webp" onChange={event => {
      const file = event.target.files?.[0];
      event.target.value = "";
      if (file) void studio.changeImage(asset, file);
    }} />
    <button ref={picker} onClick={() => input.current?.click()}><ImagePlus size={16} />{src ? "Replace" : "Upload"} {label}</button>
    {src && <button className="sf-remove" aria-label={`Remove ${label}`} title="Remove" onClick={() => {
      void studio.changeImage(asset, null); picker.current?.focus();
    }}><Trash2 size={16} /></button>}
  </div>;
}

const labels = { font: "Typeface", corners: "Corners", button: "Button style", backdrop: "Background",
  logoShape: "Logo shape", align: "Header alignment" };
function Choice({ studio, field }: { studio: Studio; field: keyof typeof labels }) {
  return <label>{labels[field]}<select value={studio.settings[field]} onChange={e => studio.update({ [field]: e.target.value })}>
    {designOptions[field].map(option => <option key={option}>{option}</option>)}
  </select></label>;
}

function Slider({ studio, field, label, min, max }: { studio: Studio; field: "zoom" | "shade" | "logoSize" | "focusX" | "focusY"; label: string; min: number; max: number }) {
  return <label><span>{label} <small>{studio.settings[field]}{field === "logoSize" ? " px" : "%"}</small></span>
    <input type="range" min={min} max={max} value={studio.settings[field]} onChange={event =>
      studio.update({ [field]: Number(event.target.value), ...((field === "focusX" || field === "focusY") && { coverPosition: "center" }) }, field)} />
  </label>;
}

export function HeaderPanel({ studio }: { studio: Studio }) {
  const { settings: s, update } = studio;
  const cover = studio.imageUrl("cover");
  const drag = useRef<{ x: number; y: number; left: number; top: number } | null>(null);
  const focus = s.coverPosition === "center" ? `${s.focusX}% ${s.focusY}%` : s.coverPosition;
  return <>
    <label>Tagline<input value={s.tagline} maxLength={90} placeholder="A short line under your shop name" onChange={e => update({ tagline: e.target.value }, "tagline")} /></label>
    <label>Header layout<select value={s.layout} onChange={e => update({ layout: e.target.value as typeof s.layout })}>
      {storefrontLayouts.map(({key, label}) => <option key={key} value={key}>{label}</option>)}</select></label>
    <Choice studio={studio} field="align" />
    <h3>Shop images</h3><p>PNG, JPG or WebP up to 3 MB each.</p>
    <ImagePicker studio={studio} asset="logo" label="logo" />
    <div className="sf-pair"><Choice studio={studio} field="logoShape" /><Slider studio={studio} field="logoSize" label="Logo size" min={40} max={120} /></div>
    <ImagePicker studio={studio} asset="cover" label="cover" />
    {cover && <>
      <div className="sf-crop" onPointerDown={event => {
        event.currentTarget.setPointerCapture(event.pointerId);
        drag.current = { x: event.clientX, y: event.clientY, left: s.focusX, top: s.focusY };
      }} onLostPointerCapture={() => { drag.current = null; }} onPointerMove={event => {
        const start = drag.current;
        if (!start || !event.currentTarget.hasPointerCapture(event.pointerId)) return;
        const clamp = (v: number) => Math.max(0, Math.min(100, Math.round(v)));
        update({ coverPosition: "center", focusX: clamp(start.left - 100 * (event.clientX - start.x) / event.currentTarget.clientWidth),
          focusY: clamp(start.top - 100 * (event.clientY - start.y) / event.currentTarget.clientHeight) }, "drag");
      }}>
        <Image fill unoptimized src={cover} alt="Cover crop" draggable={false}
          style={{ objectFit: "cover", objectPosition: focus, transformOrigin: focus, transform: `scale(${s.zoom / 100})` }} />
        <span><Move size={14} /> Drag to reposition</span>
      </div>
      <Slider studio={studio} field="zoom" label="Zoom" min={100} max={220} />
      <div className="sf-pair"><Slider studio={studio} field="focusX" label="Horizontal" min={0} max={100} />
        <Slider studio={studio} field="focusY" label="Vertical" min={0} max={100} /></div>
      {s.layout === "overlay" && <Slider studio={studio} field="shade" label="Photo darkness" min={55} max={95} />}
      <button onClick={() => update({ focusX: 50, focusY: 50, coverPosition: "center", zoom: 100, shade: 75 })}><RotateCcw size={15} /> Reset crop</button>
    </>}
  </>;
}

const colors = { accent: "Primary", secondary: "Secondary", background: "Page", text: "Text", buttonColor: "Buttons" };
export function DesignPanel({ studio }: { studio: Studio }) {
  const { settings: s, update } = studio;
  const { accent, hero, text } = storefrontColors(s);
  return <>
    <h3>Choose a template</h3>
    <p>Try a new style and section order. Your text and photos stay in place.</p>
    <div className="sf-templates">
      {designOptions.template.map(template => {
        const theme = applyTemplate(s, template);
        const { accent, hero } = storefrontColors(theme);
        return <button key={template} data-template={template} aria-pressed={s.template === template}
          onClick={() => update(applyTemplate(s, template))}>
          <span className="sf-sample" style={{ color: hero, backgroundColor: accent + "16" }}>
            <i style={{ background: hero }}><b style={{ background: accent }} /></i><i /><i />
          </span>
          <span>{template}{s.template === template && <Check size={15} />}</span>
        </button>;
      })}
    </div>
    <h3>Colors</h3>
    <div className="sf-swatches">
      {storefrontPalettes.map(({ key, color, label }) => <button key={key} aria-label={label} title={label}
        style={{ backgroundColor: color }} aria-pressed={s.palette === key} onClick={() => update({ palette: key, accent: color })}>
        {s.palette === key && <Check size={17} />}</button>)}
    </div>
    {(Object.keys(colors) as (keyof typeof colors)[]).map(key => {
      const color = key === "accent" ? storefrontAccent(s) : s[key] || (key === "text" ? hero : accent);
      return <div className="sf-color" key={key}>
        <label><input type="color" value={color} onChange={event => update({ [key]: event.target.value, ...(key === "accent" && { palette: "custom" }) }, key)} />
          {colors[key]}</label>
        <input key={color} className="sf-hex" aria-label={`${colors[key]} hex color`} defaultValue={color.toUpperCase()}
          maxLength={7} spellCheck={false} onFocus={e => e.target.select()} onKeyDown={e => {
            if (e.key === "Enter") e.currentTarget.blur();
          }} onBlur={e => {
            const next = normalizeStorefrontAccent(e.target.value);
            if (next && next !== color) update({ [key]: next, ...(key === "accent" && { palette: "custom" }) });
            else e.target.value = color.toUpperCase();
          }} />
        <button aria-label={`Reset ${colors[key]} color`} title="Reset color" onClick={() => update({ [key]: defaultStorefront[key],
          ...(key === "accent" && { palette: defaultStorefront.palette }) })}><RotateCcw size={14} /></button>
      </div>;
    })}
    {text !== (s.text || hero) && <p role="status">Text adjusted for contrast on this background.</p>}
    <h3>Typography & shape</h3>
    <div className="sf-pair">{(["font", "corners", "backdrop", "button"] as const).map(field => <Choice field={field} key={field} studio={studio} />)}</div>
    <button onClick={() => update(applyTemplate(s, s.template))}><RotateCcw size={15} /> Reset template styles</button>
  </>;
}
