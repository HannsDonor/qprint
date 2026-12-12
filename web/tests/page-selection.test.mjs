import assert from "node:assert/strict";
import { test } from "node:test";
import * as pages from "../lib/print-colors.ts";

test("page selection accepts individual pages and ranges in the same input", () => {
  assert.equal(typeof pages.parsePageSelection, "function", "A document page selection parser is available");
  assert.deepEqual(pages.parsePageSelection("34, 1, 26 – 28, 5, 16-17", 40), [
    { start: 1, end: 1 }, { start: 5, end: 5 }, { start: 16, end: 17 },
    { start: 26, end: 28 }, { start: 34, end: 34 },
  ]);
});

test("repeated and overlapping pages are printed once", () => {
  assert.deepEqual(pages.parsePageSelection("4-8, 1-5, 8, 9, 12", 12), [
    { start: 1, end: 9 }, { start: 12, end: 12 },
  ]);
});

test("a mistyped or unavailable page cannot be applied", () => {
  for (const text of ["1,", "3.5", "1; 5", "2--5"]) {
    assert.throws(() => pages.parsePageSelection(text, 40), /page numbers or ranges/i);
  }
  for (const text of ["0", "12-3", "2, 41", "1-99999999999999999999"]) {
    assert.throws(() => pages.parsePageSelection(text, 40), /1 to 40/);
  }
});

test("an empty custom selection never falls back to all pages", () => {
  assert.deepEqual(pages.parsePageSelection("   ", 40), []);
});
