import { describe, test } from "node:test";
import assert from "node:assert/strict";

import { computeScore, tierFor, parseDurationSeconds } from "../../extension/src/background/score-calculator.js";
import { DEFAULT_THRESHOLDS, DEFAULT_WEIGHTS } from "../../extension/src/shared/constants.js";

function approx(actual, expected, eps = 1e-9) {
  assert.ok(Math.abs(actual - expected) < eps, `expected ${expected}, got ${actual}`);
}

// likes/views = 0.04 -> engagement 70; comments/views = 0.003 -> discussion 50.
// No dislikes, no channel, no heatmap, no description: the other five factors
// are missing.
const BASE_VIDEO = Object.freeze({ viewCount: 10_000, likeCount: 400, commentCount: 30 });

// Hidden subscriber count + 2000 videos -> channelTrust 90 without touching
// Date.now(). channelPerf stays null because totalViewCount is missing.
const TRUST_CHANNEL = Object.freeze({ hiddenSubscriberCount: true, videoCount: 2000 });

function score(overrides = {}) {
  return computeScore({
    video: { ...BASE_VIDEO, ...(overrides.video || {}) },
    channel: overrides.channel ?? null,
    dislikeCount: overrides.dislikeCount ?? null,
    weights: overrides.weights ?? DEFAULT_WEIGHTS,
    clickbait: overrides.clickbait ?? null,
    sponsorSummary: overrides.sponsorSummary ?? null,
    heatmapStats: overrides.heatmapStats,
    dearrowBranding: overrides.dearrowBranding ?? null,
  });
}

// Base score 90 from channelTrust alone, so each penalty shows up as 90 - n.
function penalized(overrides = {}) {
  return score({ channel: TRUST_CHANNEL, weights: { channelTrust: 1 }, ...overrides });
}

function reasonCodes(result) {
  return result.details.penalties.reasons.map((r) => r.code);
}

describe("tierFor", () => {
  test("default thresholds are 80 / 50 / 30", () => {
    assert.deepEqual(DEFAULT_THRESHOLDS, { green: 80, yellow: 50, orange: 30 });
  });

  test("each threshold is inclusive", () => {
    const cases = [
      [100, "green"], [80, "green"],
      [79.9, "yellow"], [50, "yellow"],
      [49, "orange"], [30, "orange"],
      [29, "red"], [0, "red"],
    ];
    for (const [s, tier] of cases) assert.equal(tierFor(s, DEFAULT_THRESHOLDS), tier, `score ${s}`);
  });

  test("null or undefined score is gray", () => {
    assert.equal(tierFor(null, DEFAULT_THRESHOLDS), "gray");
    assert.equal(tierFor(undefined, DEFAULT_THRESHOLDS), "gray");
  });

  test("uses the thresholds it is given", () => {
    const custom = { green: 90, yellow: 60, orange: 40 };
    assert.equal(tierFor(85, custom), "yellow");
    assert.equal(tierFor(45, custom), "orange");
    assert.equal(tierFor(39, custom), "red");
  });
});

describe("computeScore: weight normalization", () => {
  test("default weights cover the seven factors and sum to 1", () => {
    assert.deepEqual(Object.keys(DEFAULT_WEIGHTS), [
      "engagement", "sentiment", "discussion", "channelPerf",
      "channelTrust", "replayValue", "descriptionQuality",
    ]);
    approx(Object.values(DEFAULT_WEIGHTS).reduce((a, b) => a + b, 0), 1);
  });

  test("missing factors drop out and the rest are re-normalized", () => {
    const r = score();
    assert.deepEqual(r.details.usedFactors, { engagement: 70, discussion: 50 });
    assert.deepEqual(r.details.missing, [
      "sentiment", "channelPerf", "channelTrust", "replayValue", "descriptionQuality",
    ]);
    // (70 * 0.27 + 50 * 0.10) / (0.27 + 0.10) = 64.59 -> 65
    assert.equal(r.score, 65);
  });

  test("a missing factor is not the same as a zero factor", () => {
    const weights = { engagement: 1, discussion: 1, sentiment: 1 };
    // Sentiment missing (no dislike data): (70 + 50) / 2
    assert.equal(score({ weights }).score, 60);
    // Sentiment present but 0 (likes == dislikes): (70 + 50 + 0) / 3
    const zero = score({ weights, dislikeCount: 400 });
    assert.equal(zero.details.usedFactors.sentiment, 0);
    assert.equal(zero.score, 40);
  });

  test("no usable factor returns score null", () => {
    const r = computeScore({
      video: { viewCount: 50, likeCount: 5, commentCount: 1 },
      channel: null,
      dislikeCount: null,
      weights: DEFAULT_WEIGHTS,
      clickbait: { tier: "high", score: 90 },
      sponsorSummary: null,
    });
    assert.equal(r.score, null);
    assert.equal(r.reason, "INSUFFICIENT_DATA");
    assert.equal(r.confidence, 0);
    assert.equal(r.confidenceTier, "low");
    assert.equal(r.details.penalties, null);
    assert.deepEqual(r.details.missing, Object.keys(DEFAULT_WEIGHTS));
  });
});

describe("computeScore: category weight shift", () => {
  test("music (10) moves 60% of discussion to engagement and sentiment", () => {
    const w = score({ video: { categoryId: "10" } }).details.effectiveWeights;
    approx(w.discussion, 0.10 * 0.4);
    approx(w.engagement, 0.27 + 0.06 * 0.7);
    approx(w.sentiment, 0.20 + 0.06 * 0.3);
    approx(Object.values(w).reduce((a, b) => a + b, 0), 1);
  });

  for (const categoryId of ["25", "27"]) {
    test(`news/education (${categoryId}) moves 15% of engagement to discussion`, () => {
      const w = score({ video: { categoryId } }).details.effectiveWeights;
      approx(w.engagement, 0.27 * 0.85);
      approx(w.discussion, 0.10 + 0.27 * 0.15);
      approx(w.sentiment, 0.20);
      approx(Object.values(w).reduce((a, b) => a + b, 0), 1);
    });
  }

  test("other categories keep the configured weights", () => {
    assert.deepEqual(score({ video: { categoryId: "22" } }).details.effectiveWeights, DEFAULT_WEIGHTS);
    assert.deepEqual(score().details.effectiveWeights, DEFAULT_WEIGHTS);
  });

  test("the shift changes the score in the expected direction", () => {
    // engagement 70 > discussion 50, so more engagement weight raises the score.
    assert.equal(score({ video: { categoryId: "10" } }).score, 68);
    assert.equal(score().score, 65);
    assert.equal(score({ video: { categoryId: "25" } }).score, 62);
    assert.equal(score({ video: { categoryId: "27" } }).score, 62);
  });
});

describe("computeScore: penalties", () => {
  test("no signal means no penalty", () => {
    const r = penalized();
    assert.equal(r.score, 90);
    assert.equal(r.details.penalties.penalty, 0);
    assert.deepEqual(r.details.penalties.reasons, []);
  });

  test("BOT_VIEW_SIGNAL: >100k views with interactions below 0.1%", () => {
    const r = penalized({ video: { viewCount: 200_000, likeCount: 100, commentCount: 50 } });
    assert.equal(r.score, 80);
    assert.deepEqual(reasonCodes(r), ["BOT_VIEW_SIGNAL"]);
    // Exactly 100k views is not "> 100k".
    const at = penalized({ video: { viewCount: 100_000, likeCount: 50, commentCount: 0 } });
    assert.deepEqual(reasonCodes(at), []);
    // Exactly 0.1% interaction is not "< 0.1%".
    const edge = penalized({ video: { viewCount: 200_000, likeCount: 150, commentCount: 50 } });
    assert.deepEqual(reasonCodes(edge), []);
  });

  test("clickbait tiers: high -15, medium -7, low 0", () => {
    const high = penalized({ clickbait: { tier: "high", score: 60 } });
    assert.equal(high.score, 75);
    assert.deepEqual(reasonCodes(high), ["CLICKBAIT_HIGH"]);
    const medium = penalized({ clickbait: { tier: "medium", score: 30 } });
    assert.equal(medium.score, 83);
    assert.deepEqual(reasonCodes(medium), ["CLICKBAIT_MEDIUM"]);
    const low = penalized({ clickbait: { tier: "low", score: 10 } });
    assert.equal(low.score, 90);
  });

  test("sponsor share: >=30% -8, >=15% -4, below 0", () => {
    const cases = [
      [0.30, 82, ["HEAVY_SPONSOR"]],
      [0.2999, 86, ["MODERATE_SPONSOR"]],
      [0.15, 86, ["MODERATE_SPONSOR"]],
      [0.1499, 90, []],
      [null, 90, []],
    ];
    for (const [pct, expected, codes] of cases) {
      const r = penalized({ sponsorSummary: { sponsorAdPct: pct } });
      assert.equal(r.score, expected, `sponsorAdPct ${pct}`);
      assert.deepEqual(reasonCodes(r), codes, `sponsorAdPct ${pct}`);
    }
  });

  test("DeArrow title: locked -8, >=5 votes -5, >=1 vote -2", () => {
    const cases = [
      [{ locked: true, votes: 0 }, 82, ["DEARROW_LOCKED_TITLE"]],
      [{ locked: false, votes: 5 }, 85, ["DEARROW_VOTED_TITLE"]],
      [{ locked: false, votes: 4 }, 88, ["DEARROW_LOW_VOTE_TITLE"]],
      [{ locked: false, votes: 1 }, 88, ["DEARROW_LOW_VOTE_TITLE"]],
      [{ locked: false, votes: 0 }, 90, []],
    ];
    for (const [t, expected, codes] of cases) {
      const r = penalized({ dearrowBranding: { alternativeTitle: { text: "x", ...t } } });
      assert.equal(r.score, expected, JSON.stringify(t));
      assert.deepEqual(reasonCodes(r), codes, JSON.stringify(t));
    }
    assert.equal(penalized({ dearrowBranding: { alternativeTitle: null } }).score, 90);
  });

  test("penalties stack with title penalties capped at 16", () => {
    const r = penalized({
      video: { viewCount: 200_000, likeCount: 100, commentCount: 50 },
      clickbait: { tier: "high", score: 70 },
      sponsorSummary: { sponsorAdPct: 0.4 },
      dearrowBranding: { alternativeTitle: { text: "x", locked: true, votes: 3 } },
    });
    // BOT (10) + HEAVY_SPONSOR (8) + min(16, CLICKBAIT_HIGH 15 + DEARROW_LOCKED 8) = 34
    assert.equal(r.details.penalties.penalty, 34);
    assert.deepEqual(reasonCodes(r), [
      "BOT_VIEW_SIGNAL", "CLICKBAIT_HIGH", "HEAVY_SPONSOR", "DEARROW_LOCKED_TITLE",
    ]);
    assert.equal(r.score, 56);
  });

  test("medium clickbait + DeArrow stacks up to the 16-point title cap", () => {
    const r = penalized({
      clickbait: { tier: "medium", score: 30 },
      dearrowBranding: { alternativeTitle: { text: "x", locked: true, votes: 5 } },
    });
    // 7 + 8 = 15 <= 16
    assert.equal(r.details.penalties.penalty, 15);
    assert.equal(r.score, 75);
  });
});

describe("computeScore: calibration curves", () => {
  test("fresh videos (<14d) dampen channelPerf weight only when below channel average", () => {
    const channel = { videoCount: 100, totalViewCount: 10_000_000, hiddenSubscriberCount: true }; // avg 100k
    const oneDayAgo = new Date(Date.now() - 1 * 86400_000).toISOString();
    const monthAgo = new Date(Date.now() - 30 * 86400_000).toISOString();
    const weights = { engagement: 0.5, channelPerf: 0.5 };

    // 10k views vs 100k channel avg -> ratio 0.1 (low channelPerf = 10), engagement = 70
    const freshUnder = score({
      video: { viewCount: 10_000, likeCount: 400, commentCount: null, publishedAt: oneDayAgo },
      channel,
      weights,
    });
    const oldUnder = score({
      video: { viewCount: 10_000, likeCount: 400, commentCount: null, publishedAt: monthAgo },
      channel,
      weights,
    });
    assert.ok(freshUnder.details.effectiveWeights.channelPerf < oldUnder.details.effectiveWeights.channelPerf);
    assert.ok(freshUnder.score > oldUnder.score, `fresh ${freshUnder.score} should beat old ${oldUnder.score}`);

    // Early viral video (200k views vs 100k avg -> ratio 2.0 >= 1): keeps full weight
    const freshViral = score({
      video: { viewCount: 200_000, likeCount: 8_000, commentCount: null, publishedAt: oneDayAgo },
      channel,
      weights,
    });
    assert.equal(freshViral.details.effectiveWeights.channelPerf, 0.5);
  });

  test("engagement gets a gentle volume boost above 1M views while preserving raw rate", () => {
    const atOneM = score({
      weights: { engagement: 1 },
      video: { viewCount: 1_000_000, likeCount: 20_000, commentCount: null }, // 2.0%
    });
    const atTenM = score({
      weights: { engagement: 1 },
      video: { viewCount: 10_000_000, likeCount: 200_000, commentCount: null }, // 2.0%
    });
    const atOneB = score({
      weights: { engagement: 1 },
      video: { viewCount: 1_000_000_000, likeCount: 20_000_000, commentCount: null }, // 2.0%
    });
    assert.equal(atOneM.score, 50);
    assert.equal(atTenM.details.factors.engagement.rate, 0.02);
    assert.ok(atTenM.score > atOneM.score, `10M (${atTenM.score}) > 1M (${atOneM.score})`);
    assert.ok(atOneB.score > atTenM.score, `1B (${atOneB.score}) > 10M (${atTenM.score})`);
    // Boost is capped at +45%, so 2.0% * 1.45 = 2.9% -> score 59
    assert.equal(atOneB.score, 59);
  });
});

describe("computeScore: 0-100 clamp", () => {
  test("penalties cannot push the score below 0", () => {
    const r = score({
      weights: { engagement: 1 },
      video: { viewCount: 200_000, likeCount: 100, commentCount: 50 },
      clickbait: { tier: "high", score: 70 },
      sponsorSummary: { sponsorAdPct: 0.4 },
    });
    // engagement for 0.05% like rate is 2; 2 - 33 clamps to 0.
    assert.equal(r.details.usedFactors.engagement, 2);
    assert.equal(r.details.penalties.penalty, 33);
    assert.equal(r.score, 0);
  });

  test("an out-of-range factor cannot push the score above 100", () => {
    // analyzeMarkers caps its own score at 100; this exercises the defensive
    // clamp in computeScore with a direct caller that passes a larger value.
    const r = score({ weights: { replayValue: 1 }, heatmapStats: { hasHeatmap: true, score: 150 } });
    assert.equal(r.score, 100);
  });
});

describe("computeScore: hidden likes and disabled comments", () => {
  test("null commentCount skips discussion instead of scoring 0", () => {
    const r = score({ video: { viewCount: 10_000, likeCount: 400, commentCount: null } });
    assert.equal(r.details.factors.discussion, null);
    assert.ok(r.details.missing.includes("discussion"));
    assert.equal(r.score, 70); // engagement alone, not dragged down by 0 discussion
  });

  test("null likeCount skips engagement/sentiment and does not trigger BOT_VIEW_SIGNAL", () => {
    const r = penalized({
      video: { viewCount: 500_000, likeCount: null, commentCount: 0 },
      dislikeCount: 100,
    });
    assert.equal(r.details.factors.engagement, null);
    assert.equal(r.details.factors.sentiment, null);
    assert.deepEqual(reasonCodes(r), []);
    assert.equal(r.score, 90);
  });

  test("BOT_VIEW_SIGNAL still fires when likeCount is present and commentCount is null", () => {
    const r = penalized({ video: { viewCount: 200_000, likeCount: 50, commentCount: null } });
    assert.deepEqual(reasonCodes(r), ["BOT_VIEW_SIGNAL"]);
    assert.equal(r.score, 80);
  });
});

describe("parseDurationSeconds", () => {
  test("parses seconds, minutes, hours and multi-day ISO durations", () => {
    assert.equal(parseDurationSeconds("PT45S"), 45);
    assert.equal(parseDurationSeconds("PT12M34S"), 12 * 60 + 34);
    assert.equal(parseDurationSeconds("PT1H2M3S"), 3600 + 120 + 3);
    assert.equal(parseDurationSeconds("P1DT2H30M15S"), 86400 + 7200 + 1800 + 15);
    assert.equal(parseDurationSeconds("P2D"), 2 * 86400);
    assert.equal(parseDurationSeconds("PT"), null);
    assert.equal(parseDurationSeconds("invalid"), null);
    assert.equal(parseDurationSeconds(null), null);
  });
});
