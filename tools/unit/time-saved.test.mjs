import { describe, test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";

import {
  applyTimeSavedDelta,
  recordTimeSaved,
  getTimeSaved,
  formatSavedDuration,
  monthKey,
} from "../../extension/src/background/time-saved.js";

function createLocalStorageMock() {
  const store = {};
  return {
    async get(keys) {
      if (keys == null) return structuredClone(store);
      const list = Array.isArray(keys) ? keys : [keys];
      const out = {};
      for (const k of list) {
        if (k in store) out[k] = structuredClone(store[k]);
      }
      return out;
    },
    async set(obj) {
      await new Promise((r) => setTimeout(r, 2));
      for (const [k, v] of Object.entries(obj)) store[k] = structuredClone(v);
    },
  };
}

describe("time-saved pure helpers", () => {
  test("applyTimeSavedDelta accumulates sponsor and valley separately and clamps undo at 0", () => {
    const d = new Date("2026-11-29T12:00:00Z");
    let s = applyTimeSavedDelta(null, { source: "sponsor", seconds: 32.5, count: 1 }, d);
    s = applyTimeSavedDelta(s, { source: "valley", seconds: 14.2, count: 1 }, d);
    assert.equal(s.sponsorSec, 32.5);
    assert.equal(s.sponsorCount, 1);
    assert.equal(s.valleySec, 14.2);
    assert.equal(s.valleyCount, 1);
    assert.deepEqual(s.byMonth[monthKey(d)], { sponsorSec: 32.5, valleySec: 14.2 });

    // Undo more than recorded → clamps cleanly to 0, never negative.
    s = applyTimeSavedDelta(s, { source: "sponsor", seconds: -50, count: -3 }, d);
    assert.equal(s.sponsorSec, 0);
    assert.equal(s.sponsorCount, 0);
    assert.equal(s.byMonth[monthKey(d)].sponsorSec, 0);
  });

  test("prunes months beyond 24-month retention window", () => {
    let s = null;
    for (let i = 0; i < 27; i++) {
      const y = 2024 + Math.floor(i / 12);
      const m = String((i % 12) + 1).padStart(2, "0");
      s = applyTimeSavedDelta(s, { source: "sponsor", seconds: 10 }, new Date(`${y}-${m}-15T12:00:00Z`));
    }
    assert.equal(Object.keys(s.byMonth).length, 24);
    assert.equal("2024-01" in s.byMonth, false);
    assert.equal("2026-03" in s.byMonth, true);
  });

  test("formatSavedDuration formats seconds, minutes, and hours cleanly", () => {
    assert.equal(formatSavedDuration(0), "0 sn");
    assert.equal(formatSavedDuration(45), "45 sn");
    assert.equal(formatSavedDuration(90), "1 dk 30 sn");
    assert.equal(formatSavedDuration(320), "5 dk");
    assert.equal(formatSavedDuration(3600), "1 sa");
    assert.equal(formatSavedDuration(5040), "1 sa 24 dk");
  });
});

describe("time-saved storage serialization", () => {
  const origChrome = globalThis.chrome;
  beforeEach(() => {
    globalThis.chrome = { storage: { local: createLocalStorageMock() } };
  });
  afterEach(() => {
    globalThis.chrome = origChrome;
  });

  test("concurrent recordTimeSaved calls do not lose updates", async () => {
    const d = new Date("2026-11-29T12:00:00Z");
    await Promise.all([
      recordTimeSaved({ source: "sponsor", seconds: 15, count: 1 }, d),
      recordTimeSaved({ source: "sponsor", seconds: 25, count: 1 }, d),
      recordTimeSaved({ source: "valley", seconds: 10, count: 1 }, d),
    ]);
    const stats = await getTimeSaved(d);
    assert.equal(stats.sponsorSec, 40);
    assert.equal(stats.sponsorCount, 2);
    assert.equal(stats.valleySec, 10);
    assert.equal(stats.valleyCount, 1);
    assert.equal(stats.totalSec, 50);
    assert.equal(stats.thisMonthSec, 50);
  });
});
