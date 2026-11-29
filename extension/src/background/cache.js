import {
  STORAGE_KEYS,
  CACHE_TTL_MS,
  MAX_CACHE_ENTRIES,
  CACHE_KINDS,
  cacheKindKey,
  ALL_CACHE_STORAGE_KEYS,
} from "../shared/constants.js";

const memCache = new Map();
let loaded = false;
let loadPromise = null;
const dirtyKinds = new Set();
let legacyNeedsRemoval = false;
let persistTimer = null;

function kindOfKey(fullKey) {
  const idx = fullKey.indexOf(":");
  return idx > 0 ? fullKey.slice(0, idx) : "video";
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

// Merges all per-kind cache buckets + any legacy monolithic yqs_cache into a
// single flat { "kind:id": entry } map. Used by options and stats pages too.
export function mergeCacheBuckets(storageItems) {
  const merged = {};
  const legacy = storageItems?.[STORAGE_KEYS.cache];
  if (legacy && typeof legacy === "object") {
    Object.assign(merged, legacy);
  }
  for (const kind of CACHE_KINDS) {
    const bucket = storageItems?.[cacheKindKey(kind)];
    if (bucket && typeof bucket === "object") {
      Object.assign(merged, bucket);
    }
  }
  return merged;
}

async function loadAll() {
  if (loaded) return;
  if (loadPromise) return loadPromise;
  loadPromise = (async () => {
    const result = await chrome.storage.local.get(ALL_CACHE_STORAGE_KEYS);
    const legacy = result?.[STORAGE_KEYS.cache];
    if (legacy && typeof legacy === "object" && Object.keys(legacy).length > 0) {
      for (const [key, entry] of Object.entries(legacy)) {
        if (!memCache.has(key)) memCache.set(key, entry);
        dirtyKinds.add(kindOfKey(key));
      }
      legacyNeedsRemoval = true;
    }
    for (const kind of CACHE_KINDS) {
      const bucket = result?.[cacheKindKey(kind)];
      if (!bucket || typeof bucket !== "object") continue;
      for (const [key, entry] of Object.entries(bucket)) {
        // Don't overwrite a fresher entry written concurrently while loading.
        if (!memCache.has(key)) memCache.set(key, entry);
      }
    }
    loaded = true;
    loadPromise = null;
    if (legacyNeedsRemoval) schedulePersist();
  })();
  return loadPromise;
}

function buildKindPayloads(kinds) {
  const byKind = {};
  for (const k of kinds) byKind[k] = {};
  for (const [fullKey, entry] of memCache.entries()) {
    const k = kindOfKey(fullKey);
    if (k in byKind) byKind[k][fullKey] = entry;
  }
  const payload = {};
  for (const [k, obj] of Object.entries(byKind)) {
    payload[cacheKindKey(k)] = obj;
  }
  return payload;
}

function trimOldestFraction(fraction) {
  const dropCount = Math.max(1, Math.ceil(memCache.size * fraction));
  const sorted = [...memCache.entries()]
    .sort((a, b) => (a[1].lastAccessed || 0) - (b[1].lastAccessed || 0));
  for (const [key] of sorted.slice(0, dropCount)) {
    memCache.delete(key);
    dirtyKinds.add(kindOfKey(key));
  }
}

export async function persist() {
  const kindsToWrite = [...dirtyKinds];
  if (kindsToWrite.length === 0 && !legacyNeedsRemoval) return;
  dirtyKinds.clear();

  const payload = buildKindPayloads(kindsToWrite);
  try {
    if (Object.keys(payload).length > 0) {
      await chrome.storage.local.set(payload);
    }
    if (legacyNeedsRemoval) {
      legacyNeedsRemoval = false;
      await chrome.storage.local.remove(STORAGE_KEYS.cache);
    }
  } catch (err) {
    const msg = String(err?.message || err);
    if (/QUOTA_BYTES/i.test(msg) && memCache.size > 0) {
      // Drop oldest 20% LRU entries and retry once across affected kinds.
      trimOldestFraction(0.2);
      for (const k of kindsToWrite) dirtyKinds.add(k);
      const retryKinds = [...dirtyKinds];
      dirtyKinds.clear();
      await chrome.storage.local.set(buildKindPayloads(retryKinds));
      if (legacyNeedsRemoval) {
        legacyNeedsRemoval = false;
        await chrome.storage.local.remove(STORAGE_KEYS.cache);
      }
      return;
    }
    for (const k of kindsToWrite) dirtyKinds.add(k);
    throw err;
  }
}

export async function get(kind, id) {
  await loadAll();
  const key = makeKey(kind, id);
  const entry = memCache.get(key);
  if (!entry) return null;
  const now = Date.now();
  if (now > entry.expires) {
    memCache.delete(key);
    dirtyKinds.add(kind);
    schedulePersist();
    return null;
  }
  entry.lastAccessed = now;
  return entry.value;
}

export async function getMany(kind, ids) {
  await loadAll();
  const hits = {};
  const misses = [];
  const now = Date.now();
  let removedAny = false;
  for (const id of ids) {
    const key = makeKey(kind, id);
    const entry = memCache.get(key);
    if (entry && now <= entry.expires) {
      entry.lastAccessed = now;
      hits[id] = entry.value;
    } else {
      if (entry) {
        memCache.delete(key);
        removedAny = true;
      }
      misses.push(id);
    }
  }
  if (removedAny) {
    dirtyKinds.add(kind);
    schedulePersist();
  }
  return { hits, misses };
}

export async function set(kind, id, value) {
  await loadAll();
  const now = Date.now();
  const key = makeKey(kind, id);
  memCache.set(key, { value, expires: now + ttlFor(kind), lastAccessed: now });
  dirtyKinds.add(kind);
  evictIfNeeded(now);
  schedulePersist();
}

export async function setMany(kind, entries) {
  await loadAll();
  const now = Date.now();
  const expires = now + ttlFor(kind);
  for (const [id, value] of Object.entries(entries)) {
    memCache.set(makeKey(kind, id), { value, expires, lastAccessed: now });
  }
  dirtyKinds.add(kind);
  evictIfNeeded(now);
  schedulePersist();
}

function evictIfNeeded(now = Date.now(), maxEntries = MAX_CACHE_ENTRIES) {
  if (memCache.size <= maxEntries) return;
  // Pass 1: drop already-expired entries first so fresh items stay cached.
  for (const [key, entry] of memCache.entries()) {
    if (now > entry.expires) {
      memCache.delete(key);
      dirtyKinds.add(kindOfKey(key));
    }
  }
  if (memCache.size <= maxEntries) return;
  // Pass 2: true LRU eviction (oldest lastAccessed first).
  const sorted = [...memCache.entries()]
    .sort((a, b) => (a[1].lastAccessed || 0) - (b[1].lastAccessed || 0));
  const toRemove = sorted.slice(0, memCache.size - maxEntries);
  for (const [key] of toRemove) {
    memCache.delete(key);
    dirtyKinds.add(kindOfKey(key));
  }
}

function schedulePersist() {
  if (persistTimer) return;
  persistTimer = setTimeout(() => {
    persistTimer = null;
    persist().catch((err) => console.error("[cache] persist failed", err));
  }, 1000);
}

export async function clearAll() {
  if (persistTimer) {
    clearTimeout(persistTimer);
    persistTimer = null;
  }
  memCache.clear();
  dirtyKinds.clear();
  legacyNeedsRemoval = false;
  loaded = true;
  loadPromise = null;
  await chrome.storage.local.remove(ALL_CACHE_STORAGE_KEYS);
}

// Test-only reset to simulate service-worker cold starts in unit tests.
export function _resetMemoryForTests() {
  if (persistTimer) {
    clearTimeout(persistTimer);
    persistTimer = null;
  }
  memCache.clear();
  dirtyKinds.clear();
  legacyNeedsRemoval = false;
  loaded = false;
  loadPromise = null;
}

export function _evictForTests(now, maxEntries) {
  evictIfNeeded(now, maxEntries);
}
