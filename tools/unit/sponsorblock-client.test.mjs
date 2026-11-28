// Pure helpers only; fetchSponsorBlock is never called, so no network.
import { describe, test } from "node:test";
import assert from "node:assert/strict";

import { sponsorPenalty, summarizeSegments } from "../../extension/src/background/sponsorblock-client.js";

const seg = (start, end, category) => ({ start, end, category, votes: 0 });

describe("summarizeSegments", () => {
  test("no data returns null", () => {
    assert.equal(summarizeSegments(null, 600), null);
    assert.equal(summarizeSegments({}, 600), null);
  });

  test("totals, sponsor share and per-category counts", () => {
    const segments = [seg(0, 30, "sponsor"), seg(100, 110, "selfpromo"), seg(200, 215, "intro"), seg(300, 320, "sponsor")];
    const r = summarizeSegments({ segments, duration: 999 }, 600);
    assert.equal(r.totalSeconds, 75);
    // sponsor + selfpromo only
    assert.equal(r.sponsorAdSeconds, 60);
    // the caller's duration wins over the SponsorBlock one
    assert.equal(r.durationSeconds, 600);
    assert.equal(r.pctOfVideo, 75 / 600);
    assert.equal(r.sponsorAdPct, 0.1);
    assert.equal(r.segmentCount, 4);
    assert.deepEqual(r.byCategory, {
      sponsor: { seconds: 50, count: 2 },
      selfpromo: { seconds: 10, count: 1 },
      intro: { seconds: 15, count: 1 },
    });
    assert.equal(r.categoryLabels.sponsor, "Sponsor reklam");
    assert.equal(r.segments, segments);
  });

  test("falls back to the SponsorBlock duration", () => {
    const r = summarizeSegments({ segments: [seg(0, 30, "sponsor")], duration: 300 }, null);
    assert.equal(r.durationSeconds, 300);
    assert.equal(r.sponsorAdPct, 0.1);
  });

  test("unknown duration gives null shares", () => {
    const r = summarizeSegments({ segments: [seg(0, 30, "sponsor")], duration: null }, 0);
    assert.equal(r.durationSeconds, 0);
    assert.equal(r.pctOfVideo, null);
    assert.equal(r.sponsorAdPct, null);
  });

  test("no segments means zero share", () => {
    const r = summarizeSegments({ segments: [], duration: null }, 600);
    assert.equal(r.totalSeconds, 0);
    assert.equal(r.sponsorAdPct, 0);
    assert.equal(r.segmentCount, 0);
    assert.deepEqual(r.byCategory, {});
  });
});

describe("sponsorPenalty", () => {
  test(">= 30% costs 8, >= 15% costs 4", () => {
    const pct = (sponsorSeconds) => summarizeSegments({ segments: [seg(0, sponsorSeconds, "sponsor")] }, 600);
    assert.equal(sponsorPenalty(pct(180)), 8);
    assert.equal(sponsorPenalty(pct(179)), 4);
    assert.equal(sponsorPenalty(pct(90)), 4);
    assert.equal(sponsorPenalty(pct(89)), 0);
    assert.equal(sponsorPenalty(null), 0);
  });
});
