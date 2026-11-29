// DeArrow API client. Crowdsourced replacement titles + thumbnails from the
// SponsorBlock author. Read-only, no auth. Uses privacy-preserving 4-char
// SHA-256 hash-prefix lookups (/api/branding/{prefix}) so full video IDs are
// never sent in cleartext.

import { pool, timeoutSignal, sha256HexPrefix } from "./utils.js";

const DEARROW_HASH_BASE = "https://sponsor.ajay.app/api/branding";
const CONCURRENT_LIMIT = 6;
const FETCH_TIMEOUT_MS = 4000;

// Parses the DeArrow hash-prefix response map:
// { [videoID]: { titles: [...], thumbnails: [...] }, ... }
export function parseBrandingHashResponse(data, requestedIds) {
  const out = {};
  const map = data && typeof data === "object" ? data : {};
  for (const id of requestedIds) {
    const entry = map[id];
    out[id] = {
      titles: Array.isArray(entry?.titles) ? entry.titles : [],
      thumbnails: Array.isArray(entry?.thumbnails) ? entry.thumbnails : [],
    };
  }
  return out;
}

async function fetchByPrefix(prefix, videoIds) {
  const url = `${DEARROW_HASH_BASE}/${encodeURIComponent(prefix)}?service=YouTube`;
  try {
    const res = await fetch(url, { credentials: "omit", signal: timeoutSignal(FETCH_TIMEOUT_MS) });
    if (res.status === 404) {
      return Object.fromEntries(videoIds.map((id) => [id, { titles: [], thumbnails: [] }]));
    }
    if (!res.ok) return null;
    const data = await res.json();
    return parseBrandingHashResponse(data, videoIds);
  } catch {
    return null;
  }
}

export async function fetchDeArrow(videoIds) {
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
      out[id] = groupRes ? groupRes[id] : undefined;
    }
  }
  return out;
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
