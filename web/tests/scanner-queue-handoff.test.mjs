import assert from "node:assert/strict";
import { test } from "node:test";
import { rememberCameraAutoStart, shouldAutoStartCamera } from "../app/owner/scanner/camera-preference.ts";
import * as printQueue from "../lib/print-queue.ts";

const jobCode = "QP-0000000001";
const pending = { jobCode, total: "3.00" };
const paid = [{ job_code: jobCode }];

test("the camera stays off on return after Stop until Start is chosen", () => {
  const values = new Map();
  const storage = { getItem: (key) => values.get(key) ?? null, setItem: (key, value) => values.set(key, value) };
  assert.equal(shouldAutoStartCamera(storage), true);
  rememberCameraAutoStart(false, storage);
  assert.equal(shouldAutoStartCamera(storage), false);
  rememberCameraAutoStart(true, storage);
  assert.equal(shouldAutoStartCamera(storage), true);
});

test("stopping is remembered during navigation when browser storage is unavailable", () => {
  rememberCameraAutoStart(false);
  assert.equal(shouldAutoStartCamera(), false);
  rememberCameraAutoStart(true);
});

test("a scan appears at the queue while awaiting payment and gives way to the paid row", () => {
  assert.deepEqual(printQueue.counterQueueHandoff([], pending, "", false), { jobCode, total: "3.00", state: "awaiting-payment" });
  assert.equal(printQueue.counterQueueHandoff(paid, pending, "", false), null);
});

test("payment confirmation has a handoff until the live queue row arrives", () => {
  assert.deepEqual(printQueue.counterQueueHandoff([], null, jobCode, true), { jobCode, state: "updating" });
  assert.equal(printQueue.counterQueueHandoff(paid, null, jobCode, false), null);
});

test("a confirmed order missing from a fresh queue snapshot stops showing as updating", () => {
  assert.deepEqual(printQueue.counterQueueHandoff([], null, jobCode, false), { jobCode, state: "left-queue" });
});

test("a new payment opens its queue order without reusing an older manual selection", () => {
  const olderSelection = { orderCode: "QP-0000000002", revision: 1 };
  assert.deepEqual(printQueue.queueOrderSelection(olderSelection, jobCode, 2), { orderCode: jobCode, focus: false });
});

test("manually closing the paid order keeps it closed until a new handoff", () => {
  assert.deepEqual(printQueue.queueOrderSelection({ orderCode: null, revision: 2 }, jobCode, 2), { orderCode: null, focus: false });
  assert.deepEqual(printQueue.queueOrderSelection({ orderCode: jobCode, revision: 2 }, jobCode, 2), { orderCode: jobCode, focus: true });
});
