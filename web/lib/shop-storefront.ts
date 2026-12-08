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

export type StorefrontSettings = {
  palette: typeof storefrontPalettes[number]["key"] | "custom";
  accent: string;
  layout: "split" | "banner";
  tagline: string;
  about: string;
  hideAbout: boolean;
};

export type StorefrontAsset = "logo" | "cover";
export type StorefrontAppearance = {
  settings: StorefrontSettings;
  revision: number;
  hasLogo: boolean;
  hasCover: boolean;
};

export type ShopPrintRate = { mode: PrintColor; price: number; varies: boolean };
export type StorefrontShop = {
  id: number;
  name: string;
  description: string | null;
  address: string;
  contactNumber: string | null;
  hours: ShopHours | null;
  availability: { open: boolean; opensAt: string | null };
  rates: ShopPrintRate[];
  priorityFeeCents: number | null;
};

export const storefrontLimits = { tagline: 90, about: 600, imageBytes: 3 * 1024 * 1024 };

export const defaultStorefront: StorefrontSettings = {
  palette: "forest", accent: storefrontPalettes[0].color, layout: "split", tagline: "", about: "", hideAbout: false,
};

export function normalizeStorefrontAccent(value: string) {
  const hex = value.trim().replace(/^#/, "");
  return /^[\da-f]{6}$/i.test(hex) ? `#${hex.toLowerCase()}` : null;
}

export function parseStorefrontSettings(value: unknown): StorefrontSettings | null {
  if (!value || typeof value !== "object") return null;
  const { palette, accent, layout, tagline, about, hideAbout } = value as Record<string, unknown>;
  const preset = storefrontPalettes.find(({ key }) => key === palette);
  const custom = typeof accent === "string" ? normalizeStorefrontAccent(accent) : null;
  if ((!preset && palette !== "custom") || (!preset && !custom) || (layout !== "split" && layout !== "banner")
    || (hideAbout !== undefined && typeof hideAbout !== "boolean")
    || typeof tagline !== "string" || tagline.length > storefrontLimits.tagline || /[\u0000-\u001f\u007f]/u.test(tagline)
    || typeof about !== "string" || about.length > storefrontLimits.about || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(about)) return null;
  return {
    palette: preset?.key ?? "custom", accent: custom ?? preset?.color ?? defaultStorefront.accent, layout,
    tagline: tagline.trim(), about: about.replace(/\r\n?/g, "\n").trim(), hideAbout: hideAbout === true,
  };
}

export function storefrontAccent(settings: StorefrontSettings) {
  return storefrontPalettes.find(({ key }) => key === settings.palette)?.color
    ?? normalizeStorefrontAccent(settings.accent) ?? defaultStorefront.accent;
}

export function storefrontColors(settings: StorefrontSettings) {
  const accent = storefrontAccent(settings);
  const rgb = [1, 3, 5].map((index) => parseInt(accent.slice(index, index + 2), 16));
  const linear = rgb.map((channel) => {
    const value = channel / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  const luminance = 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2];
  const hero = `#${rgb.map((value, index) => Math.round(value * 0.32 + [11, 23, 24][index] * 0.68).toString(16).padStart(2, "0")).join("")}`;
  return { accent, hero, actionInk: luminance >= 0.179 ? "#000000" : "#ffffff" };
}

export function storefrontShopId(value: string) {
  const id = Number(value);
  return /^[1-9]\d*$/.test(value) && Number.isSafeInteger(id) ? id : null;
}

export function storefrontPath(shopId: number) {
  return `/shop/${shopId}`;
}

export function storefrontImagePath(shopId: number, asset: StorefrontAsset, revision: number) {
  return `/api/shop/${shopId}/image/${asset}?v=${revision}`;
}
