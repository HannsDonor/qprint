import assert from "node:assert/strict";
import { test } from "node:test";
import { queuePreviewPages } from "../lib/print-queue.ts";

const job = {
  settings: { color: "mixed" },
  files: [
    { id: 12, name: "first.pdf", ranges: [{ start: 2, end: 3, color: "black_white" }, { start: 7, end: 7, color: "colored" }] },
    { id: 16, name: "second.pdf", ranges: [{ start: 4, end: 5, color: "colored" }] },
  ],
};
const pages = (order) => queuePreviewPages(order).map(({ fileIndex, page, color }) => [fileIndex, page, color]);

test("preview skips unselected pages and follows the file and color order", () => {
  assert.deepEqual(pages(job), [[0, 2, "black_white"], [0, 3, "black_white"], [0, 7, "colored"], [1, 4, "colored"], [1, 5, "colored"]]);
  assert.equal(pages({ ...job, settings: { color: "black_white" } })[2][2], "black_white");
});

test("paper runs and reprints index the combined selected pages, not the original PDFs", () => {
  const run = { ...job, paperRun: { index: 1, total: 2, pages: [2, 4] } };
  assert.deepEqual(pages(run), [[0, 3, "black_white"], [1, 4, "colored"]]);
  assert.deepEqual(pages({ ...run, dispatch: { reprintPages: [3, 5] } }), [[0, 7, "colored"], [1, 5, "colored"]]);
});

test("unavailable documents and invalid selections never fall back to a different page", () => {
  assert.deepEqual(pages({ ...job, filesUnavailable: true }), []);
  assert.deepEqual(pages({ ...job, files: [] }), []);
  assert.deepEqual(pages({ ...job, paperRun: { index: 1, total: 2 } }), []);
  assert.deepEqual(pages({ ...job, dispatch: { reprintPages: [1, 6] } }), []);
  assert.deepEqual(pages({ ...job, files: [{ id: 1, ranges: [] }, job.files[1]] }), []);
});
