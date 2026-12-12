import assert from "node:assert/strict";
import { test } from "node:test";
import { parsePrintRates, supportsPrintColor } from "../lib/print-rates.ts";
import { applyToWeekdays, emptyShopHours } from "../lib/shop-hours.ts";

const prices = { black_white: "2.50", colored: "8.00" };

test("counter settings require an explicit replacement for a disabled mode or mixed pages", () => {
  assert.equal(supportsPrintColor(["colored"], "black_white"), false);
  assert.equal(supportsPrintColor(["colored"], "colored"), true);
  assert.equal(supportsPrintColor(["colored"], "mixed"), false);
  assert.equal(supportsPrintColor(["black_white"], "mixed"), false);
  assert.equal(supportsPrintColor(["black_white", "colored"], "mixed"), true);
  assert.equal(supportsPrintColor([], "black_white"), false);
});

test("disabling either print mode preserves both prices and allows re-enabling", () => {
  for (const mode of Object.keys(prices)) {
    const availability = { black_white: true, colored: true, [mode]: false };
    const parsed = parsePrintRates({ prices, availability });
    assert.deepEqual(parsed, { prices, availability });
    assert.equal(parsePrintRates({ prices: parsed.prices, availability: { ...availability, [mode]: true } }).prices[mode], prices[mode]);
  }
});

test("reject invalid flags, invalid prices and no usable printing options", () => {
  const availability = { black_white: true, colored: false };
  for (const flags of [null, {}, [], { ...availability, colored: 1 }, { ...availability, black_white: false }]) {
    assert.ok(parsePrintRates({ prices, availability: flags }).error);
  }
  for (const black_white of [0, "", null, -1, "1.999", "100000000", "1e2"]) {
    assert.ok(parsePrintRates({ prices: { ...prices, black_white }, availability }).error);
  }
  assert.ok(parsePrintRates(null).error);
  assert.ok(parsePrintRates({ prices: { ...prices, colored: "bad" }, availability }).error);
});

test("legacy requests still accept zero for an unavailable rate", () => {
  assert.deepEqual(parsePrintRates({ prices: { black_white: 0, colored: 8 } }), {
    prices: { black_white: "0.00", colored: "8.00" }, availability: { black_white: false, colored: true },
  });
});

test("weekday shortcut copies Monday including overnight or closed, leaving weekends and original intact", () => {
  for (const Monday of [null, { opens: "19:30", closes: "01:00" }]) {
    const hours = { ...emptyShopHours({ opens: "09:00", closes: "17:00" }), Monday };
    const saved = structuredClone(hours);
    const next = applyToWeekdays(hours);
    assert.deepEqual(hours, saved);
    for (const day of ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday"]) assert.deepEqual(next[day], Monday);
    assert.deepEqual(next.Sunday, saved.Sunday);
    assert.deepEqual(next.Saturday, saved.Saturday);
  }
});
