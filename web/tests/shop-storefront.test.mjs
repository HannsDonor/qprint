import assert from "node:assert/strict";
import { test } from "node:test";
import { applyTemplate, designOptions, sections, storefrontPath, validSlug, defaultStorefront, normalizeStorefrontAccent, parseStorefrontSettings, storefrontAccent, storefrontColors, storefrontPalettes } from "../lib/shop-storefront.ts";

test("existing shops can use the default QPrint storefront", () => {
  assert.deepEqual(parseStorefrontSettings(defaultStorefront), defaultStorefront);
  assert.equal(storefrontAccent(defaultStorefront), "#19623f");
  assert.deepEqual(parseStorefrontSettings({ palette: "ocean", accent: "#176188", layout: "banner", tagline: "Campus printing", about: "Ask us about binding." }),
    { ...defaultStorefront, palette: "ocean", accent: "#176188", layout: "banner", tagline: "Campus printing", about: "Ask us about binding." });
});

test("custom colors and shop copy are normalized before publishing", () => {
  const result = parseStorefrontSettings({ ...defaultStorefront, palette: "custom", accent: "  D0427C ", layout: "banner", tagline: "  Made for finals week  ", about: " Print early.\nPick up after class. " });
  assert.deepEqual(result, { ...defaultStorefront, palette: "custom", accent: "#d0427c", layout: "banner", tagline: "Made for finals week", about: "Print early.\nPick up after class." });
});

test("photo layout, cover focus, and custom shop details can be published together", () => {
  assert.deepEqual(
    parseStorefrontSettings({ ...defaultStorefront, layout: "overlay", coverPosition: "top", announcement: " Binding available this week. ", aboutTitle: " Our print shop " }),
    { ...defaultStorefront, layout: "overlay", coverPosition: "top", announcement: "Binding available this week.", aboutTitle: "Our print shop" },
  );
});

test("unsupported options, CSS injection, and oversized copy cannot be published", () => {
  for (const edit of [{ palette: "extra" }, { layout: "extra" }, { palette: "custom", accent: "#fff;background:url(https://example.com)" },
    { coverPosition: "initial" }, { announcement: "x".repeat(141) }, { aboutTitle: "x".repeat(51) },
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

test("each template is publishable and preserves the shop's details and custom address", () => {
  const edited = { ...defaultStorefront, tagline: "Print here", slug: "north-shop", captions: { photo1: "Shop entrance" },
    benefits: ["On campus"], faq: [{ question: "Where?", answer: "Next to the library" }] };
  for (const template of designOptions.template) {
    const next = applyTemplate(edited, template);
    assert.deepEqual(parseStorefrontSettings(next), next);
    assert.equal(next.tagline, edited.tagline);
    assert.deepEqual(next.captions, edited.captions);
    assert.deepEqual(next.faq, edited.faq);
    assert.equal(next.slug, edited.slug);
    assert.deepEqual([...next.sections].sort(), [...sections].sort());
  }
});

test("non-numeric shop links coexist with numeric addresses", () => {
  for (const slug of ["shop", "3d-studio", "a4-fast-print"]) assert.ok(validSlug(slug));
  for (const slug of ["123", "A", "abc--abc", "-test", "test-", "hi/there", "a".repeat(49)]) assert.ok(!validSlug(slug));
  assert.equal(storefrontPath(9), "/shop/9");
  assert.equal(storefrontPath(9, "north-shop"), "/shop/north-shop");
});

test("section ordering, crop bounds and social usernames are validated", () => {
  for (const patch of [{ sections: sections.slice(1) }, { sections: [...sections.slice(1), "about"] },
    { hidden: ["prices"] }, { hidden: ["unknown"] }, { font: "url(bad)" }, { logoSize: 0 }, { zoom: 600 }, { shade: 1 },
    { focusX: -1 }, { text: "red" }, { buttonColor: null }, { facebook: "https://example.org" },
    { instagram: ".." }, { captions: { photo2: "a".repeat(101) } }, { faq: [{ question: "When?", answer: "" }] },
    { featured: ["unknown"] }, { benefits: ["\u0000"] }]) {
    assert.equal(parseStorefrontSettings({ ...defaultStorefront, ...patch }), null);
  }
  const input = { ...defaultStorefront, sections: [...sections].reverse(), hidden: ["contact", "hours"], focusX: 14, zoom: 185 };
  assert.deepEqual(parseStorefrontSettings(input), input);
});

test("unreadable text and button colors receive a contrast-safe fallback", () => {
  const dark = storefrontColors({ ...defaultStorefront, background: "#141414", text: "#202020", buttonColor: "#ffffff" });
  assert.equal(dark.text, "#ffffff");
  assert.equal(dark.actionInk, "#000000");
  assert.equal(storefrontColors({ ...defaultStorefront, text: "#dddddd" }).text, "#000000");
});
