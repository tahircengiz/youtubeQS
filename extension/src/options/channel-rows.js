// Row model for the "Kanallar" card on the options page.
//
// The blocked / favorite lists hold channel IDs only. Names come from what is
// already stored locally: the per-channel score index (yqs_channel_index,
// {channelId: {title, videos}}) and the API cache (yqs_cache, where a channel
// record sits under "channel:<id>" as {value: {title, …}, expires}). An
// expired cache record still gives a usable name. Nothing here writes to
// storage; a channel with no known name is shown as UNKNOWN_CHANNEL_LABEL.
//
// Pure functions without chrome.* or DOM access, so the smoke test can import
// them directly.

export const UNKNOWN_CHANNEL_LABEL = "Bilinmeyen kanal";

// Mirrors makeKey("channel", id) in background/cache.js.
const cacheKey = (id) => `channel:${id}`;

const cleanTitle = (title) => (typeof title === "string" && title.trim() ? title.trim() : null);

export function resolveChannelTitle(id, index, cache) {
  return cleanTitle(index?.[id]?.title) ?? cleanTitle(cache?.[cacheKey(id)]?.value?.title);
}

// "UCabcdefghijklmnopqrstuv" -> "UCabcd…stuv"
export function shortChannelId(id) {
  return id.length > 12 ? `${id.slice(0, 6)}…${id.slice(-4)}` : id;
}

// Case-insensitive match that also treats the Turkish İ / I / ı / i as one
// letter: "istanbul", "ISTANBUL" and "İstanbul" all match each other.
const fold = (text) => text.toLocaleLowerCase("tr").replace(/ı/g, "i");

const collator = new Intl.Collator("tr", { sensitivity: "base" });

// ids: one list (blockedChannels or favoriteChannels). Returns the rows to
// show: known names in Turkish alphabetical order, unknown channels after
// them by ID. `query` keeps the rows whose label or ID contains it.
export function buildChannelRows(ids, { index, cache, query = "" } = {}) {
  const seen = new Set();
  const rows = [];
  for (const id of Array.isArray(ids) ? ids : []) {
    if (typeof id !== "string" || !id || seen.has(id)) continue;
    seen.add(id);
    const title = resolveChannelTitle(id, index, cache);
    rows.push({
      id,
      title,
      label: title ?? UNKNOWN_CHANNEL_LABEL,
      shortId: shortChannelId(id),
      url: `https://www.youtube.com/channel/${encodeURIComponent(id)}`,
    });
  }

  const needle = fold(String(query).trim());
  const matched = needle
    ? rows.filter((row) => fold(row.label).includes(needle) || fold(row.id).includes(needle))
    : rows;

  return matched.sort((a, b) => {
    if (!a.title !== !b.title) return a.title ? -1 : 1;
    const byName = a.title ? collator.compare(a.title, b.title) : 0;
    return byName || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  });
}
