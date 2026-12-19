// Pure helpers for "Skor yanlış" score reports. No chrome.* and no DOM here:
// the service worker store, the options page and unit tests all share this.

export const REPORT_CAP = 500;
export const NOTE_MAX = 200;
export const DETAILS_MAX_BYTES = 16384;

const VIDEO_ID_RE = /^[A-Za-z0-9_-]{11}$/;
const DIRECTIONS = new Set(["too_high", "too_low"]);
const TIERS = new Set(["green", "yellow", "orange", "red", "gray"]);
const DETAIL_KEYS = [
  "factors", "usedFactors", "missing", "effectiveWeights", "penalties", "clickbait",
  "heatmap", "confidenceInfo", "durationSec", "ageDays", "categoryId",
];
const DIRECTION_LABELS = { too_high: "Skor yüksek", too_low: "Skor düşük" };

function clamp100(n) {
  return Math.min(100, Math.max(0, n));
}

function isValidVideoId(videoId) {
  return typeof videoId === "string" && VIDEO_ID_RE.test(videoId);
}

function sanitizeDetails(raw) {
  let copy;
  try {
    copy = JSON.parse(JSON.stringify(raw ?? {}));
  } catch {
    return null;
  }
  const out = {};
  if (copy && typeof copy === "object" && !Array.isArray(copy)) {
    for (const key of DETAIL_KEYS) {
      if (Object.prototype.hasOwnProperty.call(copy, key)) out[key] = copy[key];
    }
  }
  if (new TextEncoder().encode(JSON.stringify(out)).length > DETAILS_MAX_BYTES) return null;
  return out;
}

export function sanitizeReport(input, { now, extVersion } = {}) {
  if (!input || typeof input !== "object") return null;
  const { videoId, direction, note, snapshot } = input;
  if (!isValidVideoId(videoId) || !DIRECTIONS.has(direction)) return null;
  if (!snapshot || typeof snapshot !== "object") return null;
  if (typeof snapshot.score !== "number" || !Number.isFinite(snapshot.score)) return null;

  const details = sanitizeDetails(snapshot.details);
  if (details === null) return null;

  const confidence = typeof snapshot.confidence === "number" && Number.isFinite(snapshot.confidence)
    ? clamp100(snapshot.confidence)
    : null;
  const stamp = now.toISOString();

  return {
    videoId,
    title: String(snapshot.title ?? "").slice(0, 300),
    channelId: String(snapshot.channelId ?? "").slice(0, 120),
    channelTitle: String(snapshot.channelTitle ?? "").slice(0, 120),
    direction,
    note: typeof note === "string" ? note.trim().slice(0, NOTE_MAX) : "",
    score: clamp100(snapshot.score),
    tier: TIERS.has(snapshot.tier) ? snapshot.tier : "gray",
    confidence,
    confidenceTier: typeof snapshot.confidenceTier === "string" ? snapshot.confidenceTier.slice(0, 16) : null,
    details,
    extVersion: String(extVersion ?? ""),
    createdAt: stamp,
    updatedAt: stamp,
  };
}

function byCreatedDesc(a, b) {
  if (a.createdAt !== b.createdAt) return a.createdAt < b.createdAt ? 1 : -1;
  if (a.videoId === b.videoId) return 0;
  return a.videoId < b.videoId ? -1 : 1;
}

export function upsertReport(items, report, cap = REPORT_CAP) {
  const list = Array.isArray(items) ? items : [];
  const existing = list.find((r) => r && r.videoId === report.videoId);
  const merged = existing && existing.direction === report.direction
    ? { ...existing, note: report.note, updatedAt: report.updatedAt }
    : report;
  const next = list.filter((r) => r && r.videoId !== report.videoId);
  next.push(merged);
  next.sort(byCreatedDesc);
  return next.slice(0, cap);
}

export function removeReport(items, videoId) {
  const list = Array.isArray(items) ? items : [];
  return list.filter((r) => r && r.videoId !== videoId);
}

export function buildReportRows(items) {
  const list = Array.isArray(items) ? items.filter(Boolean) : [];
  return [...list].sort(byCreatedDesc).map((r) => ({
    videoId: r.videoId,
    title: r.title || r.videoId,
    url: "https://www.youtube.com/watch?v=" + encodeURIComponent(r.videoId),
    channel: r.channelTitle || r.channelId || "",
    score: r.score,
    tier: r.tier,
    direction: r.direction,
    directionLabel: DIRECTION_LABELS[r.direction] || "",
    note: r.note || "",
    dateText: new Date(r.createdAt).toLocaleDateString("tr-TR"),
  }));
}

export function buildExport(items, { now, extVersion } = {}) {
  const list = Array.isArray(items) ? items : [];
  return {
    _exportedAt: now.toISOString(),
    extVersion,
    count: list.length,
    reports: [...list],
  };
}

export function exportFileName(now) {
  return "youtubeQS-score-reports-" + now.toISOString().replace(/[:.]/g, "-").slice(0, 19) + ".json";
}
