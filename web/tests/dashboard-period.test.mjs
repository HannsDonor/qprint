import assert from "node:assert/strict";
import { test } from "node:test";
import { getDashboardPeriod } from "../lib/dashboard-period.ts";

test("the default day starts at Manila midnight and includes all 24 hours", () => {
  const report = getDashboardPeriod(undefined, undefined, new Date("2026-12-11T16:00:00Z"));
  assert.equal(report.date, "2026-12-12");
  assert.equal(report.start.toISOString(), "2026-12-11T16:00:00.000Z");
  assert.equal(report.end.toISOString(), "2026-12-12T16:00:00.000Z");
  assert.equal(report.buckets.length, 24);
  assert.equal(report.buckets[0].key, "2026-12-12 00");
  assert.equal(report.buckets.at(-1).key, "2026-12-12 23");
  assert.equal(report.nextDate, null);
});

test("a historical week spans Monday through Sunday across a month boundary", () => {
  const report = getDashboardPeriod("week", "2026-12-02", new Date("2026-12-12T00:00:00Z"));
  assert.equal(report.buckets.length, 7);
  assert.equal(report.buckets[0].key, "2026-11-30");
  assert.equal(report.buckets.at(-1).key, "2026-12-06");
  assert.equal(report.previousDate, "2026-11-23");
  assert.equal(report.nextDate, "2026-12-12");
});

test("monthly reports include leap day and move between calendar months", () => {
  const report = getDashboardPeriod("month", "2024-02-29", new Date("2026-12-12T00:00:00Z"));
  assert.equal(report.buckets.length, 29);
  assert.equal(report.buckets.at(-1).key, "2024-02-29");
  assert.equal(report.previousDate, "2024-01-01");
  assert.equal(report.nextDate, "2024-03-01");
});

test("invalid and future report dates fall back to the current Manila date", () => {
  const now = new Date("2026-12-12T00:00:00Z");
  assert.equal(getDashboardPeriod("month", "2026-02-29", now).date, "2026-12-12");
  assert.equal(getDashboardPeriod("week", "2026-12-30", now).date, "2026-12-12");
  assert.equal(getDashboardPeriod(["week", "month"], ["2026-12-01"], now).period, "day");
});
