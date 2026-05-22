const SB_BASE = "https://sponsor.ajay.app/api/skipSegments";
const SB_CATEGORIES = ["sponsor", "selfpromo", "interaction", "intro", "outro", "preview", "music_offtopic", "filler"];
const CONCURRENT_LIMIT = 6;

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

async function fetchOne(videoId) {
  const url = new URL(SB_BASE);
  url.searchParams.set("videoID", videoId);
  for (const c of SB_CATEGORIES) url.searchParams.append("category", c);
  try {
    const res = await fetch(url.toString());
    if (res.status === 404) return { segments: [], duration: null };
    if (!res.ok) return null;
    const arr = await res.json();
    if (!Array.isArray(arr)) return { segments: [], duration: null };
    let duration = 0;
    const segments = arr
      .filter((it) => it && Array.isArray(it.segment) && it.segment.length === 2)
      .map((it) => {
        duration = it.videoDuration || duration;
        return {
          start: it.segment[0],
          end: it.segment[1],
          category: it.category,
          votes: it.votes,
        };
      })
      .filter((s) => Number.isFinite(s.start) && Number.isFinite(s.end) && s.end > s.start);
    return { segments, duration: duration || null };
  } catch {
    return null;
  }
}

async function pool(items, worker, limit) {
  const results = {};
  let i = 0;
  async function next() {
    while (i < items.length) {
      const idx = i++;
      const id = items[idx];
      results[id] = await worker(id);
    }
  }
  const workers = Array.from({ length: Math.min(limit, items.length) }, () => next());
  await Promise.all(workers);
  return results;
}

export async function fetchSponsorBlock(videoIds) {
  if (videoIds.length === 0) return {};
  return pool(videoIds, fetchOne, CONCURRENT_LIMIT);
}

export function summarizeSegments(sbData, videoDurationSec) {
  if (!sbData || !sbData.segments) return null;
  const total = sbData.segments.reduce((s, seg) => s + (seg.end - seg.start), 0);
  const dur = videoDurationSec || sbData.duration || 0;
  const byCategory = {};
  for (const seg of sbData.segments) {
    if (!byCategory[seg.category]) byCategory[seg.category] = { seconds: 0, count: 0 };
    byCategory[seg.category].seconds += (seg.end - seg.start);
    byCategory[seg.category].count += 1;
  }
  const sponsorAdSeconds = (byCategory.sponsor?.seconds || 0) + (byCategory.selfpromo?.seconds || 0);
  return {
    totalSeconds: total,
    sponsorAdSeconds,
    durationSeconds: dur,
    pctOfVideo: dur > 0 ? total / dur : null,
    sponsorAdPct: dur > 0 ? sponsorAdSeconds / dur : null,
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
