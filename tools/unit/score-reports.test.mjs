import { describe, test } from "node:test";
import assert from "node:assert/strict";

import {
  REPORT_CAP,
  NOTE_MAX,
  DETAILS_MAX_BYTES,
  sanitizeReport,
  upsertReport,
  removeReport,
  buildReportRows,
  buildExport,
  exportFileName,
} from "../../extension/src/shared/score-reports.js";

const REPORT_KEYS = [
  "videoId", "title", "channelId", "channelTitle", "direction", "note", "score", "tier",
  "confidence", "confidenceTier", "details", "extVersion", "createdAt", "updatedAt",
].sort();

const NOW = new Date("2026-12-19T10:00:00.000Z");
const OPTS = { now: NOW, extVersion: "0.7.1" };

function input(overrides = {}) {
  return {
    videoId: "dQw4w9WgXcQ",
    direction: "too_high",
    note: "intro 4 dk boş",
    snapshot: {
      score: 72,
      tier: "green",
      confidence: 80,
      confidenceTier: "high",
      title: "Some video",
      channelId: "UC1234567890",
      channelTitle: "Some channel",
      details: { factors: { likes: 0.5 }, durationSec: 3600, ageDays: 12, categoryId: "27" },
    },
    ...overrides,
  };
}

function withSnapshot(snap) {
  const base = input();
  return { ...base, snapshot: { ...base.snapshot, ...snap } };
}

function report(videoId, createdAt, extra = {}) {
  return {
    videoId,
    title: "t-" + videoId,
    channelId: "UCx",
    channelTitle: "ch-" + videoId,
    direction: "too_high",
    note: "",
    score: 50,
    tier: "yellow",
    confidence: 60,
    confidenceTier: "medium",
    details: {},
    extVersion: "0.7.1",
    createdAt,
    updatedAt: createdAt,
    ...extra,
  };
}

function vid(i) {
  return ("v" + String(i).padStart(10, "0")).slice(0, 11);
}

describe("constants", () => {
  test("exported limits", () => {
    assert.equal(REPORT_CAP, 500);
    assert.equal(NOTE_MAX, 200);
    assert.equal(DETAILS_MAX_BYTES, 16384);
  });
});

describe("sanitizeReport", () => {
  test("valid input yields exactly the Report fields; extra keys are not copied", () => {
    const r = sanitizeReport({ ...input(), apiKey: "SECRET", snapshot: { ...input().snapshot, apiKey: "SECRET" } }, OPTS);
    assert.ok(r);
    assert.deepEqual(Object.keys(r).sort(), REPORT_KEYS);
    assert.equal(r.videoId, "dQw4w9WgXcQ");
    assert.equal(r.direction, "too_high");
    assert.equal(r.note, "intro 4 dk boş");
    assert.equal(r.score, 72);
    assert.equal(r.tier, "green");
    assert.equal(r.confidence, 80);
    assert.equal(r.confidenceTier, "high");
    assert.equal(r.title, "Some video");
    assert.equal(r.channelId, "UC1234567890");
    assert.equal(r.channelTitle, "Some channel");
    assert.equal(r.extVersion, "0.7.1");
    assert.equal(r.createdAt, NOW.toISOString());
    assert.equal(r.createdAt, r.updatedAt);
    assert.ok(!JSON.stringify(r).includes("SECRET"));
  });

  test("250-char note is trimmed and cut to 200", () => {
    const note = "  " + "a".repeat(250) + "  ";
    const r = sanitizeReport(input({ note }), OPTS);
    assert.equal(r.note, note.trim().slice(0, 200));
    assert.equal(r.note.length, 200);
  });

  test("non-string note becomes empty string", () => {
    assert.equal(sanitizeReport(input({ note: 42 }), OPTS).note, "");
    assert.equal(sanitizeReport(input({ note: undefined }), OPTS).note, "");
  });

  test("invalid videoId, direction or score are rejected", () => {
    assert.equal(sanitizeReport(input({ videoId: "dQw4w9WgXc" }), OPTS), null);
    assert.equal(sanitizeReport(input({ videoId: "dQw4w9WgXcQQ" }), OPTS), null);
    assert.equal(sanitizeReport(input({ videoId: "dQw4w9WgX$Q" }), OPTS), null);
    assert.equal(sanitizeReport(input({ videoId: 12345678901 }), OPTS), null);
    assert.equal(sanitizeReport(input({ direction: "x" }), OPTS), null);
    assert.equal(sanitizeReport(withSnapshot({ score: "72" }), OPTS), null);
    assert.equal(sanitizeReport(withSnapshot({ score: NaN }), OPTS), null);
    assert.equal(sanitizeReport(withSnapshot({ score: Infinity }), OPTS), null);
    assert.equal(sanitizeReport(input({ snapshot: null }), OPTS), null);
    assert.equal(sanitizeReport(input({ snapshot: "x" }), OPTS), null);
    assert.equal(sanitizeReport(null, OPTS), null);
  });

  test("too_low is accepted", () => {
    assert.equal(sanitizeReport(input({ direction: "too_low" }), OPTS).direction, "too_low");
  });

  test("details keeps whitelisted keys untouched and drops others", () => {
    const r = sanitizeReport(
      withSnapshot({
        details: {
          durationSec: 3600,
          factors: { a: 1.25 },
          sponsorSummary: { total: 1 },
          dearrow: { title: "x" },
          unknownKey: 1,
        },
      }),
      OPTS,
    );
    assert.equal(r.details.durationSec, 3600);
    assert.deepEqual(r.details.factors, { a: 1.25 });
    assert.ok(!("sponsorSummary" in r.details));
    assert.ok(!("dearrow" in r.details));
    assert.ok(!("unknownKey" in r.details));
  });

  test("details over 16 KB is rejected", () => {
    const r = sanitizeReport(withSnapshot({ details: { heatmap: "x".repeat(17000) } }), OPTS);
    assert.equal(r, null);
  });

  test("dropped keys do not count toward the 16 KB limit", () => {
    const r = sanitizeReport(withSnapshot({ details: { sponsorSummary: "x".repeat(17000), durationSec: 1 } }), OPTS);
    assert.ok(r);
    assert.deepEqual(r.details, { durationSec: 1 });
  });

  test("cyclic or BigInt details returns null without throwing", () => {
    const cyclic = { factors: {} };
    cyclic.factors.self = cyclic;
    assert.doesNotThrow(() => sanitizeReport(withSnapshot({ details: cyclic }), OPTS));
    assert.equal(sanitizeReport(withSnapshot({ details: cyclic }), OPTS), null);
    assert.equal(sanitizeReport(withSnapshot({ details: { durationSec: 10n } }), OPTS), null);
  });

  test("missing details becomes empty object", () => {
    const r = sanitizeReport(withSnapshot({ details: undefined }), OPTS);
    assert.deepEqual(r.details, {});
  });

  test("score and confidence are clamped; text is truncated", () => {
    assert.equal(sanitizeReport(withSnapshot({ score: 150 }), OPTS).score, 100);
    assert.equal(sanitizeReport(withSnapshot({ score: -5 }), OPTS).score, 0);
    assert.equal(sanitizeReport(withSnapshot({ confidence: 150 }), OPTS).confidence, 100);
    assert.equal(sanitizeReport(withSnapshot({ confidence: -1 }), OPTS).confidence, 0);
    assert.equal(sanitizeReport(withSnapshot({ confidence: "x" }), OPTS).confidence, null);
    assert.equal(sanitizeReport(withSnapshot({ title: "t".repeat(400) }), OPTS).title.length, 300);
    assert.equal(sanitizeReport(withSnapshot({ channelTitle: "c".repeat(200) }), OPTS).channelTitle.length, 120);
    assert.equal(sanitizeReport(withSnapshot({ channelId: "U".repeat(200) }), OPTS).channelId.length, 120);
    assert.equal(sanitizeReport(withSnapshot({ title: undefined }), OPTS).title, "");
  });

  test("tier and confidenceTier normalization", () => {
    assert.equal(sanitizeReport(withSnapshot({ tier: "purple" }), OPTS).tier, "gray");
    for (const t of ["green", "yellow", "orange", "red", "gray"]) {
      assert.equal(sanitizeReport(withSnapshot({ tier: t }), OPTS).tier, t);
    }
    assert.equal(sanitizeReport(withSnapshot({ confidenceTier: 5 }), OPTS).confidenceTier, null);
    assert.equal(sanitizeReport(withSnapshot({ confidenceTier: "x".repeat(30) }), OPTS).confidenceTier.length, 16);
  });
});

describe("upsertReport / removeReport", () => {
  test("same-direction upsert keeps createdAt and snapshot, updates note and updatedAt", () => {
    const first = sanitizeReport(input({ note: "" }), OPTS);
    const later = new Date("2026-12-19T11:00:00.000Z");
    const second = sanitizeReport(
      { ...withSnapshot({ score: 10 }), note: "intro 4 dk boş" },
      { now: later, extVersion: "0.7.1" },
    );
    const next = upsertReport([first], second);
    assert.equal(next.length, 1);
    assert.equal(next[0].createdAt, first.createdAt);
    assert.equal(next[0].score, 72);
    assert.equal(next[0].note, "intro 4 dk boş");
    assert.equal(next[0].updatedAt, later.toISOString());
  });

  test("different-direction upsert fully replaces", () => {
    const first = sanitizeReport(input(), OPTS);
    const later = new Date("2026-12-19T11:00:00.000Z");
    const second = sanitizeReport(
      { ...withSnapshot({ score: 10 }), direction: "too_low" },
      { now: later, extVersion: "0.7.1" },
    );
    const next = upsertReport([first], second);
    assert.equal(next.length, 1);
    assert.equal(next[0].direction, "too_low");
    assert.equal(next[0].score, 10);
    assert.equal(next[0].createdAt, later.toISOString());
  });

  test("cap: 500 items + a new one keeps 500, drops oldest createdAt even if recently edited", () => {
    const items = [];
    for (let i = 0; i < 500; i++) {
      const created = new Date(Date.UTC(2026, 0, 1) + i * 60000).toISOString();
      items.push(report(vid(i), created));
    }
    // oldest has a recent note edit
    items[0] = { ...items[0], note: "edited", updatedAt: "2026-12-18T00:00:00.000Z" };
    const fresh = report("newVideo_01", "2026-12-19T00:00:00.000Z");
    const next = upsertReport(items, fresh);
    assert.equal(next.length, 500);
    assert.ok(next.some((r) => r.videoId === "newVideo_01"));
    assert.ok(!next.some((r) => r.videoId === vid(0)));
  });

  test("result is sorted by createdAt descending", () => {
    const a = report("aaaaaaaaaaa", "2026-12-01T00:00:00.000Z");
    const b = report("bbbbbbbbbbb", "2026-12-03T00:00:00.000Z");
    const c = report("ccccccccccc", "2026-12-02T00:00:00.000Z");
    const next = upsertReport([a, b], c);
    assert.deepEqual(next.map((r) => r.videoId), ["bbbbbbbbbbb", "ccccccccccc", "aaaaaaaaaaa"]);
  });

  test("upsert does not mutate input; removeReport works", () => {
    const a = report("aaaaaaaaaaa", "2026-12-01T00:00:00.000Z");
    const b = report("bbbbbbbbbbb", "2026-12-02T00:00:00.000Z");
    const items = [a];
    const snapshot = structuredClone(items);
    const next = upsertReport(items, b);
    assert.deepEqual(items, snapshot);
    assert.notEqual(next, items);
    const sameDir = upsertReport(items, { ...a, note: "n", updatedAt: "2026-12-05T00:00:00.000Z" });
    assert.deepEqual(items, snapshot);
    assert.equal(sameDir[0].note, "n");

    const removed = removeReport(next, "aaaaaaaaaaa");
    assert.deepEqual(removed.map((r) => r.videoId), ["bbbbbbbbbbb"]);
    assert.equal(next.length, 2);
  });
});

describe("buildReportRows", () => {
  test("descending order, labels, url", () => {
    const a = report("aaaaaaaaaaa", "2026-12-01T00:00:00.000Z", { direction: "too_low", note: "n" });
    const b = report("bbbbbbbbbbb", "2026-12-03T00:00:00.000Z", { title: "" });
    const rows = buildReportRows([a, b]);
    assert.deepEqual(rows.map((r) => r.videoId), ["bbbbbbbbbbb", "aaaaaaaaaaa"]);
    assert.equal(rows[0].title, "bbbbbbbbbbb");
    assert.equal(rows[0].directionLabel, "Skor yüksek");
    assert.equal(rows[1].directionLabel, "Skor düşük");
    assert.equal(rows[1].url, "https://www.youtube.com/watch?v=aaaaaaaaaaa");
    assert.equal(rows[1].title, "t-aaaaaaaaaaa");
    assert.equal(rows[1].channel, "ch-aaaaaaaaaaa");
    assert.equal(rows[1].score, 50);
    assert.equal(rows[1].tier, "yellow");
    assert.equal(rows[1].direction, "too_low");
    assert.equal(rows[1].note, "n");
    assert.equal(rows[1].dateText, new Date(a.createdAt).toLocaleDateString("tr-TR"));
  });

  test("empty input gives empty rows", () => {
    assert.deepEqual(buildReportRows([]), []);
  });
});

describe("buildExport / exportFileName", () => {
  test("export has exactly 4 keys and no settings", () => {
    const items = [
      report("aaaaaaaaaaa", "2026-12-01T00:00:00.000Z"),
      report("bbbbbbbbbbb", "2026-12-02T00:00:00.000Z"),
      report("ccccccccccc", "2026-12-03T00:00:00.000Z"),
    ];
    const out = buildExport(items, OPTS);
    assert.deepEqual(Object.keys(out).sort(), ["_exportedAt", "count", "extVersion", "reports"]);
    assert.equal(out.count, 3);
    assert.equal(out._exportedAt, NOW.toISOString());
    assert.equal(out.extVersion, "0.7.1");
    assert.deepEqual(out.reports, items);
    assert.notEqual(out.reports, items);
    assert.ok(!JSON.stringify(out).includes("apiKey"));
  });

  test("file name format", () => {
    assert.equal(
      exportFileName(new Date("2026-12-19T10:20:30.456Z")),
      "youtubeQS-score-reports-2026-12-19T10-20-30.json",
    );
  });
});
