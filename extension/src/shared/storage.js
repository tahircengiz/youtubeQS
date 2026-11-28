import { STORAGE_KEYS, DEFAULT_SETTINGS } from "./constants.js";

export async function getSettings() {
  const result = await chrome.storage.sync.get(STORAGE_KEYS.settings);
  const stored = result[STORAGE_KEYS.settings] || {};
  return {
    ...DEFAULT_SETTINGS,
    ...stored,
    weights: { ...DEFAULT_SETTINGS.weights, ...(stored.weights || {}) },
    thresholds: { ...DEFAULT_SETTINGS.thresholds, ...(stored.thresholds || {}) },
  };
}

export async function saveSettings(settings) {
  await chrome.storage.sync.set({ [STORAGE_KEYS.settings]: settings });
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
