// DeArrow API client. Crowdsourced replacement titles + thumbnails from the
// SponsorBlock author. Read-only, no auth, generous limits. Sends a per-video
// request; bulk hash-prefix lookups exist but a content-script feed scan
// already batches by visible-card cadence, so per-video is fine and simpler.

const DEARROW_BASE = "https://sponsor.ajay.app/api/branding";
const CONCURRENT_LIMIT = 6;

async function fetchOne(videoId) {
  const url = `${DEARROW_BASE}?videoID=${encodeURIComponent(videoId)}&service=YouTube`;
  try {
    const res = await fetch(url, { credentials: "omit" });
    if (res.status === 404) return { titles: [], thumbnails: [] };
    if (!res.ok) return null;
    const data = await res.json();
    return {
      titles: Array.isArray(data?.titles) ? data.titles : [],
      thumbnails: Array.isArray(data?.thumbnails) ? data.thumbnails : [],
    };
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

export async function fetchDeArrow(videoIds) {
  if (videoIds.length === 0) return {};
  return pool(videoIds, fetchOne, CONCURRENT_LIMIT);
}

// The official DeArrow extension trusts the server's array order — index 0 is
// the community pick, gated only on (locked || votes >= 0).
function acceptable(item) {
  return item && (item.locked || (typeof item.votes === "number" && item.votes >= 0));
}

export function summarizeBranding(data) {
  if (!data) return null;
  const t = data.titles && data.titles[0];
  const th = data.thumbnails && data.thumbnails[0];

  let alternativeTitle = null;
  if (acceptable(t) && !t.original) {
    alternativeTitle = {
      text: String(t.title || "").replace(/^>+/, ""),
      votes: typeof t.votes === "number" ? t.votes : 0,
      locked: !!t.locked,
    };
  }

  let alternativeThumbnail = null;
  if (acceptable(th)) {
    alternativeThumbnail = th.original
      ? { useYouTubeDefault: true, votes: th.votes || 0, locked: !!th.locked }
      : { timestamp: th.timestamp, votes: th.votes || 0, locked: !!th.locked };
  }

  const hasData = !!(alternativeTitle || alternativeThumbnail);
  return { hasData, alternativeTitle, alternativeThumbnail };
}
