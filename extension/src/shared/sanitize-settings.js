// Pure sanitization for imported / untrusted settings objects (JSON import).
// Keeps every field within its valid type and range and rejects malformed CSS
// color strings so an imported file cannot corrupt state or inject CSS.

import {
  DEFAULT_SETTINGS,
  DEFAULT_WEIGHTS,
  DEFAULT_THRESHOLDS,
  AUTO_SKIP_CATEGORIES_ALL,
} from "./constants.js";
import { PRESETS, ACCENT_NAMES, DEFAULT_CUSTOM_COLORS } from "./themes.js";

const HEX6_RE = /^#[0-9a-f]{6}$/i;
const SAFE_CSS_COLOR_RE = /^(?:#(?:[0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})|rgba?\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}\s*(?:,\s*(?:0|1|0?\.\d+)\s*)?\)|[a-z]{3,20})$/i;

const SUBTITLE_FONTS = ["system", "sans", "humanist", "neogrotesque", "serif", "mono", "condensed", "rounded", "accessible"];
const SUBTITLE_STYLES = ["box", "pill", "line", "glass", "gradient", "outlined", "floor-shadow"];
const SUBTITLE_EDGES = ["none", "thin-outline", "thick-outline", "drop-shadow", "glow", "dual-shadow", "engraved"];
const THEME_MODES = ["light", "dark", "auto"];
const PALETTE_SLOTS = ["bg", "surface", "raised", "text", "textSecondary", "accent", "border"];

const BOOL_KEYS = [
  "enabled",
  "useReturnYouTubeDislike",
  "useSponsorBlock",
  "useMostReplayed",
  "useDeArrow",
  "useDeArrowTitles",
  "useDeArrowThumbnails",
  "showOnHome",
  "showOnSearch",
  "showOnWatch",
  "showOnSidebar",
  "showOnChannel",
  "hideFilterEnabled",
  "hideLowConfidence",
  "watchPanelCollapsed",
  "hideWatched",
  "dimWatched",
  "enableSponsorTimeline",
  "showRealWatchTime",
  "highlightTopInFeed",
  "showHeatmapChapters",
  "autoSkipSponsorSegments",
  "valleyAutoSpeedEnabled",
  "subtitleEnabled",
  "subtitleShadow",
  "seekButtonsEnabled",
  "applyPaletteOnYouTube",
  "keyboardShortcutsEnabled",
];

export function isSafeCssColor(val) {
  return typeof val === "string" && SAFE_CSS_COLOR_RE.test(val.trim());
}

function clampNum(val, min, max, fallback, asInt = false) {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  const clamped = Math.max(min, Math.min(max, n));
  return asInt ? Math.round(clamped) : clamped;
}

function pickHex6(val, fallback) {
  return typeof val === "string" && HEX6_RE.test(val.trim()) ? val.trim() : fallback;
}

function pickEnum(val, allowed, fallback) {
  return allowed.includes(val) ? val : fallback;
}

function sanitizeWeights(rawWeights, fallback) {
  if (!rawWeights || typeof rawWeights !== "object") return { ...fallback };
  const out = {};
  for (const k of Object.keys(DEFAULT_WEIGHTS)) {
    const n = Number(rawWeights[k]);
    out[k] = Number.isFinite(n) && n >= 0 && n <= 100 ? n : fallback[k];
  }
  return out;
}

function sanitizeThresholds(rawThresholds, fallback) {
  const src = rawThresholds && typeof rawThresholds === "object" ? rawThresholds : {};
  const green = clampNum(src.green, 2, 100, fallback.green ?? DEFAULT_THRESHOLDS.green, true);
  let yellow = clampNum(src.yellow, 1, 99, fallback.yellow ?? DEFAULT_THRESHOLDS.yellow, true);
  let orange = clampNum(src.orange, 0, 98, fallback.orange ?? DEFAULT_THRESHOLDS.orange, true);
  if (yellow >= green) yellow = green - 1;
  if (orange >= yellow) orange = Math.max(0, yellow - 1);
  return { green, yellow, orange };
}

function sanitizeCustomPalette(rawCustom) {
  if (rawCustom === null) return null;
  if (!rawCustom || typeof rawCustom !== "object") return null;
  const out = {};
  for (const slot of PALETTE_SLOTS) {
    const v = rawCustom[slot];
    out[slot] = isSafeCssColor(v) ? v.trim() : DEFAULT_CUSTOM_COLORS[slot];
  }
  return out;
}

function sanitizeSubtitlePosition(rawPos, fallback) {
  if (!rawPos || typeof rawPos !== "object") return { ...fallback };
  return {
    x: clampNum(rawPos.x, 0.02, 0.98, fallback.x),
    y: clampNum(rawPos.y, 0.02, 0.98, fallback.y),
  };
}

function sanitizeIdList(rawList) {
  if (!Array.isArray(rawList)) return undefined;
  return [...new Set(rawList.filter((id) => typeof id === "string" && id.trim().length > 0 && id.length <= 128))];
}

function foldFilterKey(str) {
  return str.replace(/[İIı]/g, "i").toLowerCase();
}

function sanitizeTextList(rawList, maxItems, maxLen, fallback) {
  if (!Array.isArray(rawList)) return Array.isArray(fallback) ? [...fallback] : [];
  const seen = new Set();
  const out = [];
  for (const item of rawList) {
    if (typeof item !== "string") continue;
    const trimmed = item.trim();
    if (!trimmed || trimmed.length > maxLen) continue;
    const key = foldFilterKey(trimmed);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(trimmed);
    if (out.length >= maxItems) break;
  }
  return out;
}

function sanitizeSkipCategories(rawList, fallback) {
  if (!Array.isArray(rawList)) {
    return Array.isArray(fallback) ? [...fallback] : [...DEFAULT_SETTINGS.autoSkipCategories];
  }
  return [...new Set(rawList.filter((c) => typeof c === "string" && AUTO_SKIP_CATEGORIES_ALL.includes(c)))];
}

// Merges an untrusted imported settings payload onto current + defaults,
// keeping only recognized keys with sanitized values.
export function sanitizeImportedSettings(raw, current = {}) {
  const base = { ...DEFAULT_SETTINGS, ...(current || {}) };
  const src = raw && typeof raw === "object" ? raw : {};
  const next = { ...base };

  // Preserve current API key unless explicitly provided as a string in import.
  if (typeof src.apiKey === "string") {
    next.apiKey = src.apiKey.trim();
  } else {
    next.apiKey = base.apiKey || "";
  }

  for (const k of BOOL_KEYS) {
    if (typeof src[k] === "boolean") next[k] = src[k];
  }

  next.weights = sanitizeWeights(src.weights, base.weights || DEFAULT_WEIGHTS);
  next.thresholds = sanitizeThresholds(src.thresholds, base.thresholds || DEFAULT_THRESHOLDS);

  if (src.hideBelowScore !== undefined) next.hideBelowScore = clampNum(src.hideBelowScore, 0, 80, base.hideBelowScore, true);
  if (src.hideWatchedThreshold !== undefined) next.hideWatchedThreshold = clampNum(src.hideWatchedThreshold, 50, 100, base.hideWatchedThreshold, true);
  if (src.valleyAutoSpeedRate !== undefined) next.valleyAutoSpeedRate = clampNum(src.valleyAutoSpeedRate, 1, 4, base.valleyAutoSpeedRate);
  if (src.valleyAutoSpeedNormalRate !== undefined) next.valleyAutoSpeedNormalRate = clampNum(src.valleyAutoSpeedNormalRate, 1, 4, base.valleyAutoSpeedNormalRate);
  if (src.badgeBgOpacity !== undefined) next.badgeBgOpacity = clampNum(src.badgeBgOpacity, 0.2, 1, base.badgeBgOpacity);
  if (src.badgeTextColor !== undefined) next.badgeTextColor = pickHex6(src.badgeTextColor, base.badgeTextColor);
  if (src.badgeTextSize !== undefined) next.badgeTextSize = clampNum(src.badgeTextSize, 10, 20, base.badgeTextSize, true);

  if (src.subtitleFontFamily !== undefined) next.subtitleFontFamily = pickEnum(src.subtitleFontFamily, SUBTITLE_FONTS, base.subtitleFontFamily);
  if (src.subtitleFontSize !== undefined) next.subtitleFontSize = clampNum(src.subtitleFontSize, 12, 56, base.subtitleFontSize, true);
  if (src.subtitleFontWeight !== undefined) {
    const w = parseInt(src.subtitleFontWeight, 10);
    next.subtitleFontWeight = [400, 600, 700].includes(w) ? w : base.subtitleFontWeight;
  }
  if (src.subtitleTextColor !== undefined) next.subtitleTextColor = pickHex6(src.subtitleTextColor, base.subtitleTextColor);
  if (src.subtitleBgColor !== undefined) next.subtitleBgColor = pickHex6(src.subtitleBgColor, base.subtitleBgColor);
  if (src.subtitleBgOpacity !== undefined) next.subtitleBgOpacity = clampNum(src.subtitleBgOpacity, 0, 1, base.subtitleBgOpacity);
  if (src.subtitleStyle !== undefined) next.subtitleStyle = pickEnum(src.subtitleStyle, SUBTITLE_STYLES, base.subtitleStyle);
  if (src.subtitleEdgeType !== undefined) next.subtitleEdgeType = pickEnum(src.subtitleEdgeType, SUBTITLE_EDGES, base.subtitleEdgeType);
  if (src.subtitleEdgeColor !== undefined) next.subtitleEdgeColor = pickHex6(src.subtitleEdgeColor, base.subtitleEdgeColor);
  if (src.subtitleEdgeSize !== undefined) next.subtitleEdgeSize = clampNum(src.subtitleEdgeSize, 1, 8, base.subtitleEdgeSize, true);
  if (src.subtitleMaxWidth !== undefined) next.subtitleMaxWidth = clampNum(src.subtitleMaxWidth, 30, 100, base.subtitleMaxWidth, true);
  if (src.subtitlePosition !== undefined) next.subtitlePosition = sanitizeSubtitlePosition(src.subtitlePosition, base.subtitlePosition);

  if (src.seekSeconds !== undefined) next.seekSeconds = clampNum(src.seekSeconds, 1, 30, base.seekSeconds, true);
  if (src.themeMode !== undefined) next.themeMode = pickEnum(src.themeMode, THEME_MODES, base.themeMode);
  if (src.ytPalette !== undefined) {
    next.ytPalette = (typeof src.ytPalette === "string" && (Object.hasOwn(PRESETS, src.ytPalette) || src.ytPalette === "custom"))
      ? src.ytPalette : base.ytPalette;
  }
  if (src.ytAccent !== undefined) next.ytAccent = pickEnum(src.ytAccent, ACCENT_NAMES, base.ytAccent);
  if (src.ytPaletteCustom !== undefined) {
    next.ytPaletteCustom = sanitizeCustomPalette(src.ytPaletteCustom);
  }
  if (src.autoSkipCategories !== undefined) {
    next.autoSkipCategories = sanitizeSkipCategories(src.autoSkipCategories, base.autoSkipCategories);
  }
  if (src.blockedKeywords !== undefined) {
    next.blockedKeywords = sanitizeTextList(src.blockedKeywords, 100, 80, base.blockedKeywords);
  }
  if (src.blockedTopics !== undefined) {
    next.blockedTopics = sanitizeTextList(src.blockedTopics, 50, 64, base.blockedTopics);
  }

  return {
    settings: next,
    channelLists: {
      blockedChannels: sanitizeIdList(src.blockedChannels),
      favoriteChannels: sanitizeIdList(src.favoriteChannels),
    },
  };
}
