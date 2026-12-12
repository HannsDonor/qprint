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

const paid = { id: 1, status: "queued", print: null, settings: { paper: "A4" }, files: [{ id: 42 }] };

test("a confirmed cancellation leaves the queue but the paid order remains available for retry", () => {
  for (const state of ["failed", "review"]) {
    const stopped = { ...paid, dispatch: { state, attemptId, cancellation: "canceled" } };
    assert.deepEqual(printQueue.visibleQueueJobs([stopped]), []);
    assert.deepEqual(printQueue.canceledPrints([stopped]), [stopped]);
    assert.deepEqual(printQueue.canceledPrints([{ ...stopped, filesUnavailable: true }]), []);
    const retry = { ...paid, dispatch: { state: "requested", attemptId: "b".repeat(32), cancellation: null } };
    assert.deepEqual(printQueue.visibleQueueJobs([retry]), [retry]);
    assert.deepEqual(printQueue.canceledPrints([retry]), []);
  }
});

test("a stale Windows report or a paper run check cannot restore a canceled print", () => {
  const canceled = { ...paid, status: "printing", print: activeJob, outputCheck: true, paperRun: { index: 0, total: 2 },
    dispatch: { state: "review", attemptId, cancellation: "canceled" } };
  const waiting = { ...paid, id: 2 };
  assert.equal(printQueue.isActivePrintJob(canceled), false);
  assert.deepEqual(printQueue.visibleQueueJobs([canceled, waiting]), [waiting]);
  assert.deepEqual(printQueue.canceledPrints([canceled, waiting]), [canceled]);
});

test("pending, unconfirmed and unrelated failed attempts still need staff attention", () => {
  const jobs = [
    { ...paid, dispatch: { state: "sending", cancellation: "requested" } },
    { ...paid, dispatch: { state: "review", cancellation: "unconfirmed" } },
    { ...paid, dispatch: { state: "failed", cancellation: null } },
    { ...paid, dispatch: { state: "review", held: true } },
  ];
  assert.deepEqual(printQueue.visibleQueueJobs(jobs), jobs);
  assert.deepEqual(printQueue.canceledPrints(jobs), []);
});
