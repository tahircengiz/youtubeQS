// Full backup (v2) for the options page: build and parse the JSON file.
// Pure: no chrome.* and no DOM, so unit tests import it directly.
// Contract: docs/delix/contracts/backup-format.md.

import { CHANNEL_LIST_PREFIXES, stripChannelLists } from "../shared/channel-lists.js";
import { sanitizeImportedSettings } from "../shared/sanitize-settings.js";
import { sanitizeReport, REPORT_CAP } from "../shared/score-reports.js";
import { normalizeTimeSaved } from "../background/time-saved.js";

export const BACKUP_FORMAT = "youtubeQS-settings";
export const BACKUP_VERSION = 2;
export const MAX_BACKUP_BYTES = 20 * 1024 * 1024;
const MAX_MONTHS = 24;
const LIST_NAMES = Object.keys(CHANNEL_LIST_PREFIXES);
const CONFIRM_BASE = "Bu dosya mevcut ayarların, kanal listelerinin, itirazların ve istatistiğin yerine geçecek.";

const hasOwn = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);
const isPlainObject = (v) => !!v && typeof v === "object" && !Array.isArray(v);

export function buildBackup({ settings, channelLists, scoreReports, timeSaved, includeApiKey, now }) {
  const cleanSettings = stripChannelLists(settings);
  if (!includeApiKey) delete cleanSettings.apiKey;
  const lists = {};
  for (const name of LIST_NAMES) {
    lists[name] = Array.isArray(channelLists?.[name]) ? [...channelLists[name]] : [];
  }
  return {
    _format: BACKUP_FORMAT,
    _version: BACKUP_VERSION,
    _exportedAt: now.toISOString(),
    settings: cleanSettings,
    channelLists: lists,
    scoreReports,
    timeSaved,
  };
}

export function backupFileName(now) {
  const ts = now.toISOString().replace(/[:.]/g, "-").slice(0, 19);
  return `youtubeQS-backup-${ts}.json`;
}

function isIsoStamp(s) {
  if (typeof s !== "string") return false;
  const d = new Date(s);
  return !Number.isNaN(d.getTime()) && d.toISOString() === s;
}

// Restores stored score reports without re-stamping them (sanitizeReport sets
// createdAt from `now`, so `now` is the item's own createdAt).
export function restoreReports(raw) {
  if (!isPlainObject(raw) || !Array.isArray(raw.items)) return null;
  const restored = [];
  for (const item of raw.items) {
    if (!isPlainObject(item) || !isIsoStamp(item.createdAt) || !isIsoStamp(item.updatedAt)) continue;
    const r = sanitizeReport({
      videoId: item.videoId,
      direction: item.direction,
      note: item.note,
      snapshot: {
        score: item.score,
        tier: item.tier,
        title: item.title,
        channelId: item.channelId,
        channelTitle: item.channelTitle,
        confidence: item.confidence,
        confidenceTier: item.confidenceTier,
        details: item.details,
      },
    }, { now: new Date(item.createdAt), extVersion: item.extVersion });
    if (!r) continue;
    r.updatedAt = item.updatedAt;
    restored.push(r);
  }
  restored.sort((a, b) => (a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0));
  const seen = new Set();
  const items = [];
  for (const r of restored) {
    if (seen.has(r.videoId)) continue;
    seen.add(r.videoId);
    items.push(r);
    if (items.length >= REPORT_CAP) break;
  }
  return { v: 1, items };
}

export function restoreTimeSaved(raw) {
  if (!isPlainObject(raw)) return null;
  const state = normalizeTimeSaved(raw);
  const keep = Object.keys(state.byMonth).sort().reverse().slice(0, MAX_MONTHS);
  const byMonth = {};
  for (const key of keep.sort()) byMonth[key] = state.byMonth[key];
  state.byMonth = byMonth;
  return state;
}

function restoreChannelLists(raw) {
  const lists = {};
  for (const name of LIST_NAMES) {
    const value = hasOwn(raw, name) ? raw[name] : undefined;
    lists[name] = Array.isArray(value) ? sanitizeImportedSettings({ [name]: value }).channelLists[name] : [];
  }
  return lists;
}

// Validates an untrusted backup file. Returns the sections to write; a section
// the file does not carry is left undefined (not touched), an invalid one is
// named in `skipped`.
export function parseBackup(data, currentSettings) {
  if (!isPlainObject(data) || data._format !== BACKUP_FORMAT) {
    throw new Error("Geçersiz dosya: youtubeQS yedek dosyası değil");
  }
  const version = data._version;
  if (typeof version !== "number" || !Number.isInteger(version) || version < 1 || version > BACKUP_VERSION) {
    throw new Error(`Desteklenmeyen versiyon: ${version}`);
  }
  const current = currentSettings || {};
  const fileKey = isPlainObject(data.settings) && typeof data.settings.apiKey === "string"
    ? data.settings.apiKey.trim()
    : null;
  const result = {
    version,
    skipped: [],
    apiKeyChanges: fileKey !== null && fileKey !== (current.apiKey || ""),
  };

  if (version === 1) {
    if (!isPlainObject(data.settings)) throw new Error("settings alanı eksik veya geçersiz");
    const { settings, channelLists } = sanitizeImportedSettings(data.settings, current);
    result.settings = settings;
    result.channelLists = channelLists;
    return result;
  }

  if (hasOwn(data, "settings")) {
    if (isPlainObject(data.settings)) {
      result.settings = stripChannelLists(
        sanitizeImportedSettings(stripChannelLists(data.settings), current).settings,
      );
    } else {
      result.skipped.push("settings");
    }
  }
  if (hasOwn(data, "channelLists")) {
    if (isPlainObject(data.channelLists)) result.channelLists = restoreChannelLists(data.channelLists);
    else result.skipped.push("channelLists");
  }
  if (hasOwn(data, "scoreReports")) {
    const reports = restoreReports(data.scoreReports);
    if (reports) result.scoreReports = reports;
    else result.skipped.push("scoreReports");
  }
  if (hasOwn(data, "timeSaved")) {
    const stats = restoreTimeSaved(data.timeSaved);
    if (stats) result.timeSaved = stats;
    else result.skipped.push("timeSaved");
  }
  return result;
}

export function confirmMessage({ apiKeyChanges }) {
  return apiKeyChanges ? `${CONFIRM_BASE} API anahtarı da değişecek.` : CONFIRM_BASE;
}
