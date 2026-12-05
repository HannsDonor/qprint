import assert from "node:assert/strict";
import { test } from "node:test";
import * as printQueue from "../lib/print-queue.ts";

const attemptId = "a".repeat(32);
const activeJob = { attemptId, status: "Printing" };
const printer = { canCancelPrint: true, jobs: [activeJob] };

test("a request can be canceled before Windows receives it, even with an older reader", () => {
  for (const state of ["requested", "preparing"]) {
    assert.equal(printQueue.canCancelPrint({ attemptId, state }, null), true);
  }
});

test("an updated reader can cancel a send before the spooler reports it", () => {
  assert.equal(printQueue.canCancelPrint({ attemptId, state: "sending", cancellation: null }, { ...printer, jobs: [] }), true);
});

test("a submitted job can be canceled only while Windows shows that exact attempt as active", () => {
  const dispatch = { attemptId, state: "submitted", cancellation: null };
  assert.equal(printQueue.canCancelPrint(dispatch, printer), true);
  assert.equal(printQueue.canCancelPrint(dispatch, { ...printer, jobs: [{ ...activeJob, attemptId: "b".repeat(32) }] }), false);
  assert.equal(printQueue.canCancelPrint(dispatch, { ...printer, jobs: [{ ...activeJob, status: "Driver reports printed" }] }), false);
});

test("an active cancellation requires the schema and reader and cannot be queued twice", () => {
  const dispatch = { attemptId, state: "sending", cancellation: null };
  assert.equal(printQueue.canCancelPrint({ attemptId, state: "sending" }, printer), false);
  assert.equal(printQueue.canCancelPrint(dispatch, { ...printer, canCancelPrint: false }), false);
  assert.equal(printQueue.canCancelPrint(dispatch, { ...printer, switchingTo: "Another printer" }), false);
  assert.equal(printQueue.canCancelPrint({ ...dispatch, cancellation: "requested" }, printer), false);
});
