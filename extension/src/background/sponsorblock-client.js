import { pool, timeoutSignal, sha256HexPrefix } from "./utils.js";

const SB_HASH_BASE = "https://sponsor.ajay.app/api/skipSegments";
const SB_CATEGORIES = ["sponsor", "selfpromo", "interaction", "intro", "outro", "preview", "music_offtopic", "filler"];
const CONCURRENT_LIMIT = 6;
const FETCH_TIMEOUT_MS = 4000;

const CATEGORY_LABELS = {
  sponsor: "Sponsor reklam",
  selfpromo: "Self-promo (kendi reklamı)",
  interaction: "Like/abone hatırlatma",
  intro: "Intro",
  outro: "Outro",
  preview: "Önizleme/recap",
  music_offtopic: "Müzik dışı bölüm",
  filler: "Filler/tangent",
};

function normalizeSegments(rawSegments) {
  if (!Array.isArray(rawSegments)) return [];
  return rawSegments
    .filter((it) => it && Array.isArray(it.segment) && it.segment.length === 2)
    .map((it) => ({
      start: it.segment[0],
      end: it.segment[1],
      category: it.category,
      votes: it.votes,
    }))
    .filter((s) => Number.isFinite(s.start) && Number.isFinite(s.end) && s.end > s.start);
}

// Parses the SponsorBlock hash-prefix response array:
// [{ videoID, videoDuration, segments: [{ segment, category, votes }] }, ...]
export function parseHashPrefixResponse(arr, requestedIds) {
  const byId = new Map();
  if (Array.isArray(arr)) {
    for (const entry of arr) {
      if (!entry || typeof entry.videoID !== "string") continue;
      const segments = normalizeSegments(entry.segments);
      const segDur = Array.isArray(entry.segments)
        ? (entry.segments.find((s) => s && s.videoDuration > 0)?.videoDuration || 0)
        : 0;
      const duration = entry.videoDuration || segDur || null;
      byId.set(entry.videoID, { segments, duration });
    }
  }
  const out = {};
  for (const id of requestedIds) {
    out[id] = byId.get(id) || { segments: [], duration: null };
  }
  return out;
}

async function fetchByPrefix(prefix, videoIds) {
  const url = new URL(`${SB_HASH_BASE}/${encodeURIComponent(prefix)}`);
  for (const c of SB_CATEGORIES) url.searchParams.append("category", c);
  try {
    const res = await fetch(url.toString(), { credentials: "omit", signal: timeoutSignal(FETCH_TIMEOUT_MS) });
    if (res.status === 404) {
      return Object.fromEntries(videoIds.map((id) => [id, { segments: [], duration: null }]));
    }
    if (!res.ok) return null;
    const arr = await res.json();
    return parseHashPrefixResponse(arr, videoIds);
  } catch {
    return null;
  }
}

// Privacy-preserving k-anonymity lookup: sends only the 4-char SHA-256 hex
// prefix of each videoID and filters matching entries locally.
export async function fetchSponsorBlock(videoIds) {
  if (videoIds.length === 0) return {};
  const groups = new Map();
  const prefixes = await Promise.all(videoIds.map((id) => sha256HexPrefix(id, 4)));
  for (let i = 0; i < videoIds.length; i++) {
    const p = prefixes[i];
    if (!groups.has(p)) groups.set(p, []);
    groups.get(p).push(videoIds[i]);
  }

  const prefixList = [...groups.keys()];
  const groupedResults = await pool(
    prefixList,
    (prefix) => fetchByPrefix(prefix, groups.get(prefix)),
    CONCURRENT_LIMIT
  );

  const out = {};
  for (const prefix of prefixList) {
    const groupRes = groupedResults[prefix];
    for (const id of groups.get(prefix)) {
      out[id] = groupRes ? groupRes[id] : null;
    }
  }
  return out;
}

// Total duration covered by the union of [start, end] segments so overlapping
// community submissions are never double-counted.
export function unionSeconds(segments) {
  if (!Array.isArray(segments) || segments.length === 0) return 0;
  const valid = segments
    .filter((s) => s && Number.isFinite(s.start) && Number.isFinite(s.end) && s.end > s.start)
    .map((s) => [s.start, s.end])
    .sort((a, b) => a[0] - b[0]);
  if (valid.length === 0) return 0;
  let total = 0;
  let [curStart, curEnd] = valid[0];
  for (let i = 1; i < valid.length; i++) {
    const [s, e] = valid[i];
    if (s <= curEnd) {
      if (e > curEnd) curEnd = e;
    } else {
      total += curEnd - curStart;
      curStart = s;
      curEnd = e;
    }
  }
  total += curEnd - curStart;
  return total;
}

export function summarizeSegments(sbData, videoDurationSec) {
  if (!sbData || !sbData.segments) return null;
  const dur = videoDurationSec || sbData.duration || 0;
  const total = unionSeconds(sbData.segments);
  const grouped = {};
  for (const seg of sbData.segments) {
    if (!grouped[seg.category]) grouped[seg.category] = [];
    grouped[seg.category].push(seg);
  }
  const byCategory = {};
  for (const [cat, list] of Object.entries(grouped)) {
    byCategory[cat] = { seconds: unionSeconds(list), count: list.length };
  }
  const adSegments = sbData.segments.filter((s) => s.category === "sponsor" || s.category === "selfpromo");
  const sponsorAdSeconds = unionSeconds(adSegments);
  return {
    totalSeconds: total,
    sponsorAdSeconds,
    durationSeconds: dur,
    pctOfVideo: dur > 0 ? Math.min(1, total / dur) : null,
    sponsorAdPct: dur > 0 ? Math.min(1, sponsorAdSeconds / dur) : null,
    segmentCount: sbData.segments.length,
    byCategory,
    categoryLabels: CATEGORY_LABELS,
    segments: sbData.segments,
  };
}

export function sponsorPenalty(summary) {
  if (!summary || !summary.sponsorAdPct) return 0;
  if (summary.sponsorAdPct >= 0.30) return 8;
  if (summary.sponsorAdPct >= 0.15) return 4;
  return 0;
}
