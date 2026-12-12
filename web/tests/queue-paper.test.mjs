import assert from "node:assert/strict";
import { test } from "node:test";
import * as batch from "../lib/print-batch.ts";

const idle = { name: "Front", status: "No issue reported", jobs: [], canPrint: true };

test("the first paid order waits for staff to confirm the tray", () => {
  for (const unknown of [null, undefined, ""]) {
    assert.equal(batch.paperChangeNeeded(unknown, "Short"), "Short");
  }
  assert.equal(batch.paperChangeNeeded(null, undefined), null);
});

test("Short and Letter share a tray size but Long, Legal and A4 are distinct", () => {
  for (const loaded of ["Short", "Letter"]) {
    assert.equal(batch.paperChangeNeeded(loaded, "Short"), null);
    assert.equal(batch.paperChangeNeeded(loaded, "Letter"), null);
    assert.equal(batch.paperChangeNeeded(loaded, "Long"), "Long");
  }
  assert.equal(batch.paperChangeNeeded("Long", "Legal"), "Legal");
  assert.equal(batch.paperChangeNeeded("A4", "Letter"), "Letter");
});

test("the selected printer must be ready and support the requested size", () => {
  assert.equal(batch.printerCanAccept(null), false);
  assert.equal(batch.printerCanAccept(idle), true);
  for (const status of ["Busy", "Offline", "Printing", "Paused", "Paper jam", "Out of paper", "Status unavailable"]) {
    assert.equal(batch.printerCanAccept({ ...idle, status }), false);
  }
  for (const change of [{ canPrint: false }, { switchingTo: "Back" }, { jobs: [{ status: "Spooling" }] }]) {
    assert.equal(batch.printerCanAccept({ ...idle, ...change }), false);
  }
  const printer = { ...idle, capabilities: { paperSizes: ["Letter"], color: true } };
  assert.equal(batch.supportsPaper(printer, "Short"), true);
  assert.equal(batch.supportsPaper(printer, "Long"), false);
});

test("keep the tray during normal printing, forget it on a new printer, new reader or paper problem", () => {
  assert.equal(batch.forgetPaper(null, idle), true);
  for (const change of [{ name: "Back" }, { readerRunId: "new" }, { status: "Out of paper" },
    { status: "Paper jam" }, { status: "Offline" }, { jobs: [{ status: "Out of paper" }] }]) {
    assert.equal(batch.forgetPaper(idle, { ...idle, ...change }), true);
  }
  for (const status of ["No issue reported", "Busy", "Printing", "Paused"]) {
    assert.equal(batch.forgetPaper(idle, { ...idle, status }), false);
  }
});

test("a priority order still stops for a different size even with matching standard jobs waiting", () => {
  const next = batch.planPrintBatch([{ id: 3, priority: true, paper: "Long" }, { id: 2, paper: "Short" }], [2])[0];
  assert.equal(next.id, 3);
  assert.equal(batch.paperChangeNeeded("Short", next.paper), "Long");
});
