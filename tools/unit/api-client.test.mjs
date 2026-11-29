import { describe, test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";

import { parseVideoItem, fetchVideos } from "../../extension/src/background/api-client.js";
import { consumeQuota, getQuota, hasQuota } from "../../extension/src/background/quota-tracker.js";
import { DAILY_QUOTA_LIMIT } from "../../extension/src/shared/constants.js";

function installChromeLocalMock() {
  const store = {};
  globalThis.chrome = {
    storage: {
      local: {
        async get(key) {
          if (typeof key === "string") return { [key]: store[key] };
          return { ...store };
        },
        async set(obj) {
          // Small async yield to exercise concurrent read-modify-write races.
          await Promise.resolve();
          Object.assign(store, obj);
        },
      },
    },
  };
  return store;
}

describe("parseVideoItem", () => {
  test("preserves null for omitted likeCount and commentCount", () => {
    const v = parseVideoItem({
      id: "abc12345678",
      snippet: { title: "Kids video", description: "" },
      statistics: { viewCount: "500000" },
      status: { madeForKids: true },
    });
    assert.equal(v.viewCount, 500000);
    assert.equal(v.likeCount, null);
    assert.equal(v.commentCount, null);
  });

  test("keeps explicit zero counts as 0", () => {
    const v = parseVideoItem({
      id: "abc12345678",
      snippet: { title: "Zero stats", description: "" },
      statistics: { viewCount: "1000", likeCount: "0", commentCount: "0" },
    });
    assert.equal(v.likeCount, 0);
    assert.equal(v.commentCount, 0);
  });
});

describe("quota-tracker & 403 quotaExceeded handling", () => {
  const origFetch = globalThis.fetch;
  const origChrome = globalThis.chrome;

  beforeEach(() => {
    installChromeLocalMock();
  });

  afterEach(() => {
    globalThis.fetch = origFetch;
    globalThis.chrome = origChrome;
  });

  test("concurrent consumeQuota calls do not lose increments", async () => {
    await Promise.all(Array.from({ length: 10 }, () => consumeQuota(1)));
    const q = await getQuota();
    assert.equal(q.used, 10);
  });

  test("HTTP 403 quotaExceeded throws QUOTA_EXCEEDED and exhausts local quota", async () => {
    globalThis.fetch = async () => ({
      ok: false,
      status: 403,
      async text() {
        return JSON.stringify({ error: { errors: [{ reason: "quotaExceeded" }] } });
      },
    });

    await assert.rejects(
      () => fetchVideos(["vid12345678"], "AIzaTEST"),
      (err) => err.code === "QUOTA_EXCEEDED"
    );

    const q = await getQuota();
    assert.equal(q.used, DAILY_QUOTA_LIMIT);
    assert.equal(await hasQuota(1), false);
  });
});
