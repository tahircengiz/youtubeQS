const RYD_BASE = "https://returnyoutubedislikeapi.com/votes";
const CONCURRENT_LIMIT = 8;

async function fetchOne(videoId) {
  const url = `${RYD_BASE}?videoId=${encodeURIComponent(videoId)}`;
  try {
    const res = await fetch(url);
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

async function pool(items, worker, limit) {
  const results = {};
  let i = 0;

  async function next() {
    while (i < items.length) {
      const idx = i++;
      const id = items[idx];
      const value = await worker(id);
      results[id] = value;
    }
  }

  const workers = Array.from({ length: Math.min(limit, items.length) }, () => next());
  await Promise.all(workers);
  return results;
}

export async function fetchDislikes(videoIds) {
  if (videoIds.length === 0) return {};
  return pool(videoIds, fetchOne, CONCURRENT_LIMIT);
}
