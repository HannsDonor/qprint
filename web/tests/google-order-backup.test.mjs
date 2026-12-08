import assert from "node:assert/strict";
import { test } from "node:test";
import { backupOrderToDrive, listDriveOrders, readDriveOrder, restoreDriveOrder } from "../lib/google-drive.ts";

const account = { id: "account-1", email: "customer@example.test", token: "test-token" };
const signal = new AbortController().signal;
const documentSettings = { pageCount: 4, pageRanges: [{ start: 2, end: 3 }], choices: { paper: "A4", copies: 2 }, colors: { 2: "colored" } };
const input = {
  jobCode: "QP-123456789A", qrToken: "a".repeat(43), expiresAt: "2026-12-08T12:00:00.000Z",
  settings: { paper: null, orientation: "portrait", copies: 1, mode: "automatic" },
  files: [{ source: new File(["example"], "sample.pdf", { type: "application/pdf" }), settings: documentSettings }],
};

test("Drive backup survives a fresh session and restores the actual file, settings and tracking reference", async (t) => {
  const stored = new Map();
  const uploads = new Map();
  t.mock.method(globalThis, "fetch", async (url, init = {}) => {
    const request = new URL(url);
    if (request.pathname.endsWith("/generateIds")) {
      assert.equal(request.searchParams.get("space"), "appDataFolder");
      return Response.json({ ids: ["document-1", "manifest-1"] });
    }
    if (request.pathname.startsWith("/upload/")) {
      if (init.method === "POST") {
        const metadata = JSON.parse(init.body);
        assert.deepEqual(metadata.parents, ["appDataFolder"]);
        uploads.set(metadata.id, metadata);
        return new Response(null, { headers: { Location: `/upload/drive/v3/files?upload_id=${metadata.id}` } });
      }
      const id = request.searchParams.get("upload_id");
      stored.set(id, { metadata: uploads.get(id), data: init.body });
      return Response.json({ id });
    }
    if (request.pathname.endsWith("/files")) {
      assert.equal(request.searchParams.get("spaces"), "appDataFolder");
      return Response.json({ files: stored.has("manifest-1") ? [{ ...stored.get("manifest-1").metadata, createdTime: "2026-12-08T10:00:00Z" }] : [] });
    }
    const entry = stored.get(request.pathname.split("/").at(-1));
    assert.ok(entry);
    assert.equal(request.searchParams.get("alt"), "media");
    return new Response(entry.data);
  });

  await backupOrderToDrive(input, account, { savedCount: 0 }, signal);
  assert.deepEqual([...stored.keys()], ["document-1", "manifest-1"]);
  const fresh = { ...account, token: "another-session" };
  const { orders } = await listDriveOrders(fresh, signal);
  assert.equal(orders.length, 1);
  assert.equal(orders[0].jobCode, input.jobCode);
  const order = await readDriveOrder(fresh, orders[0], signal);
  assert.equal(order.qrToken, input.qrToken);
  const restored = await restoreDriveOrder(fresh, order, signal);
  assert.deepEqual(restored.settings, input.settings);
  assert.deepEqual(restored.files[0].settings, documentSettings);
  assert.equal(restored.files[0].source.name, "sample.pdf");
  assert.equal(await restored.files[0].source.text(), "example");
});

test("a partial backup cannot continue under another Google account", async (t) => {
  const fetchMock = t.mock.method(globalThis, "fetch", async () => { throw new Error("Unexpected request"); });
  await assert.rejects(backupOrderToDrive(input, { ...account, id: "account-2" }, {
    accountId: account.id, fileIds: ["document-1", "manifest-1"], savedCount: 1,
  }, signal), /same Google account/);
  assert.equal(fetchMock.mock.callCount(), 0);
});

test("an interrupted save retries with the same Drive IDs and publishes history only after the files", async (t) => {
  let idRequests = 0;
  let failManifest = true;
  const completed = [];
  t.mock.method(globalThis, "fetch", async (url, init = {}) => {
    const request = new URL(url);
    if (request.pathname.endsWith("/generateIds")) {
      idRequests += 1;
      return Response.json({ ids: ["document-1", "manifest-1"] });
    }
    if (init.method === "POST") {
      const { id } = JSON.parse(init.body);
      return new Response(null, { headers: { Location: `/upload/drive/v3/files?upload_id=${id}` } });
    }
    const id = request.searchParams.get("upload_id");
    if (id === "manifest-1" && failManifest) return new Response(null, { status: 503 });
    completed.push(id);
    return Response.json({ id });
  });

  const batch = { savedCount: 0 };
  await assert.rejects(backupOrderToDrive(input, account, batch, signal), /busy/);
  assert.equal(batch.savedCount, 1);
  assert.deepEqual(completed, ["document-1"]);
  failManifest = false;
  await backupOrderToDrive(input, account, batch, signal);
  assert.equal(idRequests, 1);
  assert.deepEqual(completed, ["document-1", "manifest-1"]);
});

test("a stale or malformed backup cannot pass another order reference or out-of-range pages into checkout", async (t) => {
  const entry = { id: "manifest-1", jobCode: input.jobCode, createdAt: "2026-12-08T10:00:00Z" };
  const file = { id: "document-1", name: "sample.pdf", size: 7, mimeType: "application/pdf", settings: documentSettings };
  const manifest = { ...input, version: 1, files: [file] };
  let response = { ...manifest, jobCode: "QP-FEDCBA9876" };
  t.mock.method(globalThis, "fetch", async () => Response.json(response));
  await assert.rejects(readDriveOrder(account, entry, signal), /could not read/i);
  response = { ...manifest, files: [{ ...file, settings: { ...documentSettings, pageRanges: [{ start: 1, end: 1000 }] } }] };
  await assert.rejects(readDriveOrder(account, entry, signal), /could not read/i);
});
