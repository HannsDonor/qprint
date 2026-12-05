import assert from "node:assert/strict";
import { test } from "node:test";
import { paymentDeadline, paidFilesDeadline } from "../lib/order-retention.ts";
import { planPrintBatch } from "../lib/print-batch.ts";

test("new order QR codes are valid for one hour and paid files still last seven days", () => {
  const submitted = new Date("2026-12-04T00:00:00Z");
  assert.equal(paymentDeadline(submitted).toISOString(), "2026-12-04T01:00:00.000Z");
  assert.equal(paidFilesDeadline(submitted).toISOString(), "2026-12-11T00:00:00.000Z");
});

test("paid priority jobs pass the remaining reserved standard jobs", () => {
  const priority = { id: 3, paper: "A4", priority: true };
  const standard = { id: 2, paper: "A4", priority: false };
  assert.deepEqual(planPrintBatch([priority, standard], [2]), [priority]);
  assert.deepEqual(planPrintBatch([standard], [2]), [standard]);
});

test("a same-paper batch finishes waiting priority jobs before including standard jobs", () => {
  const first = { id: 2, paper: "A4", priority: true };
  const differentPaper = { id: 3, paper: "Long", priority: true };
  const standard = { id: 1, paper: "A4" };
  assert.deepEqual(planPrintBatch([first, differentPaper, standard], []), [first]);
  assert.deepEqual(planPrintBatch([differentPaper, standard], []), [differentPaper]);
});
