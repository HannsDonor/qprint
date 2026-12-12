import type { PrintColor } from "./print-colors";
import type { ShopHours } from "./shop-hours";

export const storefrontPalettes = [
  { key: "forest", label: "Forest", color: "#19623f" },
  { key: "ocean", label: "Ocean", color: "#176188" },
  { key: "ink", label: "Ink", color: "#3d4b65" },
  { key: "plum", label: "Plum", color: "#76458a" },
  { key: "brick", label: "Terracotta", color: "#a33d2b" },
  { key: "gold", label: "Harvest", color: "#daa841" },
] as const;

export const storefrontLayouts = [
  { key: "split", label: "Split" },
  { key: "banner", label: "Banner" },
  { key: "overlay", label: "Photo overlay" },
] as const;

export const storefrontCoverPositions = [
  { key: "center", label: "Center" },
  { key: "top", label: "Top" },
  { key: "bottom", label: "Bottom" },
  { key: "left", label: "Left" },
  { key: "right", label: "Right" },
] as const;

export const sectionLabels = {
  notice: "Announcement", services: "Featured services", gallery: "Gallery", prices: "Printing prices",
  about: "About", benefits: "Why choose us", faq: "FAQs", location: "Location", contact: "Contact", hours: "Business hours",
};
export type Section = keyof typeof sectionLabels;
export const sections = Object.keys(sectionLabels) as Section[];
export const photoSlots = ["photo1", "photo2", "photo3", "photo4", "photo5", "photo6"] as const;
export type Photo = typeof photoSlots[number];
export const assets = ["logo", "cover", ...photoSlots] as const;
export const designOptions = {
  template: ["Classic", "Minimal", "Professional", "Creative", "Modern", "Compact"],
  font: ["System", "Helvetica", "Georgia", "Verdana", "Trebuchet"],
  corners: ["Square", "Rounded", "Pill"],
  button: ["Solid", "Outline", "Soft"],
  backdrop: ["Solid", "Gradient", "Dots", "Grid"],
  logoShape: ["Square", "Rounded", "Circle"],
  align: ["Left", "Center", "Right"],
} as const;
type Design = { [K in keyof typeof designOptions]: typeof designOptions[K][number] };

export type StorefrontSettings = Design & {
  secondary: string;
  background: string;
  text: string;
  buttonColor: string;
  zoom: number;
  focusX: number;
  focusY: number;
  shade: number;
  logoSize: number;
  sections: Section[];
  hidden: Section[];
  slug: string;
  benefits: string[];
  faq: { question: string; answer: string }[];
  featured: ("black_white" | "colored" | "priority")[];
  directions: string;
  facebook: string;
  instagram: string;
  captions: Partial<Record<Photo, string>>;
  palette: typeof storefrontPalettes[number]["key"] | "custom";
  accent: string;
  layout: typeof storefrontLayouts[number]["key"];
  coverPosition: typeof storefrontCoverPositions[number]["key"];
  tagline: string;
  announcement: string;
  aboutTitle: string;
  about: string;
  hideAbout: boolean;
};

export type StorefrontAsset = typeof assets[number];
export type StorefrontAppearance = {
  settings: StorefrontSettings;
  revision: number;
  hasLogo: boolean;
  hasCover: boolean;
  photos: Photo[];
};

export type ShopPrintRate = { mode: PrintColor; price: number; varies: boolean };
export type StorefrontShop = {
  id: number;
  name: string;
  address: string;
  contactNumber: string | null;
  hours: ShopHours | null;
  availability: { open: boolean; opensAt: string | null };
  rates: ShopPrintRate[];
  priorityFeeCents: number | null;
};

export const storefrontLimits = { tagline: 90, announcement: 140, aboutTitle: 50, about: 600, imageBytes: 3 * 1024 * 1024 };

export const defaultStorefront: StorefrontSettings = {
  template: "Classic", font: "System", corners: "Rounded", button: "Solid", backdrop: "Gradient",
  logoShape: "Rounded", align: "Left", secondary: "", background: "#ffffff", text: "", buttonColor: "",
  zoom: 100, focusX: 50, focusY: 50, shade: 75, logoSize: 72, sections, hidden: ["services"],
  slug: "", benefits: [], faq: [], featured: ["black_white", "colored", "priority"],
  directions: "", facebook: "", instagram: "", captions: {},
  palette: "forest", accent: storefrontPalettes[0].color, layout: "split", coverPosition: "center",
  tagline: "", announcement: "", aboutTitle: "", about: "", hideAbout: false,
};

export const templates: Record<Design["template"], Partial<StorefrontSettings>> = {
  Classic: {},
  Minimal: { layout: "banner", palette: "ink", corners: "Square", font: "Georgia", backdrop: "Solid", button: "Outline", align: "Center" },
  Professional: { layout: "split", palette: "ocean", corners: "Square", font: "Helvetica", backdrop: "Grid", sections: ["prices", "services", "notice", "hours", "location", "contact", "benefits", "about", "gallery", "faq"] },
  Creative: { layout: "overlay", palette: "plum", font: "Trebuchet", corners: "Pill", backdrop: "Dots", logoShape: "Circle", sections: ["gallery", "notice", "benefits", "services", "about", "prices", "location", "hours", "contact", "faq"] },
  Modern: { layout: "split", palette: "forest", button: "Soft", corners: "Pill", logoShape: "Circle", background: "#f2faf6", secondary: "#72d6b0" },
  Compact: { layout: "banner", palette: "brick", font: "Verdana", backdrop: "Solid", logoSize: 48, sections: ["notice", "prices", "hours", "location", "contact", "services", "faq", "about", "gallery", "benefits"] },
};

export function applyTemplate(settings: StorefrontSettings, template: Design["template"]): StorefrontSettings {
  const d = defaultStorefront;
  const design = { ...d, ...templates[template] };
  return { ...settings, template, font: design.font, corners: design.corners, button: design.button,
    backdrop: design.backdrop, layout: design.layout, align: design.align, logoShape: design.logoShape,
    logoSize: design.logoSize, palette: design.palette, accent: storefrontAccent(design), text: "", buttonColor: "",
    secondary: design.secondary, background: design.background, sections: design.sections };
}

export function validSlug(value: string) {
  return /^(?=.{3,48}$)(?=.*[a-z])[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value);
}

export function normalizeStorefrontAccent(value: string) {
  const hex = value.trim().replace(/^#/, "");
  return /^[\da-f]{6}$/i.test(hex) ? `#${hex.toLowerCase()}` : null;
}

function validStorefrontLine(value: unknown, limit: number): value is string {
  return typeof value === "string" && value.length <= limit && !/[\u0000-\u001f\u007f]/u.test(value);
}

export function parseStorefrontSettings(value: unknown): StorefrontSettings | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as Record<string, unknown>;
  const input = { ...defaultStorefront, ...raw };
  const design = { ...defaultStorefront };
  for (const key of Object.keys(designOptions) as (keyof Design)[]) {
    if (!(designOptions[key] as readonly string[]).includes(input[key])) return null;
    Object.assign(design, { [key]: input[key] });
  }
  for (const key of ["background", "secondary", "text", "buttonColor"] as const) {
    const color = input[key];
    if (key !== "background" && color === "") continue;
    if (typeof color !== "string" || !normalizeStorefrontAccent(color)) return null;
    design[key] = normalizeStorefrontAccent(color)!;
  }
  for (const [key, min, max] of [["zoom", 100, 220], ["focusX", 0, 100], ["focusY", 0, 100],
    ["shade", 55, 95], ["logoSize", 40, 120]] as const) {
    if (!Number.isInteger(input[key]) || input[key] < min || input[key] > max) return null;
    design[key] = input[key];
  }
  function subset(items: unknown, allowed: string[]) {
    return Array.isArray(items) && items.length <= allowed.length && new Set(items).size === items.length
      && items.every(item => allowed.includes(item));
  }
  if (!subset(input.sections, sections) || input.sections.length !== sections.length || !subset(input.hidden, sections)
    || input.hidden.includes("prices") || !subset(input.featured, defaultStorefront.featured)
    || typeof input.slug !== "string" || (input.slug && !validSlug(input.slug))
    || !validStorefrontLine(input.directions, 200)
    || ![input.facebook, input.instagram].every(handle => typeof handle === "string" && /^[a-zA-Z0-9._-]{0,64}$/.test(handle) && handle !== "." && handle !== "..")
    || !Array.isArray(input.benefits) || input.benefits.length > 6 || !input.benefits.every(item => validStorefrontLine(item, 100))
    || !Array.isArray(input.faq) || input.faq.length > 8 || !input.faq.every(item => item && validStorefrontLine(item.question, 120)
      && validStorefrontLine(item.answer, 400) && Boolean(item.question.trim()) === Boolean(item.answer.trim()))
    || !input.captions || typeof input.captions !== "object" || Array.isArray(input.captions)) return null;
  design.captions = {};
  for (const slot of photoSlots) {
    const caption = input.captions[slot] ?? "";
    if (!validStorefrontLine(caption, 100)) return null;
    if (caption.trim()) design.captions[slot] = caption.trim();
  }
  const { palette, accent, layout, coverPosition = defaultStorefront.coverPosition, tagline,
    announcement = "", aboutTitle = "", about, hideAbout } = value as Record<string, unknown>;
  const preset = storefrontPalettes.find(({ key }) => key === palette);
  const custom = typeof accent === "string" ? normalizeStorefrontAccent(accent) : null;
  const header = storefrontLayouts.find(({ key }) => key === layout);
  const position = storefrontCoverPositions.find(({ key }) => key === coverPosition);
  if ((!preset && palette !== "custom") || (!preset && !custom) || !header || !position
    || (hideAbout !== undefined && typeof hideAbout !== "boolean")
    || !validStorefrontLine(tagline, storefrontLimits.tagline)
    || !validStorefrontLine(announcement, storefrontLimits.announcement)
    || !validStorefrontLine(aboutTitle, storefrontLimits.aboutTitle)
    || typeof about !== "string" || about.length > storefrontLimits.about || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(about)) return null;
  return {
    ...design, sections: input.sections, hidden: input.hidden, slug: input.slug, directions: input.directions.trim(),
    facebook: input.facebook, instagram: input.instagram, featured: input.featured,
    benefits: input.benefits.map(item => item.trim()).filter(Boolean),
    faq: input.faq.filter(item => item.question.trim()).map(({ question, answer }) => ({ question: question.trim(), answer: answer.trim() })),
    palette: preset?.key ?? "custom", accent: custom ?? preset?.color ?? defaultStorefront.accent,
    layout: header.key, coverPosition: position.key, tagline: tagline.trim(), announcement: announcement.trim(),
    aboutTitle: aboutTitle.trim(), about: about.replace(/\r\n?/g, "\n").trim(), hideAbout: hideAbout === true,
  };
}

export function storefrontAccent(settings: StorefrontSettings) {
  return storefrontPalettes.find(({ key }) => key === settings.palette)?.color
    ?? normalizeStorefrontAccent(settings.accent) ?? defaultStorefront.accent;
}

function colorValues(accent: string) {
  const rgb = [1, 3, 5].map((index) => parseInt(accent.slice(index, index + 2), 16));
  const linear = rgb.map((channel) => {
    const value = channel / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  const luminance = 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2];
  const hero = `#${rgb.map((value, index) => Math.round(value * 0.32 + [11, 23, 24][index] * 0.68).toString(16).padStart(2, "0")).join("")}`;
  return { hero, luminance, ink: luminance >= 0.179 ? "#000000" : "#ffffff" };
}

export function storefrontColors(settings: StorefrontSettings) {
  const accent = storefrontAccent(settings);
  const { hero } = colorValues(accent);
  const button = settings.buttonColor || accent;
  const text = settings.text || hero;
  const contrast = (colorValues(text).luminance + 0.05) / (colorValues(settings.background).luminance + 0.05);
  return { accent, hero, button, actionInk: colorValues(button).ink,
    text: Math.max(contrast, 1 / contrast) >= 4.5 ? text : colorValues(settings.background).ink };
}

export function storefrontShopId(value: string) {
  const id = Number(value);
  return /^[1-9]\d*$/.test(value) && Number.isSafeInteger(id) ? id : null;
}

export function storefrontPath(shopId: number, slug = "") {
  return `/shop/${slug || shopId}`;
}

export function storefrontImagePath(shopId: number, asset: StorefrontAsset, revision: number) {
  return `/api/shop/${shopId}/image/${asset}?v=${revision}`;
}
