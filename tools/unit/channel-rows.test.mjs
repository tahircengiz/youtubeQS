// Row model of the options page "Kanallar" card. The same cases run in the
// browser smoke test (TEST 27c).
import { describe, test } from "node:test";
import assert from "node:assert/strict";

import {
  UNKNOWN_CHANNEL_LABEL,
  buildChannelRows,
  resolveChannelTitle,
  shortChannelId,
} from "../../extension/src/options/channel-rows.js";

// 24-character IDs shaped like YouTube channel IDs ("UC" + 22 characters).
const idA = "UCaaaaaaaaaaaaaaaaaaaaaa";
const idB = "UCbbbbbbbbbbbbbbbbbbbbbb";
const idC = "UCcccccccccccccccccccccc";
const idD = "UCdddddddddddddddddddddd";
const idE = "UCeeeeeeeeeeeeeeeeeeeeee";

// yqs_channel_index and yqs_cache as storage.local holds them.
const index = {
  [idA]: { title: "Zeki Müren Arşivi", videos: [] },
  [idB]: { title: "Çağrı Tekno", videos: [] },
  [idC]: { title: "   ", videos: [] },
};
const cache = {
  [`channel:${idB}`]: { value: { title: "Cache Adı" }, expires: 0 },
  [`channel:${idC}`]: { value: { title: "ali usta" }, expires: 0 },
  [`channel:${idD}`]: { value: { title: "İSTANBUL Gezi" }, expires: 0 },
};
const ids = [idE, idA, idB, idC, idD];
const search = (query) => buildChannelRows(ids, { index, cache, query }).map((r) => r.id);

describe("resolveChannelTitle", () => {
  test("takes the title from the channel index", () => {
    assert.equal(resolveChannelTitle(idA, index, cache), "Zeki Müren Arşivi");
  });

  test("the index wins over the cache", () => {
    assert.equal(resolveChannelTitle(idB, index, cache), "Çağrı Tekno");
  });

  test("a blank index title falls back to the cache", () => {
    assert.equal(resolveChannelTitle(idC, index, cache), "ali usta");
  });

  test("an expired cache record still gives a name", () => {
    assert.equal(resolveChannelTitle(idD, index, cache), "İSTANBUL Gezi");
  });

  test("no name anywhere gives null", () => {
    assert.equal(resolveChannelTitle(idE, index, cache), null);
    assert.equal(resolveChannelTitle(idE, undefined, undefined), null);
  });
});

describe("shortChannelId", () => {
  test("keeps the head and the tail of a long ID", () => {
    assert.equal(shortChannelId(idE), "UCeeee…eeee");
  });

  test("leaves a short value as is", () => {
    assert.equal(shortChannelId("UCabc"), "UCabc");
  });
});

describe("buildChannelRows", () => {
  const rows = buildChannelRows(ids, { index, cache });
  const byId = Object.fromEntries(rows.map((r) => [r.id, r]));

  test("one row per ID with label, short ID and channel link", () => {
    assert.equal(rows.length, 5);
    assert.deepEqual(byId[idA], {
      id: idA,
      title: "Zeki Müren Arşivi",
      label: "Zeki Müren Arşivi",
      shortId: "UCaaaa…aaaa",
      url: `https://www.youtube.com/channel/${idA}`,
    });
  });

  test("a channel without a name is labelled as unknown", () => {
    assert.equal(UNKNOWN_CHANNEL_LABEL, "Bilinmeyen kanal");
    assert.equal(byId[idE].title, null);
    assert.equal(byId[idE].label, UNKNOWN_CHANNEL_LABEL);
  });

  test("sorts known names in Turkish order, unknown channels last", () => {
    assert.deepEqual(rows.map((r) => r.label),
      ["ali usta", "Çağrı Tekno", "İSTANBUL Gezi", "Zeki Müren Arşivi", UNKNOWN_CHANNEL_LABEL]);
  });

  test("unknown channels are ordered by ID", () => {
    const unknown = buildChannelRows([idE, idA, idB]).map((r) => r.id);
    assert.deepEqual(unknown, [idA, idB, idE]);
  });

  test("an empty or blank query keeps every row", () => {
    assert.equal(search("").length, 5);
    assert.equal(search("   ").length, 5);
  });

  test("searches by name, case ignored, spaces trimmed", () => {
    assert.deepEqual(search("zeki"), [idA]);
    assert.deepEqual(search("  ZEKI  "), [idA]);
  });

  test("Turkish letters match in both cases", () => {
    assert.deepEqual(search("çağrı"), [idB]);
    assert.deepEqual(search("ÇAĞRI"), [idB]);
  });

  test("İ, I, ı and i match each other", () => {
    for (const q of ["istanbul", "ıstanbul", "ISTANBUL", "İstanbul"]) assert.deepEqual(search(q), [idD], q);
  });

  test("searches by channel ID, case ignored", () => {
    assert.deepEqual(search("UCeeee"), [idE]);
    assert.deepEqual(search("ucEEEE"), [idE]);
  });

  test("unknown channels match their label", () => {
    assert.deepEqual(search("bilinmeyen"), [idE]);
  });

  test("no match gives no rows", () => {
    assert.deepEqual(search("yokböylebirkanal"), []);
  });

  test("drops non-string, empty and duplicate IDs", () => {
    assert.deepEqual(buildChannelRows([idA, "", null, 42, idA]).map((r) => r.id), [idA]);
  });

  test("a missing ID list, index or cache does not throw", () => {
    assert.deepEqual(buildChannelRows(undefined), []);
    assert.equal(buildChannelRows([idA])[0].label, UNKNOWN_CHANNEL_LABEL);
  });

  test("the channel ID is encoded in the link", () => {
    assert.equal(buildChannelRows(["UC a/b"])[0].url, "https://www.youtube.com/channel/UC%20a%2Fb");
  });
});
