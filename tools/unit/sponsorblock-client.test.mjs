// Pure helpers only; fetchSponsorBlock is never called, so no network.
import { describe, test } from "node:test";
import assert from "node:assert/strict";

import {
  sponsorPenalty,
  summarizeSegments,
  unionSeconds,
  parseHashPrefixResponse,
  fetchSponsorBlock,
} from "../../extension/src/background/sponsorblock-client.js";
import { sha256HexPrefix } from "../../extension/src/background/utils.js";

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

  test("overlapping segments are merged rather than double-counted", () => {
    const segments = [
      seg(10, 70, "sponsor"),
      seg(40, 100, "selfpromo"),
      seg(20, 50, "sponsor"),
    ];
    const r = summarizeSegments({ segments, duration: 200 }, 200);
    assert.equal(r.totalSeconds, 90);
    assert.equal(r.sponsorAdSeconds, 90);
    assert.equal(r.byCategory.sponsor.seconds, 60);
    assert.equal(r.byCategory.sponsor.count, 2);
    assert.equal(r.byCategory.selfpromo.seconds, 60);
    assert.equal(r.sponsorAdPct, 90 / 200);
  });

  test("shares clamp at 1 when segments exceed reported duration", () => {
    const r = summarizeSegments({ segments: [seg(0, 120, "sponsor")], duration: 100 }, 100);
    assert.equal(r.pctOfVideo, 1);
    assert.equal(r.sponsorAdPct, 1);
  });
});

describe("unionSeconds", () => {
  test("merges overlapping, touching, nested and unsorted intervals", () => {
    assert.equal(unionSeconds([]), 0);
    assert.equal(unionSeconds([seg(50, 80, "sponsor"), seg(10, 30, "sponsor"), seg(30, 60, "sponsor")]), 70);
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

describe("hash-prefix SponsorBlock lookup", () => {
  test("parseHashPrefixResponse keeps only requested videoIDs", () => {
    const parsed = parseHashPrefixResponse([
      { videoID: "otherVid000", videoDuration: 500, segments: [{ segment: [0, 20], category: "sponsor", votes: 5 }] },
      { videoID: "targetVid01", videoDuration: 300, segments: [{ segment: [10, 40], category: "sponsor", votes: 3 }] },
    ], ["targetVid01", "missingVid2"]);
    assert.equal(parsed.targetVid01.duration, 300);
    assert.equal(parsed.targetVid01.segments.length, 1);
    assert.deepEqual(parsed.missingVid2, { segments: [], duration: null });
    assert.equal("otherVid000" in parsed, false);
  });

  test("fetchSponsorBlock queries /api/skipSegments/<4-char-sha256> without full videoID", async () => {
    const origFetch = globalThis.fetch;
    const requestedUrls = [];
    const id = "dQw4w9WgXcQ";
    const expectedPrefix = await sha256HexPrefix(id, 4);
    globalThis.fetch = async (url) => {
      requestedUrls.push(url);
      return {
        ok: true,
        status: 200,
        async json() {
          return [{ videoID: id, videoDuration: 212, segments: [{ segment: [0, 18], category: "intro", votes: 10 }] }];
        },
      };
    };
    try {
      const res = await fetchSponsorBlock([id]);
      assert.equal(requestedUrls.length, 1);
      assert.ok(requestedUrls[0].includes(`/api/skipSegments/${expectedPrefix}?`), requestedUrls[0]);
      assert.equal(requestedUrls[0].includes(id), false);
      assert.equal(res[id].segments.length, 1);
      assert.equal(res[id].duration, 212);
    } finally {
      globalThis.fetch = origFetch;
    }
  });
});
