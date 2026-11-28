import { STORAGE_KEYS, DEFAULT_SETTINGS } from "./constants.js";
import { readListsFromItems, stripChannelLists, migrateLegacyChannelLists } from "./channel-lists.js";

// Returns the settings plus blockedChannels / favoriteChannels, which are
// stored in their own sync chunks (see channel-lists.js). One read covers both.
export async function getSettings() {
  const items = await chrome.storage.sync.get(null);
  const stored = items[STORAGE_KEYS.settings] || {};
  return {
    ...DEFAULT_SETTINGS,
    ...stored,
    weights: { ...DEFAULT_SETTINGS.weights, ...(stored.weights || {}) },
    thresholds: { ...DEFAULT_SETTINGS.thresholds, ...(stored.thresholds || {}) },
    ...readListsFromItems(items),
  };
}

// Callers may pass a full getSettings() object: the channel lists are left
// out of the settings item. Change them with saveChannelLists /
// updateChannelList. A legacy copy of the lists is moved to its chunks first,
// so dropping it from the item loses nothing.
export async function saveSettings(settings) {
  await migrateLegacyChannelLists();
  await chrome.storage.sync.set({ [STORAGE_KEYS.settings]: stripChannelLists(settings) });
}

export async function updateSetting(key, value) {
  const current = await getSettings();
  const next = { ...current, [key]: value };
  await saveSettings(next);
  return next;
}

export function onSettingsChanged(callback) {
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "sync" && changes[STORAGE_KEYS.settings]) {
      callback(changes[STORAGE_KEYS.settings].newValue);
    }
  });
}
