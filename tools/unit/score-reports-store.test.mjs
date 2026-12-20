import { describe, test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";

import { saveReport, deleteReport, getReport } from "../../extension/src/background/score-reports-store.js";
import { STORAGE_KEYS } from "../../extension/src/shared/constants.js";

function createLocalStorageMock() {
  const store = {};
  const mock = {
    failSet: false,
    failGet: false,
    setCalls: 0,
    store,
    async get(keys) {
      if (mock.failGet) throw new Error("get failed");
      if (keys == null) return structuredClone(store);
      const list = Array.isArray(keys) ? keys : [keys];
      const out = {};
      for (const k of list) {
        if (k in store) out[k] = structuredClone(store[k]);
      }
      return out;
    },
    async set(obj) {
      mock.setCalls++;
      await new Promise((r) => setTimeout(r, 2));
      if (mock.failSet) throw new Error("set failed");
      for (const [k, v] of Object.entries(obj)) store[k] = structuredClone(v);
    },
  };
  return mock;
}

const OPTS = { now: new Date("2026-12-19T10:00:00.000Z"), extVersion: "0.7.1" };

function input(videoId, overrides = {}) {
  return {
    videoId,
    direction: "too_high",
    note: "",
    snapshot: { score: 70, tier: "green", confidence: 50, confidenceTier: "medium", title: "T", channelId: "UC", channelTitle: "C", details: {} },
    ...overrides,
  };
}

describe("score-reports-store", () => {
  const origChrome = globalThis.chrome;
  let local;
  beforeEach(() => {
    local = createLocalStorageMock();
    globalThis.chrome = { storage: { local } };
  });
  afterEach(() => {
    globalThis.chrome = origChrome;
  });

  test("storage key constant", () => {
    assert.equal(STORAGE_KEYS.scoreReports, "yqs_score_reports");
  });

  test("two parallel saves for different videos keep both", async () => {
    const [a, b] = await Promise.all([
      saveReport(input("aaaaaaaaaaa"), OPTS),
      saveReport(input("bbbbbbbbbbb"), OPTS),
    ]);
    assert.equal(a.ok, true);
    assert.equal(b.ok, true);
    const stored = local.store[STORAGE_KEYS.scoreReports];
    assert.equal(stored.v, 1);
    assert.deepEqual(stored.items.map((r) => r.videoId).sort(), ["aaaaaaaaaaa", "bbbbbbbbbbb"]);
  });

  test("rejected set returns STORAGE_FAILED and leaves stored value intact", async () => {
    await saveReport(input("aaaaaaaaaaa"), OPTS);
    const before = structuredClone(local.store[STORAGE_KEYS.scoreReports]);
    local.failSet = true;
    const res = await saveReport(input("bbbbbbbbbbb"), OPTS);
    assert.deepEqual(res, { ok: false, error: "STORAGE_FAILED" });
    assert.deepEqual(local.store[STORAGE_KEYS.scoreReports], before);
  });

  test("rejected get returns STORAGE_FAILED", async () => {
    local.failGet = true;
    assert.deepEqual(await saveReport(input("aaaaaaaaaaa"), OPTS), { ok: false, error: "STORAGE_FAILED" });
    assert.deepEqual(await deleteReport("aaaaaaaaaaa"), { ok: false, error: "STORAGE_FAILED" });
  });

  test("queue survives a STORAGE_FAILED", async () => {
    local.failSet = true;
    const p1 = saveReport(input("aaaaaaaaaaa"), OPTS);
    const failed = await p1;
    assert.equal(failed.error, "STORAGE_FAILED");
    local.failSet = false;
    const ok = await saveReport(input("bbbbbbbbbbb"), OPTS);
    assert.equal(ok.ok, true);
    assert.deepEqual(local.store[STORAGE_KEYS.scoreReports].items.map((r) => r.videoId), ["bbbbbbbbbbb"]);
  });

  test("invalid input returns INVALID_REPORT and never calls set", async () => {
    assert.deepEqual(await saveReport(input("short"), OPTS), { ok: false, error: "INVALID_REPORT" });
    assert.deepEqual(await saveReport(input("aaaaaaaaaaa", { direction: "x" }), OPTS), { ok: false, error: "INVALID_REPORT" });
    assert.deepEqual(
      await saveReport(input("aaaaaaaaaaa", { snapshot: { score: "nope" } }), OPTS),
      { ok: false, error: "INVALID_REPORT" },
    );
    assert.equal(local.setCalls, 0);
    assert.ok(!(STORAGE_KEYS.scoreReports in local.store));
  });

  test("deleteReport removes the record; invalid id is INVALID_REPORT", async () => {
    await saveReport(input("aaaaaaaaaaa"), OPTS);
    await saveReport(input("bbbbbbbbbbb"), OPTS);
    assert.deepEqual(await deleteReport("aaaaaaaaaaa"), { ok: true });
    assert.deepEqual(local.store[STORAGE_KEYS.scoreReports].items.map((r) => r.videoId), ["bbbbbbbbbbb"]);
    const calls = local.setCalls;
    assert.deepEqual(await deleteReport("bad"), { ok: false, error: "INVALID_REPORT" });
    assert.equal(local.setCalls, calls);
  });

  test("second same-direction save returns original createdAt with the new note", async () => {
    const first = await saveReport(input("aaaaaaaaaaa"), OPTS);
    const later = { now: new Date("2026-12-19T12:00:00.000Z"), extVersion: "0.7.1" };
    const second = await saveReport(input("aaaaaaaaaaa", { note: "intro 4 dk boş" }), later);
    assert.equal(second.ok, true);
    assert.equal(second.report.createdAt, first.report.createdAt);
    assert.equal(second.report.updatedAt, later.now.toISOString());
    assert.equal(second.report.note, "intro 4 dk boş");
    assert.equal(local.store[STORAGE_KEYS.scoreReports].items.length, 1);
  });

  test("ignores malformed stored value", async () => {
    local.store[STORAGE_KEYS.scoreReports] = { v: 1, items: "garbage" };
    const res = await saveReport(input("aaaaaaaaaaa"), OPTS);
    assert.equal(res.ok, true);
    assert.equal(local.store[STORAGE_KEYS.scoreReports].items.length, 1);
  });
});

describe("getReport", () => {
  let local;
  beforeEach(() => {
    local = createLocalStorageMock();
    globalThis.chrome = { storage: { local } };
  });
  afterEach(() => { delete globalThis.chrome; });

  test("returns the stored report for a video, else null", async () => {
    await saveReport(input("aaaaaaaaaaa"), OPTS);
    const r = await getReport("aaaaaaaaaaa");
    assert.equal(r.videoId, "aaaaaaaaaaa");
    assert.equal(await getReport("bbbbbbbbbbb"), null);
  });
  test("rejects a bad id without reading storage", async () => {
    local.failGet = true;
    assert.equal(await getReport("bad"), null);
    assert.equal(await getReport(undefined), null);
  });
  test("a storage failure reads as null", async () => {
    local.failGet = true;
    assert.equal(await getReport("aaaaaaaaaaa"), null);
  });
});
