// Pure module: analyzes a YouTube video description for quality signals.
// The raw text can be ~5 KB per video and we cache ~thousands of videos, so
// we never persist the description itself — only the derived stats below.

const URL_RE = /https?:\/\/[^\s<>"']+/gi;
const HASHTAG_RE = /#[\p{L}\d_]+/gu;
const CHAPTER_LINE_RE = /^\s*(?:\d{1,2}:)?\d{1,2}:\d{2}\b/;

const SPONSOR_PATTERNS = [
  /\buse\s+(?:promo\s+|discount\s+)?code\b/i,
  /\bpromo\s+code\b/i,
  /\bdiscount\s+code\b/i,
  /\baffiliate\b/i,
  /\bsponsor(?:ed)?\b/i,
  /\bbrought\s+to\s+you\s+by\b/i,
  /\bindirim\s+kodu\b/i,
  /\bkupon\s+kodu\b/i,
  /\bortakl[ıi]k\s+linki\b/i,
  /\bdestekçi\b/i,
];

const CTA_PATTERNS = [
  /\bsubscribe\b/i,
  /\bhit\s+the\s+bell\b/i,
  /\blike\s+(?:and|&)\s+subscribe\b/i,
  /\bfollow\s+me\b/i,
  /\bjoin\s+my\s+(?:discord|telegram|patreon)\b/i,
  /\babone\s+ol\b/i,
  /\bkanala\s+abone\b/i,
  /\bbe[ğg]en(?:ip|meyi)\s+(?:unutmay[ıi]n|payla[şs])/i,
  /\btakip\s+edin\b/i,
];

function piecewiseLinear(value, points) {
  if (value <= points[0][0]) return points[0][1];
  if (value >= points[points.length - 1][0]) return points[points.length - 1][1];
  for (let i = 0; i < points.length - 1; i++) {
    const [x0, y0] = points[i];
    const [x1, y1] = points[i + 1];
    if (value >= x0 && value <= x1) {
      const t = (value - x0) / (x1 - x0);
      return y0 + t * (y1 - y0);
    }
  }
  return points[points.length - 1][1];
}

function countMatches(patterns, text) {
  let n = 0;
  for (const re of patterns) if (re.test(text)) n++;
  return n;
}

export function analyzeDescription(description) {
  const text = typeof description === "string" ? description : "";
  if (text.length === 0) {
    return { hasDescription: false };
  }

  const urlCount = (text.match(URL_RE) || []).length;
  const hashtagCount = (text.match(HASHTAG_RE) || []).length;

  let chapterCount = 0;
  for (const line of text.split("\n")) {
    if (CHAPTER_LINE_RE.test(line)) chapterCount++;
  }
  // A single stray "0:00" isn't a chapter list; demand at least 2.
  if (chapterCount < 2) chapterCount = 0;

  // "İ" has no simple case folding to "i", so /i alone misses "İndirim kodu",
  // "TAKİP EDİN" and other all-caps Turkish. Phrase checks run on a copy with
  // İ -> i.
  const phraseText = text.replace(/İ/g, "i");

  return {
    hasDescription: true,
    length: text.length,
    urlCount,
    hashtagCount,
    chapterCount,
    sponsorMentions: countMatches(SPONSOR_PATTERNS, phraseText),
    ctaMentions: countMatches(CTA_PATTERNS, phraseText),
  };
}

export function computeDescriptionQualityScore(stats) {
  if (!stats || !stats.hasDescription) return null;

  // Length: very short = low effort. Mid range (~150-2000) is healthy.
  // Very long (>5000) skews toward link dump.
  const lengthScore = piecewiseLinear(stats.length, [
    [0, 0],
    [30, 20],
    [150, 60],
    [400, 85],
    [1500, 90],
    [3000, 85],
    [5000, 70],
    [8000, 50],
  ]);

  // Chapters: structured authoring = strong positive
  const chapterScore = piecewiseLinear(stats.chapterCount, [
    [0, 50],
    [2, 65],
    [4, 80],
    [8, 92],
    [15, 100],
  ]);

  // Link / hashtag / CTA / sponsor: each over a threshold subtracts
  const linkPenalty = piecewiseLinear(stats.urlCount, [
    [0, 0],
    [3, 0],
    [8, 10],
    [15, 25],
    [30, 40],
  ]);
  const hashtagPenalty = stats.hashtagCount >= 8 ? 8 : 0;
  const ctaPenalty = Math.min(15, stats.ctaMentions * 5);

  const raw = (lengthScore * 0.45) + (chapterScore * 0.55) - linkPenalty - hashtagPenalty - ctaPenalty;
  const score = Math.round(Math.max(0, Math.min(100, raw)));

  return {
    score,
    length: stats.length,
    chapterCount: stats.chapterCount,
    urlCount: stats.urlCount,
    sponsorMentions: stats.sponsorMentions,
    ctaMentions: stats.ctaMentions,
  };
}
