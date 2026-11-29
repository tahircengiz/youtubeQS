import { computeDescriptionQualityScore as _computeDescriptionQualityScore } from "./description-quality.js";
import { piecewiseLinear } from "./utils.js";

function clamp(x, min, max) {
  if (isNaN(x)) return min;
  return Math.max(min, Math.min(max, x));
}

export function parseDurationSeconds(iso) {
  if (!iso || typeof iso !== "string") return null;
  const m = iso.match(/^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/);
  if (!m || (!m[1] && !m[2] && !m[3] && !m[4])) return null;
  return (parseInt(m[1] || 0, 10) * 86400)
       + (parseInt(m[2] || 0, 10) * 3600)
       + (parseInt(m[3] || 0, 10) * 60)
       + parseInt(m[4] || 0, 10);
}

const MUSIC_CATEGORY_ID = "10";
const NEWS_CATEGORY_ID = "25";
const EDU_CATEGORY_ID = "27";
const PEOPLE_BLOGS_CATEGORY_ID = "22";

function categoryAdjustedWeights(weights, categoryId) {
  const w = { ...weights };
  if (categoryId === MUSIC_CATEGORY_ID) {
    const moved = w.discussion * 0.6;
    w.discussion -= moved;
    w.engagement += moved * 0.7;
    w.sentiment += moved * 0.3;
  } else if (categoryId === NEWS_CATEGORY_ID || categoryId === EDU_CATEGORY_ID) {
    const moved = w.engagement * 0.15;
    w.engagement -= moved;
    w.discussion += moved;
  }
  return w;
}

function computeEngagementScore(video) {
  if (video.viewCount < 100 || video.likeCount === null || video.likeCount === undefined) return null;
  const rate = video.likeCount / video.viewCount;
  // Viral/classic videos (>1M views) reach broad non-subscriber audiences whose
  // like/view ratio naturally compresses; gently compensate above 1M views while
  // keeping the raw `rate` untouched for UI display.
  const volumeBoost = video.viewCount > 1_000_000
    ? 1 + Math.min(0.45, 0.18 * Math.log10(video.viewCount / 1_000_000))
    : 1;
  const score = piecewiseLinear(rate * volumeBoost, [
    [0, 0],
    [0.005, 20],
    [0.02, 50],
    [0.04, 70],
    [0.07, 85],
    [0.10, 95],
    [0.20, 100],
  ]);
  return { rate, score };
}

function computeSentimentScore(video, dislikeCount) {
  if (dislikeCount === null || dislikeCount === undefined) return null;
  if (video.likeCount === null || video.likeCount === undefined) return null;
  const total = video.likeCount + dislikeCount;
  if (total < 10) return null;
  const ratio = video.likeCount / total;
  const score = piecewiseLinear(ratio, [
    [0, 0],
    [0.50, 0],
    [0.80, 40],
    [0.90, 65],
    [0.95, 85],
    [0.98, 95],
    [1.00, 100],
  ]);
  return { ratio, score };
}

function computeDiscussionScore(video) {
  if (video.viewCount < 100 || video.commentCount === null || video.commentCount === undefined) return null;
  const rate = video.commentCount / video.viewCount;
  const score = piecewiseLinear(rate, [
    [0, 0],
    [0.0005, 20],
    [0.003, 50],
    [0.005, 70],
    [0.01, 85],
    [0.02, 95],
    [0.05, 100],
  ]);
  return { rate, score };
}

function computeChannelPerfScore(video, channel) {
  if (!channel || !channel.videoCount || channel.videoCount < 3) return null;
  if (!channel.totalViewCount) return null;
  const channelAvg = channel.totalViewCount / channel.videoCount;
  if (channelAvg <= 0) return null;
  const ratio = video.viewCount / channelAvg;
  const score = piecewiseLinear(ratio, [
    [0, 0],
    [0.2, 20],
    [0.5, 40],
    [1.0, 60],
    [2.0, 75],
    [5.0, 90],
    [10.0, 95],
    [50.0, 100],
  ]);
  return { ratio, channelAvg, score };
}

function computeDescriptionScore(stats) {
  if (!stats || !stats.hasDescription) return null;
  // Defer the actual math to the dedicated module to keep this file focused
  // on cross-factor orchestration. Imported below.
  const result = _computeDescriptionQualityScore(stats);
  return result;
}

function computeReplayValueScore(heatmapStats) {
  if (!heatmapStats || !heatmapStats.hasHeatmap) return null;
  const s = heatmapStats.score;
  if (s === null || s === undefined || !Number.isFinite(s)) return null;
  return {
    score: s,
    stdDev: heatmapStats.stdDev,
    peakCount: heatmapStats.peakCount,
    bucketCount: heatmapStats.bucketCount,
  };
}

function computeChannelTrustScore(channel) {
  if (!channel) return null;
  if (channel.hiddenSubscriberCount) {
    if (!channel.videoCount) return null;
    const score = piecewiseLinear(channel.videoCount, [
      [0, 10], [10, 35], [50, 55], [200, 70], [500, 80], [2000, 90],
    ]);
    return { subscriberCount: null, channelAgeYears: null, score, hiddenSubs: true };
  }
  const subs = channel.subscriberCount || 0;
  const ageYears = channel.publishedAt
    ? Math.max(0.05, (Date.now() - new Date(channel.publishedAt).getTime()) / (365.25 * 86400000))
    : 1;
  const trustScalar = Math.log10(Math.max(1, subs * Math.max(0.1, ageYears)));
  const score = piecewiseLinear(trustScalar, [
    [0, 5],
    [2, 25],
    [3.5, 45],
    [5, 65],
    [6.5, 80],
    [8, 92],
    [10, 100],
  ]);
  return { subscriberCount: subs, channelAgeYears: ageYears, trustScalar, score };
}

function computeConfidence(video, channel, heatmapStats) {
  const ageDays = video.publishedAt
    ? Math.max(0, (Date.now() - new Date(video.publishedAt).getTime()) / 86400000)
    : null;
  const viewScore = piecewiseLinear(Math.log10(Math.max(1, video.viewCount)), [
    [2, 10],
    [3, 30],
    [4, 55],
    [5, 75],
    [6, 90],
    [7, 98],
  ]);
  const ageScore = ageDays === null ? 50 : piecewiseLinear(ageDays, [
    [0, 25],
    [0.25, 40],
    [1, 65],
    [3, 80],
    [7, 92],
    [30, 100],
  ]);
  const channelKnown = channel && channel.videoCount >= 3 ? 1.0 : 0.85;
  // YouTube only ships Most Replayed for videos it considers established —
  // its presence is itself a weak confidence signal on top of view/age.
  const heatmapBoost = heatmapStats && heatmapStats.hasHeatmap ? 5 : 0;
  const raw = (viewScore * 0.55 + ageScore * 0.45) * channelKnown + heatmapBoost;
  const confidence = Math.round(clamp(raw, 0, 100));
  let tier;
  if (confidence >= 70) tier = "high";
  else if (confidence >= 40) tier = "medium";
  else tier = "low";
  return { confidence, tier, viewScore: Math.round(viewScore), ageScore: Math.round(ageScore), ageDays };
}

// Cap combined title penalties (heuristic clickbait + DeArrow alternative title)
// so a clickbaity title isn't double-punished by up to -23 points on top of other
// signals while still allowing strong single or combined title warnings.
const MAX_TITLE_PENALTY = 16;

function computePenalties(video, clickbait, sponsorSummary, dearrowBranding) {
  const reasons = [];
  let penalty = 0;
  let titlePenalty = 0;

  // Skip BOT_VIEW_SIGNAL when likes are hidden (null): missing like counts
  // would make interactions look artificially close to zero on legitimate videos.
  if (video.likeCount !== null && video.likeCount !== undefined) {
    const interactions = video.likeCount + (video.commentCount ?? 0);
    if (video.viewCount > 100000 && interactions / video.viewCount < 0.001) {
      penalty += 10;
      reasons.push({ code: "BOT_VIEW_SIGNAL", note: "Yüksek view ama çok düşük etkileşim" });
    }
  }

  if (clickbait) {
    if (clickbait.tier === "high") {
      titlePenalty += 15;
      reasons.push({ code: "CLICKBAIT_HIGH", note: `Yüksek clickbait riski (${clickbait.score}/100)` });
    } else if (clickbait.tier === "medium") {
      titlePenalty += 7;
      reasons.push({ code: "CLICKBAIT_MEDIUM", note: `Orta clickbait riski (${clickbait.score}/100)` });
    }
  }

  if (sponsorSummary) {
    const pct = sponsorSummary.sponsorAdPct;
    if (pct >= 0.30) {
      penalty += 8;
      reasons.push({ code: "HEAVY_SPONSOR", note: `Sponsor/reklam video'nun %${Math.round(pct * 100)}'i` });
    } else if (pct >= 0.15) {
      penalty += 4;
      reasons.push({ code: "MODERATE_SPONSOR", note: `Sponsor/reklam video'nun %${Math.round(pct * 100)}'i` });
    }
  }

  // DeArrow community-voted alternative title = strong external signal that
  // the original title is misleading or clickbait. Combines with the heuristic
  // clickbait penalty up to MAX_TITLE_PENALTY.
  if (dearrowBranding && dearrowBranding.alternativeTitle) {
    const t = dearrowBranding.alternativeTitle;
    if (t.locked) {
      titlePenalty += 8;
      reasons.push({ code: "DEARROW_LOCKED_TITLE", note: `DeArrow community kilitli alternatif başlık önerdi (${t.votes} oy)` });
    } else if (t.votes >= 5) {
      titlePenalty += 5;
      reasons.push({ code: "DEARROW_VOTED_TITLE", note: `DeArrow community alternatif başlık önerdi (${t.votes} oy)` });
    } else if (t.votes >= 1) {
      titlePenalty += 2;
      reasons.push({ code: "DEARROW_LOW_VOTE_TITLE", note: `DeArrow community başlığa hafif eleştiri (${t.votes} oy)` });
    }
  }

  penalty += Math.min(MAX_TITLE_PENALTY, titlePenalty);

  return { penalty, reasons };
}

export function computeScore({ video, channel, dislikeCount, weights, clickbait, sponsorSummary, heatmapStats, dearrowBranding }) {
  const effectiveWeights = categoryAdjustedWeights(weights, video.categoryId);

  const factors = {
    engagement: computeEngagementScore(video),
    sentiment: computeSentimentScore(video, dislikeCount),
    discussion: computeDiscussionScore(video),
    channelPerf: computeChannelPerfScore(video, channel),
    channelTrust: computeChannelTrustScore(channel),
    replayValue: computeReplayValueScore(heatmapStats),
    descriptionQuality: computeDescriptionScore(video.descriptionStats),
  };

  const confidenceInfo = computeConfidence(video, channel, heatmapStats);

  // Fresh videos (<14 days) haven't had time to accumulate views matching the
  // channel's lifetime average; taper channelPerf weight when ratio < 1 so new
  // uploads aren't unfairly dragged down (early viral ratio >= 1 keeps full weight).
  if (
    confidenceInfo.ageDays !== null &&
    confidenceInfo.ageDays < 14 &&
    factors.channelPerf &&
    factors.channelPerf.ratio < 1 &&
    typeof effectiveWeights.channelPerf === "number"
  ) {
    const taper = 0.15 + 0.85 * (confidenceInfo.ageDays / 14);
    effectiveWeights.channelPerf *= taper;
  }

  const usedFactors = {};
  let totalWeight = 0;
  let weightedSum = 0;

  for (const [key, weight] of Object.entries(effectiveWeights)) {
    const f = factors[key];
    if (f && f.score !== null && f.score !== undefined) {
      weightedSum += f.score * weight;
      totalWeight += weight;
      usedFactors[key] = f.score;
    }
  }

  if (totalWeight === 0) {
    return {
      score: null,
      confidence: 0,
      confidenceTier: "low",
      reason: "INSUFFICIENT_DATA",
      details: { factors, penalties: null, clickbait, sponsorSummary, missing: Object.keys(effectiveWeights) },
    };
  }

  const baseScore = weightedSum / totalWeight;
  const penalties = computePenalties(video, clickbait, sponsorSummary, dearrowBranding);
  const finalScore = Math.round(clamp(baseScore - penalties.penalty, 0, 100));

  const durationSec = parseDurationSeconds(video.duration);

  return {
    score: finalScore,
    confidence: confidenceInfo.confidence,
    confidenceTier: confidenceInfo.tier,
    details: {
      factors,
      usedFactors,
      missing: Object.keys(effectiveWeights).filter((k) => !(k in usedFactors)),
      effectiveWeights,
      penalties,
      clickbait,
      sponsorSummary,
      heatmap: heatmapStats || null,
      dearrow: dearrowBranding || null,
      confidenceInfo,
      durationSec,
      ageDays: confidenceInfo.ageDays !== null ? Math.floor(confidenceInfo.ageDays) : null,
      categoryId: video.categoryId,
    },
  };
}

export function tierFor(score, thresholds) {
  if (score === null || score === undefined) return "gray";
  if (score >= thresholds.green) return "green";
  if (score >= thresholds.yellow) return "yellow";
  if (score >= thresholds.orange) return "orange";
  return "red";
}
