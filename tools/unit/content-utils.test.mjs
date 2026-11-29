import { describe, test } from "node:test";
import assert from "node:assert/strict";

import "../../extension/src/content/content-utils.js";

const {
  normalizeFilterText,
  matchesContentFilter,
  formatSavedDuration,
  matchesQuickFilter,
  summarizePlaylistScores,
} = globalThis.yqsUtils;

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

describe("Phase 3B pure helpers (quick filter & playlist summary)", () => {
  test("matchesQuickFilter evaluates green, noclickbait, nosponsor, and favorites", () => {
    const settings = { thresholds: { green: 85, yellow: 60, orange: 35 }, favoriteChannels: ["UCfav"] };
    const clean = {
      score: 88,
      channelId: "UCfav",
      details: {
        clickbait: { tier: "low" },
        sponsorSummary: { byCategory: { intro: { count: 1, seconds: 10 } } },
      },
    };
    const clickbaity = {
      score: 72,
      channelId: "UCother",
      details: {
        clickbait: { tier: "high" },
        sponsorSummary: { byCategory: { sponsor: { count: 2, seconds: 60 } } },
      },
    };
    const legacyLevel = {
      score: 75,
      channelId: "UCother",
      details: {
        clickbait: { level: "medium" },
      },
    };
    const dearrowed = {
      score: 90,
      channelId: "UCother",
      details: {
        clickbait: { tier: "low" },
        dearrow: { alternativeTitle: { text: "Clean Title" } },
      },
    };

    assert.equal(matchesQuickFilter(clean, "all", settings), true);
    assert.equal(matchesQuickFilter(clean, "green", settings), true);
    assert.equal(matchesQuickFilter(clickbaity, "green", settings), false);
    assert.equal(matchesQuickFilter(clean, "noclickbait", settings), true);
    assert.equal(matchesQuickFilter(clickbaity, "noclickbait", settings), false);
    assert.equal(matchesQuickFilter(legacyLevel, "noclickbait", settings), false);
    assert.equal(matchesQuickFilter(dearrowed, "noclickbait", settings), false);
    assert.equal(matchesQuickFilter(clean, "nosponsor", settings), true);
    assert.equal(matchesQuickFilter(clickbaity, "nosponsor", settings), false);
    assert.equal(matchesQuickFilter(clean, "favorites", settings), true);
    assert.equal(matchesQuickFilter(clickbaity, "favorites", settings), false);
    assert.equal(matchesQuickFilter({ error: "API_ERROR" }, "green", settings), false);
  });

  test("summarizePlaylistScores aggregates avg, durations, warnings, and top 3", () => {
    const empty = summarizePlaylistScores([]);
    assert.equal(empty.count, 0);
    assert.equal(empty.avgScore, null);
    assert.deepEqual(empty.topVideos, []);

    const summary = summarizePlaylistScores([
      {
        videoId: "v1",
        title: "First",
        score: 60,
        details: {
          durationSec: 600,
          clickbait: { tier: "high" },
          sponsorSummary: { byCategory: { sponsor: { count: 1, seconds: 45 } } },
        },
      },
      {
        videoId: "v2",
        title: "Best",
        score: 94,
        details: { durationSec: 1200, clickbait: { tier: "low" } },
      },
      {
        videoId: "v3",
        title: "Second",
        score: 86,
        details: {
          durationSec: 300,
          dearrow: { alternativeTitle: { text: "Real" } },
          sponsorSummary: { byCategory: { sponsor: { count: 1, seconds: 30 }, intro: { count: 1, seconds: 15 } } },
        },
      },
      {
        videoId: "v4",
        title: "Third",
        score: 80,
        details: { durationSec: 500 },
      },
      { videoId: "v5", error: "API_ERROR" },
    ]);

    assert.equal(summary.count, 4);
    assert.equal(summary.avgScore, 80);
    assert.equal(summary.totalDurationSec, 2600);
    assert.equal(summary.savedSec, 90);
    assert.equal(summary.realDurationSec, 2510);
    assert.equal(summary.clickbaitCount, 2);
    assert.equal(summary.sponsorCount, 2);
    assert.deepEqual(summary.topVideos.map((v) => v.videoId), ["v2", "v3", "v4"]);
  });
});
