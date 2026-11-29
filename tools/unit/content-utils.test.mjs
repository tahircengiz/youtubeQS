import { describe, test } from "node:test";
import assert from "node:assert/strict";

import "../../extension/src/content/content-utils.js";

const { normalizeFilterText, matchesContentFilter, formatSavedDuration } = globalThis.yqsUtils;

describe("content-utils keyword & topic filter", () => {
  test("normalizeFilterText folds Turkish İ/I/ı/i equivalently", () => {
    assert.equal(normalizeFilterText("İSTANBUL"), "istanbul");
    assert.equal(normalizeFilterText("ISTANBUL"), "istanbul");
    assert.equal(normalizeFilterText("ıstanbul"), "istanbul");
  });

  test("matchesContentFilter matches title keywords case- and Turkish-insensitively", () => {
    const data = { title: "İnanılmaz SPOİLER Tepki Videosu!" };
    const hit = matchesContentFilter(data, ["spoiler"], []);
    assert.equal(hit.blocked, true);
    assert.equal(hit.reason, "keyword");
    assert.equal(hit.match, "spoiler");

    const miss = matchesContentFilter(data, ["belgesel"], []);
    assert.equal(miss.blocked, false);
  });

  test("matchesContentFilter also checks DeArrow alternative title", () => {
    const data = {
      title: "Clickbait Başlık",
      details: { dearrow: { alternativeTitle: { text: "Sponsorlu Kutu Açılımı" } } },
    };
    const hit = matchesContentFilter(data, ["kutu açılımı"], []);
    assert.equal(hit.blocked, true);
    assert.equal(hit.reason, "keyword");
  });

  test("matchesContentFilter matches YouTube Wikipedia topic URLs", () => {
    const data = {
      title: "Normal Video",
      videoTopics: ["https://en.wikipedia.org/wiki/Politics", "https://en.wikipedia.org/wiki/Society"],
      channelTopics: ["https://en.wikipedia.org/wiki/Lifestyle_(sociology)"],
    };
    const hit1 = matchesContentFilter(data, [], ["politics"]);
    assert.equal(hit1.blocked, true);
    assert.equal(hit1.reason, "topic");

    const hit2 = matchesContentFilter(data, [], ["Lifestyle"]);
    assert.equal(hit2.blocked, true);
    assert.equal(hit2.reason, "topic");

    const miss = matchesContentFilter(data, [], ["Physics"]);
    assert.equal(miss.blocked, false);
  });

  test("formatSavedDuration matches background formatting", () => {
    assert.equal(formatSavedDuration(125), "2 dk 5 sn");
    assert.equal(formatSavedDuration(3720), "1 sa 2 dk");
  });
});
