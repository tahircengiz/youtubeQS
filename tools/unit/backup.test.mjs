import { describe, test } from "node:test";
import assert from "node:assert/strict";
import {
  BACKUP_FORMAT,
  BACKUP_VERSION,
  MAX_BACKUP_BYTES,
  buildBackup,
  backupFileName,
  parseBackup,
  restoreReports,
  restoreTimeSaved,
  confirmMessage,
  applyBackup,
} from "../../extension/src/options/backup.js";
import { DEFAULT_SETTINGS } from "../../extension/src/shared/constants.js";
import { sanitizeReport } from "../../extension/src/shared/score-reports.js";

const UC1 = "UCaaaaaaaaaaaaaaaaaaaaaa";
const UC2 = "UCbbbbbbbbbbbbbbbbbbbbbb";

function settings(overrides = {}) {
  return {
    ...DEFAULT_SETTINGS,
    apiKey: "KEY-current",
    hideBelowScore: 33,
    blockedChannels: [UC1],
    favoriteChannels: [UC2],
    ...overrides,
  };
}

function report(videoId, createdAt, updatedAt = createdAt, extra = {}) {
  const r = sanitizeReport({
    videoId,
    direction: "too_high",
    note: "not",
    snapshot: {
      score: 72, tier: "green", title: "Başlık", channelId: UC1, channelTitle: "Kanal",
      confidence: 61, confidenceTier: "medium", details: { factors: { engagement: 50 } },
    },
  }, { now: new Date(createdAt), extVersion: "0.8.0" });
  return { ...r, updatedAt, ...extra };
}

const REPORTS = { v: 1, items: [report("aaaaaaaaaaa", "2026-12-10T10:00:00.000Z", "2026-12-11T09:00:00.000Z"), report("bbbbbbbbbbb", "2026-12-01T10:00:00.000Z")] };
const TIME_SAVED = { sponsorSec: 120.5, sponsorCount: 3, valleySec: 30, valleyCount: 1, byMonth: { "2026-12": { sponsorSec: 120.5, valleySec: 30 } } };
const NOW = new Date("2026-12-19T15:00:00.000Z");

function exported(includeApiKey = true) {
  return JSON.parse(JSON.stringify(buildBackup({
    settings: settings(),
    channelLists: { blockedChannels: [UC1], favoriteChannels: [UC2] },
    scoreReports: REPORTS,
    timeSaved: TIME_SAVED,
    includeApiKey,
    now: NOW,
  })));
}

describe("buildBackup", () => {
  test("v2 shape, lists only in channelLists", () => {
    const b = exported();
    assert.equal(b._format, BACKUP_FORMAT);
    assert.equal(b._format, "youtubeQS-settings");
    assert.equal(b._version, BACKUP_VERSION);
    assert.equal(b._version, 2);
    assert.equal(b._exportedAt, NOW.toISOString());
    assert.equal("blockedChannels" in b.settings, false);
    assert.equal("favoriteChannels" in b.settings, false);
    assert.deepEqual(b.channelLists, { blockedChannels: [UC1], favoriteChannels: [UC2] });
    assert.deepEqual(b.scoreReports, REPORTS);
    assert.deepEqual(b.timeSaved, TIME_SAVED);
    assert.equal(b.settings.apiKey, "KEY-current");
  });

  test("apiKey left out when not included", () => {
    assert.equal("apiKey" in exported(false).settings, false);
  });

  test("file name and size limit", () => {
    assert.equal(backupFileName(NOW), "youtubeQS-backup-2026-12-19T15-00-00.json");
    assert.equal(MAX_BACKUP_BYTES, 20 * 1024 * 1024);
  });
});

describe("parseBackup v2", () => {
  test("round trip restores every section, report stamps kept", () => {
    const p = parseBackup(exported(), { ...DEFAULT_SETTINGS, apiKey: "" });
    assert.equal(p.version, 2);
    assert.equal(p.settings.hideBelowScore, 33);
    assert.equal(p.settings.apiKey, "KEY-current");
    assert.deepEqual(p.channelLists, { blockedChannels: [UC1], favoriteChannels: [UC2] });
    assert.deepEqual(p.scoreReports, REPORTS);
    assert.deepEqual(p.timeSaved, TIME_SAVED);
    assert.deepEqual(p.skipped, []);
  });

  test("settings carrying lists are ignored for lists", () => {
    const b = exported();
    b.settings.blockedChannels = ["UCzzzzzzzzzzzzzzzzzzzzzz"];
    const p = parseBackup(b, settings());
    assert.deepEqual(p.channelLists.blockedChannels, [UC1]);
    assert.equal("blockedChannels" in p.settings, false);
  });

  test("absent sections are not touched", () => {
    const b = exported();
    delete b.scoreReports;
    delete b.timeSaved;
    delete b.channelLists;
    const p = parseBackup(b, settings());
    assert.equal(p.scoreReports, undefined);
    assert.equal(p.timeSaved, undefined);
    assert.equal(p.channelLists, undefined);
    assert.ok(p.settings);
  });

  test("a list name missing from channelLists becomes empty (section replaces)", () => {
    const b = exported();
    b.channelLists = { blockedChannels: [UC1] };
    const p = parseBackup(b, settings());
    assert.deepEqual(p.channelLists, { blockedChannels: [UC1], favoriteChannels: [] });
  });

  test("__proto__ and unknown keys in channelLists are ignored", () => {
    const text = `{"_format":"youtubeQS-settings","_version":2,"channelLists":{"__proto__":{"polluted":true},"evil":["x"],"blockedChannels":["${UC1}"]}}`;
    const p = parseBackup(JSON.parse(text), settings());
    assert.deepEqual(p.channelLists, { blockedChannels: [UC1], favoriteChannels: [] });
    assert.equal({}.polluted, undefined);
    assert.equal(Object.prototype.polluted, undefined);
  });

  test("broken scoreReports section is skipped, settings still applied", () => {
    const b = exported();
    b.scoreReports = "nope";
    const p = parseBackup(b, settings());
    assert.equal(p.scoreReports, undefined);
    assert.deepEqual(p.skipped, ["scoreReports"]);
    assert.equal(p.settings.hideBelowScore, 33);
  });

  test("apiKeyChanges", () => {
    assert.equal(parseBackup(exported(), settings({ apiKey: "KEY-current" })).apiKeyChanges, false);
    assert.equal(parseBackup(exported(), settings({ apiKey: "KEY-other" })).apiKeyChanges, true);
    assert.equal(parseBackup(exported(false), settings({ apiKey: "KEY-other" })).apiKeyChanges, false);
  });

  test("absent apiKey keeps the current key", () => {
    assert.equal(parseBackup(exported(false), settings({ apiKey: "KEY-mine" })).settings.apiKey, "KEY-mine");
  });
});

describe("parseBackup v1 (today's behaviour)", () => {
  test("settings and the lists inside settings, nothing else", () => {
    const v1 = { _format: "youtubeQS-settings", _version: 1, settings: settings({ hideBelowScore: 44 }) };
    const p = parseBackup(v1, { ...DEFAULT_SETTINGS });
    assert.equal(p.version, 1);
    assert.equal(p.settings.hideBelowScore, 44);
    assert.deepEqual(p.channelLists, { blockedChannels: [UC1], favoriteChannels: [UC2] });
    assert.equal(p.scoreReports, undefined);
    assert.equal(p.timeSaved, undefined);
  });

  test("missing settings is an error", () => {
    assert.throws(() => parseBackup({ _format: "youtubeQS-settings", _version: 1 }, {}), /settings/);
  });
});

describe("parseBackup rejects", () => {
  test("bad format", () => {
    assert.throws(() => parseBackup({ _format: "x", _version: 2 }, {}), /Geçersiz dosya/);
    assert.throws(() => parseBackup(null, {}), /Geçersiz dosya/);
  });
  test("unsupported version", () => {
    assert.throws(() => parseBackup({ _format: "youtubeQS-settings", _version: 3 }, {}), /Desteklenmeyen versiyon: 3/);
    assert.throws(() => parseBackup({ _format: "youtubeQS-settings", _version: "2" }, {}), /Desteklenmeyen versiyon/);
  });
});

describe("restoreReports", () => {
  test("keeps stamps and extVersion", () => {
    assert.deepEqual(restoreReports(REPORTS), REPORTS);
  });
  test("drops items with bad stamps or bad ids, dedupes, sorts, caps", () => {
    const items = [
      report("ccccccccccc", "2026-12-05T00:00:00.000Z"),
      { ...report("ddddddddddd", "2026-12-06T00:00:00.000Z"), createdAt: "yesterday" },
      { ...report("eeeeeeeeeee", "2026-12-07T00:00:00.000Z"), videoId: "bad" },
      report("aaaaaaaaaaa", "2026-12-08T00:00:00.000Z"),
      report("aaaaaaaaaaa", "2026-12-02T00:00:00.000Z"),
    ];
    const out = restoreReports({ v: 1, items });
    assert.deepEqual(out.items.map((r) => r.videoId), ["aaaaaaaaaaa", "ccccccccccc"]);
    assert.equal(out.items[0].createdAt, "2026-12-08T00:00:00.000Z");
  });
  test("caps at 500", () => {
    const items = [];
    for (let i = 0; i < 520; i++) {
      const id = ("v" + String(i).padStart(10, "0")).slice(0, 11);
      items.push(report(id, new Date(Date.UTC(2026, 0, 1, 0, i)).toISOString()));
    }
    assert.equal(restoreReports({ v: 1, items }).items.length, 500);
  });
  test("drops items whose updatedAt is before createdAt", () => {
    const items = [
      report("aaaaaaaaaaa", "2026-12-10T10:00:00.000Z", "2026-12-09T10:00:00.000Z"),
      report("bbbbbbbbbbb", "2026-12-10T10:00:00.000Z", "2026-12-10T10:00:00.000Z"),
    ];
    assert.deepEqual(restoreReports({ v: 1, items }, NOW).items.map((r) => r.videoId), ["bbbbbbbbbbb"]);
  });
  test("drops items stamped more than a day after now, keeps small clock skew", () => {
    const items = [
      report("aaaaaaaaaaa", "2027-06-01T00:00:00.000Z"),
      report("bbbbbbbbbbb", "2026-12-10T10:00:00.000Z", "2026-12-21T15:00:00.001Z"),
      report("ccccccccccc", "2026-12-19T20:00:00.000Z", "2026-12-20T14:59:59.000Z"),
    ];
    assert.deepEqual(restoreReports({ v: 1, items }, NOW).items.map((r) => r.videoId), ["ccccccccccc"]);
  });
  test("expanded-year stamps (+YYYYYY) are compared by time, not as text", () => {
    const far = new Date(Date.UTC(10000, 0, 1)).toISOString();
    const items = [
      report("aaaaaaaaaaa", far, far),
      report("ccccccccccc", far, "2026-12-10T10:00:00.000Z"), // updated before created
      report("bbbbbbbbbbb", "2026-12-10T10:00:00.000Z"),
    ];
    assert.deepEqual(restoreReports({ v: 1, items }, NOW).items.map((r) => r.videoId), ["bbbbbbbbbbb"]);
  });
  test("negative-year stamps sort by time", () => {
    const y = (n) => { const d = new Date(Date.UTC(2000, 0, 1)); d.setUTCFullYear(n); return d.toISOString(); };
    const items = [report("aaaaaaaaaaa", y(-100)), report("bbbbbbbbbbb", y(-1))];
    assert.deepEqual(restoreReports({ v: 1, items }, NOW).items.map((r) => r.videoId), ["bbbbbbbbbbb", "aaaaaaaaaaa"]);
  });
  test("parseBackup counts date-dropped reports", () => {
    const b = exported();
    b.scoreReports = { v: 1, items: [...REPORTS.items, report("ccccccccccc", "2030-01-01T00:00:00.000Z")] };
    const p = parseBackup(b, settings(), NOW);
    assert.equal(p.scoreReports.items.length, 2);
    assert.equal(p.droppedReports, 1);
  });
  test("non-object is null", () => {
    assert.equal(restoreReports("x"), null);
    assert.equal(restoreReports({ v: 1, items: "x" }), null);
  });
});

describe("restoreTimeSaved", () => {
  test("normalizes and keeps the newest 24 months", () => {
    const byMonth = {};
    for (let i = 0; i < 30; i++) {
      const d = new Date(Date.UTC(2024, i, 1));
      byMonth[`${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`] = { sponsorSec: i, valleySec: 0 };
    }
    const out = restoreTimeSaved({ sponsorSec: 5, byMonth });
    const keys = Object.keys(out.byMonth).sort();
    assert.equal(keys.length, 24);
    assert.equal(keys[0], "2024-07");
    assert.equal(keys[23], "2026-06");
    assert.equal(out.sponsorSec, 5);
  });
  test("non-object is null", () => {
    assert.equal(restoreTimeSaved(null), null);
    assert.equal(restoreTimeSaved([1]), null);
  });
});

describe("confirmMessage", () => {
  test("mentions the api key only when it changes", () => {
    const base = "Bu dosya mevcut ayarların, kanal listelerinin, itirazların ve istatistiğin yerine geçecek.";
    assert.equal(confirmMessage({ apiKeyChanges: false }), base);
    assert.equal(confirmMessage({ apiKeyChanges: true }), base + " API anahtarı da değişecek.");
  });
});

// --- STATUS "Açık iş" yedek P2'leri ---

describe("confirmMessage v1", () => {
  test("a v1 file names only settings and the lists it carries", () => {
    const msg = confirmMessage({ version: 1, apiKeyChanges: false });
    assert.match(msg, /ayarların/);
    assert.doesNotMatch(msg, /itiraz|istatistik/);
    assert.match(confirmMessage({ version: 1, apiKeyChanges: true }), /API anahtarı da değişecek\.$/);
  });
});

describe("dropped report count", () => {
  test("parseBackup counts reports it did not restore", () => {
    const data = exported();
    data.scoreReports.items.push({ ...REPORTS.items[0], videoId: "bad" });
    data.scoreReports.items.push(REPORTS.items[1]); // duplicate videoId
    assert.equal(parseBackup(data, settings()).droppedReports, 2);
    assert.equal(parseBackup(exported(), settings()).droppedReports, 0);
  });
});

describe("extVersion length", () => {
  test("a long extVersion is cut to 32 characters", () => {
    const items = [report("aaaaaaaaaaa", "2026-12-08T00:00:00.000Z", undefined, { extVersion: "9".repeat(5000) })];
    assert.equal(restoreReports({ v: 1, items }).items[0].extVersion.length, 32);
  });
});

describe("applyBackup", () => {
  const parsed = () => parseBackup(exported(), settings());
  function io(failAt) {
    const calls = [];
    const step = (name) => async (value) => {
      if (name === failAt) throw new Error("QUOTA_BYTES quota exceeded");
      calls.push([name, value]);
    };
    return { calls, saveSettings: step("settings"), saveChannelLists: step("channelLists"), setLocal: step("local") };
  }
  test("writes every section in order and lists them", async () => {
    const fake = io();
    const written = await applyBackup(parsed(), fake);
    assert.deepEqual(written, ["settings", "channelLists", "scoreReports", "timeSaved"]);
    assert.deepEqual(fake.calls.map((c) => c[0]), ["settings", "channelLists", "local"]);
    assert.deepEqual(Object.keys(fake.calls[2][1]).sort(), ["yqs_score_reports", "yqs_time_saved"]);
  });
  test("a failure after a write says the import is partial and what was written", async () => {
    await assert.rejects(applyBackup(parsed(), io("channelLists")), (err) => {
      assert.equal(err.partial, true);
      assert.match(err.message, /QUOTA_BYTES/);
      assert.match(err.message, /yarıda kaldı/);
      assert.match(err.message, /ayarlar/);
      return true;
    });
  });
  test("a failure before any write is the plain error", async () => {
    await assert.rejects(applyBackup(parsed(), io("settings")), (err) => {
      assert.ok(!err.partial);
      assert.equal(err.message, "QUOTA_BYTES quota exceeded");
      return true;
    });
  });
});
