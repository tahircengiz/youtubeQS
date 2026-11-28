// Pure helpers only. The async functions that call chrome.storage are covered
// by the browser smoke test (TEST 27) against a quota-enforcing sync mock.
import { describe, test } from "node:test";
import assert from "node:assert/strict";

import {
  CHANNEL_LIST_PREFIXES,
  CHUNK_MAX_BYTES,
  applyChannelAction,
  isChannelListKey,
  readListsFromItems,
  splitIntoChunks,
  stripChannelLists,
} from "../../extension/src/shared/channel-lists.js";

const QUOTA_BYTES_PER_ITEM = 8192;
const bytes = (s) => new TextEncoder().encode(s).length;

// 24-character IDs shaped like YouTube channel IDs ("UC" + 22 characters).
const channelIds = (n) => Array.from({ length: n }, (_, i) => "UC" + String(i).padStart(22, "x"));

// Builds the sync items saveChannelLists would write for one list.
function itemsFor(prefix, ids) {
  const chunks = splitIntoChunks(ids);
  const items = { [`${prefix}_n`]: chunks.length };
  chunks.forEach((chunk, i) => { items[`${prefix}_${i}`] = chunk; });
  return items;
}

describe("splitIntoChunks", () => {
  test("empty list has no chunks", () => {
    assert.deepEqual(splitIntoChunks([]), []);
  });

  test("a short list fits in one chunk", () => {
    assert.deepEqual(splitIntoChunks(["a", "b", "c"]), [["a", "b", "c"]]);
  });

  test("a chunk is closed exactly at the byte limit", () => {
    // Each "aaaa" costs 6 bytes of JSON + 1 comma; 2 + 3 * 7 = 23.
    const ids = Array(7).fill("aaaa");
    assert.deepEqual(splitIntoChunks(ids, 23).map((c) => c.length), [3, 3, 1]);
    assert.deepEqual(splitIntoChunks(ids, 22).map((c) => c.length), [2, 2, 2, 1]);
  });

  test("3,000 channel IDs stay under the per-item quota and keep their order", () => {
    const ids = channelIds(3000);
    const chunks = splitIntoChunks(ids);
    // (7000 - 2) / 27 bytes per ID = 259 IDs per chunk
    assert.equal(chunks[0].length, 259);
    assert.equal(chunks.length, 12);
    assert.deepEqual(chunks.flat(), ids);
    chunks.forEach((chunk, i) => {
      const json = JSON.stringify(chunk);
      assert.ok(bytes(json) <= CHUNK_MAX_BYTES, `chunk ${i}: ${bytes(json)} bytes`);
      const key = `${CHANNEL_LIST_PREFIXES.blockedChannels}_${i}`;
      assert.ok(bytes(key) + bytes(json) <= QUOTA_BYTES_PER_ITEM, `chunk ${i} over the item quota`);
    });
  });

  test("the limit counts UTF-8 bytes, not characters", () => {
    // "şş" is 2 characters but 4 bytes; JSON adds 2 quotes.
    const ids = Array(5).fill("şş");
    const chunks = splitIntoChunks(ids, 2 + 7 * 2);
    assert.deepEqual(chunks.map((c) => c.length), [2, 2, 1]);
    for (const chunk of chunks) assert.ok(bytes(JSON.stringify(chunk)) <= 16);
  });

  test("an ID larger than the limit gets a chunk of its own", () => {
    const big = "x".repeat(50);
    assert.deepEqual(splitIntoChunks(["a", big, "b"], 20), [["a"], [big], ["b"]]);
  });
});

describe("readListsFromItems", () => {
  test("no items gives empty lists", () => {
    const empty = { blockedChannels: [], favoriteChannels: [] };
    assert.deepEqual(readListsFromItems({}), empty);
    assert.deepEqual(readListsFromItems(null), empty);
    assert.deepEqual(readListsFromItems(undefined), empty);
  });

  test("reads back what splitIntoChunks wrote", () => {
    const blocked = channelIds(600);
    const favorites = channelIds(3).map((id) => id.replace("UC", "UF"));
    const items = {
      ...itemsFor(CHANNEL_LIST_PREFIXES.blockedChannels, blocked),
      ...itemsFor(CHANNEL_LIST_PREFIXES.favoriteChannels, favorites),
    };
    assert.equal(items.yqs_blocked_n, 3);
    assert.deepEqual(readListsFromItems(items), { blockedChannels: blocked, favoriteChannels: favorites });
  });

  test("chunks past the count are ignored", () => {
    const items = { yqs_blocked_n: 1, yqs_blocked_0: ["a"], yqs_blocked_1: ["stale"] };
    assert.deepEqual(readListsFromItems(items).blockedChannels, ["a"]);
  });

  test("a missing or malformed chunk is skipped", () => {
    const items = { yqs_blocked_n: 3, yqs_blocked_0: ["a"], yqs_blocked_2: "oops" };
    assert.deepEqual(readListsFromItems(items).blockedChannels, ["a"]);
  });

  test("a non-numeric count reads as 0", () => {
    assert.deepEqual(readListsFromItems({ yqs_blocked_n: "x", yqs_blocked_0: ["a"] }).blockedChannels, []);
    assert.deepEqual(readListsFromItems({ yqs_blocked_n: "1", yqs_blocked_0: ["a"] }).blockedChannels, ["a"]);
  });

  test("a v0.4.0 copy inside yqs_settings is folded in without duplicates", () => {
    const items = {
      yqs_blocked_n: 1,
      yqs_blocked_0: ["a", "b"],
      yqs_settings: { apiKey: "k", blockedChannels: ["c", "a"], favoriteChannels: ["f"] },
    };
    assert.deepEqual(readListsFromItems(items), { blockedChannels: ["a", "b", "c"], favoriteChannels: ["f"] });
  });

  test("only non-empty strings survive", () => {
    const items = { yqs_favorites_n: 1, yqs_favorites_0: ["a", "", null, 5, "b", "a"] };
    assert.deepEqual(readListsFromItems(items).favoriteChannels, ["a", "b"]);
  });
});

describe("stripChannelLists", () => {
  test("removes both lists and keeps everything else", () => {
    const settings = { apiKey: "k", enabled: true, blockedChannels: ["a"], favoriteChannels: ["b"] };
    assert.deepEqual(stripChannelLists(settings), { apiKey: "k", enabled: true });
    assert.deepEqual(settings.blockedChannels, ["a"], "input is not mutated");
  });

  test("null settings give an empty object", () => {
    assert.deepEqual(stripChannelLists(null), {});
  });
});

describe("isChannelListKey", () => {
  test("matches chunk and count keys of both lists only", () => {
    for (const key of ["yqs_blocked_0", "yqs_blocked_12", "yqs_blocked_n", "yqs_favorites_0", "yqs_favorites_n"]) {
      assert.equal(isChannelListKey(key), true, key);
    }
    for (const key of ["yqs_settings", "yqs_blocked", "yqs_blockedX_1", "yqs_cache"]) {
      assert.equal(isChannelListKey(key), false, key);
    }
  });
});

describe("applyChannelAction", () => {
  const lists = Object.freeze({ blockedChannels: ["b1"], favoriteChannels: ["f1"] });

  test("block adds once and removes the channel from favorites", () => {
    assert.deepEqual(applyChannelAction(lists, "f1", "block"), { blockedChannels: ["b1", "f1"], favoriteChannels: [] });
    assert.deepEqual(applyChannelAction(lists, "b1", "block"), { blockedChannels: ["b1"], favoriteChannels: ["f1"] });
  });

  test("unblock removes only from the blocked list", () => {
    assert.deepEqual(applyChannelAction(lists, "b1", "unblock"), { blockedChannels: [], favoriteChannels: ["f1"] });
    assert.deepEqual(applyChannelAction(lists, "zz", "unblock"), { blockedChannels: ["b1"], favoriteChannels: ["f1"] });
  });

  test("fav adds once and removes the channel from blocked", () => {
    assert.deepEqual(applyChannelAction(lists, "b1", "fav"), { blockedChannels: [], favoriteChannels: ["f1", "b1"] });
    assert.deepEqual(applyChannelAction(lists, "f1", "fav"), { blockedChannels: ["b1"], favoriteChannels: ["f1"] });
  });

  test("unfav removes only from favorites", () => {
    assert.deepEqual(applyChannelAction(lists, "f1", "unfav"), { blockedChannels: ["b1"], favoriteChannels: [] });
  });

  test("an unknown action changes nothing", () => {
    assert.deepEqual(applyChannelAction(lists, "b1", "delete"), { blockedChannels: ["b1"], favoriteChannels: ["f1"] });
  });

  test("missing lists start empty and the input is not mutated", () => {
    assert.deepEqual(applyChannelAction({}, "c", "block"), { blockedChannels: ["c"], favoriteChannels: [] });
    const input = { blockedChannels: ["a"], favoriteChannels: [] };
    applyChannelAction(input, "x", "block");
    assert.deepEqual(input, { blockedChannels: ["a"], favoriteChannels: [] });
  });
});
