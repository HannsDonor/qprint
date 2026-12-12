import assert from "node:assert/strict";
import { test } from "node:test";
import { reportedPrintProgress } from "../lib/order-tracking.ts";

const report = { status: "Printing", pagesPrinted: 2, totalPages: 5 };

test("live counts describe the current paper batch", () => {
  assert.deepEqual(reportedPrintProgress({ print: report, paperRun: { index: 1, total: 3 } }), {
    pages: { printed: 2, total: 5 }, batch: { number: 2, total: 3 },
  });
});

test("unreported counts can show a batch without inventing page progress", () => {
  const print = { ...report, pagesPrinted: null };
  assert.equal(reportedPrintProgress({ print }), null);
  assert.deepEqual(reportedPrintProgress({ print, paperRun: { index: 0, total: 2 } }), {
    pages: null, batch: { number: 1, total: 2 },
  });
});

test("queued, stopped, and canceling jobs do not show active printer counts", () => {
  for (const status of ["Spooling", "Paused", "Driver reports printed"]) {
    assert.equal(reportedPrintProgress({ print: { ...report, status } }), null);
  }
  assert.equal(reportedPrintProgress({ print: report, dispatch: { cancellation: "requested" } }), null);
  assert.equal(reportedPrintProgress({ print: null }), null);
});
