import { pool, timeoutSignal } from "./utils.js";

const RYD_BASE = "https://returnyoutubedislikeapi.com/votes";
const CONCURRENT_LIMIT = 8;
const FETCH_TIMEOUT_MS = 4000;

async function fetchOne(videoId) {
  const url = `${RYD_BASE}?videoId=${encodeURIComponent(videoId)}`;
  try {
    const res = await fetch(url, { signal: timeoutSignal(FETCH_TIMEOUT_MS) });
    if (!res.ok) return null;
    const json = await res.json();
    if (typeof json.dislikes !== "number") return null;
    return {
      dislikes: json.dislikes,
      likes: json.likes,
      viewCount: json.viewCount,
      rating: json.rating,
    };
  } catch {
    return null;
  }
}

export async function fetchDislikes(videoIds) {
  if (videoIds.length === 0) return {};
  return pool(videoIds, fetchOne, CONCURRENT_LIMIT);
}
