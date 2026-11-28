import { STORAGE_KEYS, CACHE_TTL_MS, MAX_CACHE_ENTRIES } from "../shared/constants.js";

const memCache = new Map();

async function loadAll() {
  if (memCache.size > 0) return;
  const result = await chrome.storage.local.get(STORAGE_KEYS.cache);
  const stored = result[STORAGE_KEYS.cache] || {};
  for (const [key, entry] of Object.entries(stored)) {
    memCache.set(key, entry);
  }
}

async function persist() {
  const obj = Object.fromEntries(memCache.entries());
  await chrome.storage.local.set({ [STORAGE_KEYS.cache]: obj });
}

function makeKey(kind, id) {
  return `${kind}:${id}`;
}

function ttlFor(kind) {
  switch (kind) {
    case "video": return CACHE_TTL_MS.videoStats;
    case "snippet": return CACHE_TTL_MS.videoSnippet;
    case "channel": return CACHE_TTL_MS.channelStats;
    case "dislike": return CACHE_TTL_MS.dislikeStats;
    case "sponsorblock": return CACHE_TTL_MS.sponsorBlock;
    case "heatmap": return CACHE_TTL_MS.heatmap;
    case "dearrow": return CACHE_TTL_MS.dearrow;
    default: return CACHE_TTL_MS.videoStats;
  }
}

export async function get(kind, id) {
  await loadAll();
  const entry = memCache.get(makeKey(kind, id));
  if (!entry) return null;
  if (Date.now() > entry.expires) {
    memCache.delete(makeKey(kind, id));
    return null;
  }
  return entry.value;
}

export async function getMany(kind, ids) {
  await loadAll();
  const hits = {};
  const misses = [];
  const now = Date.now();
  for (const id of ids) {
    const entry = memCache.get(makeKey(kind, id));
    if (entry && now <= entry.expires) {
      hits[id] = entry.value;
    } else {
      if (entry) memCache.delete(makeKey(kind, id));
      misses.push(id);
    }
  }
  return { hits, misses };
}

export async function set(kind, id, value) {
  await loadAll();
  const key = makeKey(kind, id);
  memCache.set(key, { value, expires: Date.now() + ttlFor(kind) });
  evictIfNeeded();
  schedulePersist();
}

export async function setMany(kind, entries) {
  await loadAll();
  const ttl = ttlFor(kind);
  const expires = Date.now() + ttl;
  for (const [id, value] of Object.entries(entries)) {
    memCache.set(makeKey(kind, id), { value, expires });
  }
  evictIfNeeded();
  schedulePersist();
}

function evictIfNeeded() {
  if (memCache.size <= MAX_CACHE_ENTRIES) return;
  const sorted = [...memCache.entries()].sort((a, b) => a[1].expires - b[1].expires);
  const toRemove = sorted.slice(0, memCache.size - MAX_CACHE_ENTRIES);
  for (const [key] of toRemove) memCache.delete(key);
}

let persistTimer = null;
function schedulePersist() {
  if (persistTimer) return;
  persistTimer = setTimeout(() => {
    persistTimer = null;
    persist().catch((err) => console.error("[cache] persist failed", err));
  }, 1000);
}

export async function clearAll() {
  memCache.clear();
  await chrome.storage.local.remove(STORAGE_KEYS.cache);
}
