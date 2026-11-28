// Blocked / favorite channel lists, stored outside the yqs_settings item.
//
// chrome.storage.sync caps every item at 8,192 bytes (QUOTA_BYTES_PER_ITEM).
// Both lists used to live inside yqs_settings, so after ~240 channels that one
// item went over the cap and every settings write failed. Each list is now
// split into numbered chunk keys (yqs_blocked_0, yqs_blocked_1, …) plus a
// count key (yqs_blocked_n). The chunks and the count go out in one set()
// call, so a reader never sees a half-written list; chunks past the count are
// ignored and removed afterwards.
//
// The content script cannot import this module; it reaches these functions
// through the GET_CHANNEL_LISTS / UPDATE_CHANNEL_LIST messages.

import { STORAGE_KEYS } from "./constants.js";

export const CHANNEL_LIST_PREFIXES = {
  blockedChannels: "yqs_blocked",
  favoriteChannels: "yqs_favorites",
};
const LIST_NAMES = Object.keys(CHANNEL_LIST_PREFIXES);

// Bytes of JSON per chunk. Leaves room under 8,192 for the key name.
export const CHUNK_MAX_BYTES = 7000;

const encoder = new TextEncoder();
const jsonBytes = (value) => encoder.encode(JSON.stringify(value)).length;
const countKey = (prefix) => `${prefix}_n`;
const chunkKey = (prefix, i) => `${prefix}_${i}`;

export function isChannelListKey(key) {
  return LIST_NAMES.some((name) => key.startsWith(CHANNEL_LIST_PREFIXES[name] + "_"));
}

export function splitIntoChunks(ids, maxBytes = CHUNK_MAX_BYTES) {
  const chunks = [];
  let current = [];
  let size = 2; // "[]"
  for (const id of ids) {
    const add = jsonBytes(id) + 1; // value + comma
    if (current.length > 0 && size + add > maxBytes) {
      chunks.push(current);
      current = [];
      size = 2;
    }
    current.push(id);
    size += add;
  }
  if (current.length > 0) chunks.push(current);
  return chunks;
}

// Rebuilds both lists from a chrome.storage.sync item map. A copy still inside
// yqs_settings (written by v0.4.0 and earlier) is folded in, so nothing is lost before
// migrateLegacyChannelLists runs.
export function readListsFromItems(items) {
  const legacy = items?.[STORAGE_KEYS.settings] || {};
  const lists = {};
  for (const name of LIST_NAMES) {
    const prefix = CHANNEL_LIST_PREFIXES[name];
    const count = Number(items?.[countKey(prefix)]) || 0;
    const ids = [];
    for (let i = 0; i < count; i++) {
      const chunk = items[chunkKey(prefix, i)];
      if (Array.isArray(chunk)) ids.push(...chunk);
    }
    if (Array.isArray(legacy[name])) ids.push(...legacy[name]);
    lists[name] = [...new Set(ids.filter((id) => typeof id === "string" && id))];
  }
  return lists;
}

export function stripChannelLists(settings) {
  const { blockedChannels, favoriteChannels, ...rest } = settings || {};
  return rest;
}

export async function getChannelLists() {
  return readListsFromItems(await chrome.storage.sync.get(null));
}

// Writes both lists. A list left out of `lists` keeps its stored value. Any
// legacy copy in yqs_settings is dropped in the same set() call.
export async function saveChannelLists(lists = {}) {
  const items = await chrome.storage.sync.get(null);
  const next = { ...readListsFromItems(items) };
  for (const name of LIST_NAMES) {
    if (Array.isArray(lists[name])) next[name] = [...new Set(lists[name])];
  }

  const toSet = {};
  const toRemove = [];
  for (const name of LIST_NAMES) {
    const prefix = CHANNEL_LIST_PREFIXES[name];
    const chunks = splitIntoChunks(next[name]);
    chunks.forEach((chunk, i) => { toSet[chunkKey(prefix, i)] = chunk; });
    toSet[countKey(prefix)] = chunks.length;
    const chunkRe = new RegExp(`^${prefix}_(\\d+)$`);
    for (const key of Object.keys(items)) {
      const m = key.match(chunkRe);
      if (m && Number(m[1]) >= chunks.length) toRemove.push(key);
    }
  }
  const legacy = items[STORAGE_KEYS.settings];
  if (legacy && LIST_NAMES.some((name) => name in legacy)) {
    toSet[STORAGE_KEYS.settings] = stripChannelLists(legacy);
  }

  await chrome.storage.sync.set(toSet);
  if (toRemove.length > 0) await chrome.storage.sync.remove(toRemove);
  return next;
}

// Hover-card actions. Blocking and favoriting exclude each other.
export function applyChannelAction(lists, channelId, action) {
  let blocked = [...(lists.blockedChannels || [])];
  let favs = [...(lists.favoriteChannels || [])];
  if (action === "block") {
    if (!blocked.includes(channelId)) blocked.push(channelId);
    favs = favs.filter((c) => c !== channelId);
  } else if (action === "unblock") {
    blocked = blocked.filter((c) => c !== channelId);
  } else if (action === "fav") {
    if (!favs.includes(channelId)) favs.push(channelId);
    blocked = blocked.filter((c) => c !== channelId);
  } else if (action === "unfav") {
    favs = favs.filter((c) => c !== channelId);
  }
  return { blockedChannels: blocked, favoriteChannels: favs };
}

export async function updateChannelList(channelId, action) {
  if (typeof channelId !== "string" || !channelId) throw new Error("channelId missing");
  const next = applyChannelAction(await getChannelLists(), channelId, action);
  return saveChannelLists(next);
}

// Moves lists still stored inside yqs_settings into their own chunks.
// Returns true when there was something to move.
export async function migrateLegacyChannelLists() {
  const res = await chrome.storage.sync.get(STORAGE_KEYS.settings);
  const legacy = res?.[STORAGE_KEYS.settings];
  if (!legacy || !LIST_NAMES.some((name) => name in legacy)) return false;
  await saveChannelLists();
  return true;
}
