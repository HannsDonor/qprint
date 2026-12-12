import assert from "node:assert/strict";
import { test } from "node:test";
import { rememberCameraAutoStart, shouldAutoStartCamera } from "../app/owner/scanner/camera-preference.ts";
import * as scanner from "../app/owner/scanner/scanner-mode.ts";
import * as printQueue from "../lib/print-queue.ts";

const jobCode = "QP-0000000001";
const pending = { jobCode, total: "3.00" };
const paid = [{ job_code: jobCode }];

test("only the signed-in shop workspace can run the scanner", () => {
  for (const page of ["/owner", "/owner/services", "/owner/orders", "/owner/queue", "/owner/storefront"]) {
    assert.equal(scanner.scannerMode(page, "shop_owner"), "background");
    assert.equal(scanner.scannerMode(page, "shop_counter"), "off");
  }
  for (const role of ["shop_owner", "shop_counter"]) {
    assert.equal(scanner.scannerMode("/owner/scanner", role), "counter");
    for (const page of ["/owner/queue/display", "/owner/queue/pair", "/order", "/login"]) {
      assert.equal(scanner.scannerMode(page, role), "off");
    }
  }
  assert.equal(scanner.scannerMode("/owner/scanner", undefined), "off");
  assert.equal(scanner.scannerMode("/owner", undefined), "off");
});

test("background scanning only accepts complete QPrint order codes", () => {
  const pickup = { jobCode, qrToken: "a".repeat(43) };
  assert.deepEqual(scanner.readPickupQr(JSON.stringify(pickup), true), pickup);
  for (const value of ["https://example.org", pickup.qrToken, JSON.stringify({ ...pickup, jobCode: "other" }),
    JSON.stringify({ ...pickup, qrToken: "short" })]) {
    assert.equal(scanner.readPickupQr(value, true), null);
  }
  const legacy = { jobCode: "QP-123", qrToken: "older-token" };
  assert.deepEqual(scanner.readPickupQr(JSON.stringify(legacy)), legacy);
});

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

test("orders with unavailable files are not waiting or presumed to be printing", () => {
  const job = { status: "queued", settings: { paper: "A4" }, print: null };
  assert.equal(printQueue.isWaitingPrintJob(job), true);
  assert.equal(printQueue.isWaitingPrintJob({ ...job, filesUnavailable: true }), false);
  assert.equal(printQueue.isActivePrintJob({ ...job, status: "printing", filesUnavailable: true }), false);
  assert.equal(printQueue.isActivePrintJob({ ...job, status: "printing", filesUnavailable: true, print: { status: "Printing" } }), true);
});

test("unavailable orders leave the queue even when a previous print attempt is recorded", () => {
  const expired = { status: "queued", print: null, filesUnavailable: true, files: [] };
  const printable = { ...expired, filesUnavailable: false };
  const retryable = { ...printable, dispatch: { state: "failed" } };
  const jobs = [
    expired, printable, { ...expired, status: "printing" }, { ...expired, dispatch: { state: "requested" } },
    { ...expired, status: "printing", dispatch: { state: "submitted" }, paperRun: { index: 0, total: 2 } },
    { ...expired, status: "printing", dispatch: { state: "review", cancellation: "canceled" } },
    { ...expired, paperRun: { index: 0, total: 2 } },
    { ...expired, dispatch: { state: "failed" } }, { ...expired, dispatch: { state: "review", held: true } },
    { ...expired, print: { status: "Canceled" } }, retryable,
  ];
  assert.deepEqual(printQueue.visibleQueueJobs(jobs), [printable, retryable]);
});

test("an idle printer reconnecting cannot restore an expired print from a saved output check", () => {
  const submitted = {
    status: "printing", filesUnavailable: true, files: [], print: null, outputCheck: true,
    dispatch: { state: "submitted" },
  };
  const printable = { ...submitted, filesUnavailable: false };
  assert.deepEqual(printQueue.visibleQueueJobs([
    submitted, { ...submitted, paperRun: { index: 0, total: 2 } }, printable,
  ]), [printable]);
});

test("expiry keeps live printer controls and blocking output checks accessible", () => {
  const expired = { status: "printing", print: null, filesUnavailable: true, files: [] };
  const blocker = { ...expired, id: 6, dispatch: { state: "review" } };
  const actionable = [
    { ...expired, id: 1, print: { status: "Waiting" } }, { ...expired, id: 2, print: { status: "Printing" } },
    { ...expired, id: 3, dispatch: { state: "sending" } }, { ...expired, id: 4, dispatch: { cancellation: "requested" } },
    { ...expired, id: 5, outputCheck: true, print: { status: "Driver reports printed" } }, blocker,
  ];
  assert.deepEqual(printQueue.visibleQueueJobs([expired, ...actionable], blocker).map((job) => job.id), [1, 2, 3, 4, 5, 6]);
});

test("a print check after expiry exposes no filenames, reader messages or reprint selections", () => {
  const job = {
    status: "printing", print: null, filesUnavailable: true, files: [{ id: 1, name: "private.pdf", ranges: [] }],
    dispatch: { attemptId: "a", state: "review", error: "Check private.pdf", reprintPages: [2, 4] },
  };
  const [check] = printQueue.visibleQueueJobs([job], job);
  assert.deepEqual(check.files, []);
  assert.deepEqual(check.dispatch, { attemptId: "a", state: "review", error: null, reprintPages: null });
});
