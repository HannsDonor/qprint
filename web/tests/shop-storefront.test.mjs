import assert from "node:assert/strict";
import { test } from "node:test";
import { defaultStorefront, normalizeStorefrontAccent, parseStorefrontSettings, storefrontAccent, storefrontColors, storefrontPalettes } from "../lib/shop-storefront.ts";

test("existing shops can use the default QPrint storefront", () => {
  assert.deepEqual(parseStorefrontSettings(defaultStorefront), defaultStorefront);
  assert.equal(storefrontAccent(defaultStorefront), "#19623f");
});

test("custom colors and shop copy are normalized before publishing", () => {
  const result = parseStorefrontSettings({ ...defaultStorefront, palette: "custom", accent: "  D0427C ", layout: "banner", tagline: "  Made for finals week  ", about: " Print early.\nPick up after class. " });
  assert.deepEqual(result, { palette: "custom", accent: "#d0427c", layout: "banner", tagline: "Made for finals week", about: "Print early.\nPick up after class.", hideAbout: false });
});

test("unsupported options, CSS injection, and oversized copy cannot be published", () => {
  for (const edit of [{ palette: "extra" }, { layout: "extra" }, { palette: "custom", accent: "#fff;background:url(https://example.com)" },
    { tagline: "x".repeat(91) }, { about: "x".repeat(601) }, { tagline: "shop\u0000name" }, { hideAbout: "yes" }]) {
    assert.equal(parseStorefrontSettings({ ...defaultStorefront, ...edit }), null);
  }
  assert.equal(normalizeStorefrontAccent("#bad"), null);
});

test("the optional About section can be hidden without deleting its text", () => {
  assert.deepEqual(parseStorefrontSettings({ ...defaultStorefront, about: "Details for customers", hideAbout: true }),
    { ...defaultStorefront, about: "Details for customers", hideAbout: true });
});

test("preset and custom colors always have readable button and hero text", () => {
  function luminance(hex) {
    const channels = hex.slice(1).match(/../g).map((part) => parseInt(part, 16) / 255);
    return channels.map((v) => v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)
      .reduce((sum, v, index) => sum + [0.2126, 0.7152, 0.0722][index] * v, 0);
  }
  function contrast(first, second) {
    const values = [luminance(first), luminance(second)].sort((a, b) => b - a);
    return (values[0] + 0.05) / (values[1] + 0.05);
  }
  for (const accent of [...storefrontPalettes.map(({ color }) => color), "#000000", "#ffffff", "#777777", "#ff0099", "#ffff00"]) {
    const colors = storefrontColors({ ...defaultStorefront, palette: "custom", accent });
    assert.ok(contrast(accent, colors.actionInk) >= 4.5, accent);
    assert.ok(contrast(colors.hero, "#ffffff") >= 4.5, accent);
  }
});
