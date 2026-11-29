import { describe, test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";

import {
  get,
  getMany,
  set,
  setMany,
  persist,
  clearAll,
  _resetMemoryForTests,
  _evictForTests,
} from "../../extension/src/background/cache.js";
import { STORAGE_KEYS, cacheKindKey, mergeCacheBuckets } from "../../extension/src/shared/constants.js";

function installChromeLocalMock(initial = {}, { failFirstSetWithQuota = false } = {}) {
  const store = structuredClone(initial);
  let getCalls = 0;
  let setCalls = 0;
  let quotaFailedOnce = false;
  globalThis.chrome = {
    storage: {
      local: {
        async get(keys) {
          getCalls++;
          await Promise.resolve();
          if (keys == null) return structuredClone(store);
          const list = Array.isArray(keys) ? keys : [keys];
          const out = {};
          for (const k of list) if (k in store) out[k] = structuredClone(store[k]);
          return out;
        },
        async set(obj) {
          setCalls++;
          if (failFirstSetWithQuota && !quotaFailedOnce) {
            quotaFailedOnce = true;
            throw new Error("QUOTA_BYTES quota exceeded");
          }
          Object.assign(store, structuredClone(obj));
        },
        async remove(keys) {
          for (const k of [].concat(keys)) delete store[k];
        },
      },
    },
  };
  return { store, stats: () => ({ getCalls, setCalls }) };
}

describe("cache: per-kind storage, migration, and LRU", () => {
  const origChrome = globalThis.chrome;

  beforeEach(() => {
    _resetMemoryForTests();
  });

  afterEach(() => {
    _resetMemoryForTests();
    globalThis.chrome = origChrome;
  });

  test("loads once even when empty (no repeated storage reads)", async () => {
    const mock = installChromeLocalMock();
    assert.equal(await get("video", "v1"), null);
    assert.equal(await get("video", "v2"), null);
    assert.deepEqual(await getMany("channel", ["c1"]), { hits: {}, misses: ["c1"] });
    assert.equal(mock.stats().getCalls, 1);
  });

  test("persists only dirty kind buckets under yqs_cache_<kind>", async () => {
    const mock = installChromeLocalMock();
    await set("video", "v1", { title: "Hello" });
    await persist();

    assert.ok(cacheKindKey("video") in mock.store);
    assert.equal(cacheKindKey("channel") in mock.store, false);
    assert.equal(mock.store[cacheKindKey("video")]["video:v1"].value.title, "Hello");

    // Cold start reads it back.
    _resetMemoryForTests();
    assert.deepEqual(await get("video", "v1"), { title: "Hello" });
  });

  test("migrates legacy yqs_cache into per-kind keys and removes legacy key", async () => {
    const future = Date.now() + 60_000;
    const mock = installChromeLocalMock({
      [STORAGE_KEYS.cache]: {
        "video:v1": { value: { title: "Legacy Video" }, expires: future },
        "channel:c1": { value: { title: "Legacy Channel" }, expires: future },
      },
    });

    assert.deepEqual(await get("video", "v1"), { title: "Legacy Video" });
    assert.deepEqual(await get("channel", "c1"), { title: "Legacy Channel" });
    await persist();

    assert.equal(STORAGE_KEYS.cache in mock.store, false);
    assert.equal(mock.store[cacheKindKey("video")]["video:v1"].value.title, "Legacy Video");
    assert.equal(mock.store[cacheKindKey("channel")]["channel:c1"].value.title, "Legacy Channel");
    assert.equal(mergeCacheBuckets(mock.store)["channel:c1"].value.title, "Legacy Channel");
  });

  test("evicts expired entries first, then least-recently-used (not shortest TTL)", async () => {
    const now = Date.now();
    installChromeLocalMock({
      [cacheKindKey("heatmap")]: {
        // Long TTL (30d) but accessed very long ago -> should be evicted by LRU.
        "heatmap:old": { value: { score: 50 }, expires: now + 30 * 86400_000, lastAccessed: now - 10_000 },
      },
      [cacheKindKey("video")]: {
        // Already expired -> dropped in pass 1.
        "video:expired": { value: { title: "stale" }, expires: now - 1000, lastAccessed: now },
        // Short TTL (6h) but accessed recently -> must survive!
        "video:fresh": { value: { title: "fresh" }, expires: now + 3600_000, lastAccessed: now - 100 },
      },
    });

    await get("video", "fresh"); // loads + bumps lastAccessed to now
    _evictForTests(Date.now(), 1);

    assert.equal(await get("video", "expired"), null);
    assert.equal(await get("heatmap", "old"), null);
    assert.deepEqual(await get("video", "fresh"), { title: "fresh" });
  });

  test("recovers from QUOTA_BYTES by trimming oldest 20% LRU entries", async () => {
    const mock = installChromeLocalMock({}, { failFirstSetWithQuota: true });
    await setMany("video", { v1: 1, v2: 2, v3: 3, v4: 4, v5: 5 });
    await persist();
    const saved = mock.store[cacheKindKey("video")];
    assert.equal(Object.keys(saved).length, 4);
    assert.equal(mock.stats().setCalls, 2);
  });

  test("clearAll wipes memory and removes all cache keys", async () => {
    const mock = installChromeLocalMock();
    await set("video", "v1", { ok: true });
    await persist();
    await clearAll();
    assert.equal(Object.keys(mock.store).length, 0);
    assert.equal(await get("video", "v1"), null);
  });
});
