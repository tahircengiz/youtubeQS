export const DEFAULT_WEIGHTS = {
  engagement: 0.27,
  sentiment: 0.20,
  discussion: 0.10,
  channelPerf: 0.11,
  channelTrust: 0.12,
  replayValue: 0.10,
  descriptionQuality: 0.10,
};

export const WEIGHT_LABELS = {
  engagement: "Engagement Rate (likes/views)",
  sentiment: "Like Sentiment (likes vs dislikes)",
  discussion: "Discussion (yorum yoğunluğu)",
  channelPerf: "Kanal Performansı (kanal ort. ×)",
  channelTrust: "Kanal Güvenirliği (abone, yaş)",
  replayValue: "Most Replayed (replay value)",
  descriptionQuality: "Description (chapters, link spam, CTA)",
};

export const SCORE_PRESETS = {
  balanced: {
    label: "Dengeli",
    desc: "Varsayılan 7 faktör dengesi",
    weights: { ...DEFAULT_WEIGHTS },
  },
  deep: {
    label: "Eğitim & Derin",
    desc: "Açıklama, tartışma ve Most Replayed odaklı",
    weights: {
      engagement: 0.18,
      sentiment: 0.16,
      discussion: 0.16,
      channelPerf: 0.08,
      channelTrust: 0.07,
      replayValue: 0.17,
      descriptionQuality: 0.18,
    },
  },
  indie: {
    label: "Indie / Keşif",
    desc: "Kanal büyüklüğünü kapatır, küçük kanalları öne çıkarır",
    weights: {
      engagement: 0.30,
      sentiment: 0.24,
      discussion: 0.12,
      channelPerf: 0.14,
      channelTrust: 0.00,
      replayValue: 0.10,
      descriptionQuality: 0.10,
    },
  },
  strict: {
    label: "Anti-Clickbait",
    desc: "Beğeni oranı ve açıklama kalitesi ağırlıklı",
    weights: {
      engagement: 0.22,
      sentiment: 0.28,
      discussion: 0.10,
      channelPerf: 0.08,
      channelTrust: 0.12,
      replayValue: 0.08,
      descriptionQuality: 0.12,
    },
  },
};

export const AUTO_SKIP_CATEGORIES_ALL = [
  "sponsor",
  "selfpromo",
  "intro",
  "outro",
  "interaction",
  "preview",
  "filler",
  "music_offtopic",
];

export const AUTO_SKIP_CATEGORY_LABELS = {
  sponsor: "Sponsor reklam",
  selfpromo: "Self-promo (kendi reklamı)",
  intro: "Intro",
  outro: "Outro",
  interaction: "Like/abone hatırlatma",
  preview: "Önizleme / recap",
  filler: "Filler / tangent",
  music_offtopic: "Müzik dışı bölüm",
};

export const SUGGESTED_BLOCKED_TOPICS = [
  "Politics",
  "Lifestyle",
  "Entertainment",
  "Gaming",
  "Sports",
  "Music",
  "Society",
  "Religion",
];

export const DEFAULT_THRESHOLDS = {
  green: 80,
  yellow: 50,
  orange: 30,
};

export const COLORS = {
  green: "#1a8c2c",
  yellow: "#d4a017",
  orange: "#e07a00",
  red: "#c0392b",
  gray: "#666666",
};

export const CACHE_TTL_MS = {
  videoStats: 6 * 60 * 60 * 1000,
  videoSnippet: 30 * 24 * 60 * 60 * 1000,
  channelStats: 24 * 60 * 60 * 1000,
  dislikeStats: 12 * 60 * 60 * 1000,
  sponsorBlock: 24 * 60 * 60 * 1000,
  heatmap: 30 * 24 * 60 * 60 * 1000,
  dearrow: 24 * 60 * 60 * 1000,
};

export const MAX_CACHE_ENTRIES = 10000;
export const DOM_SCAN_DEBOUNCE_MS = 300;
export const API_BATCH_SIZE = 50;
export const DAILY_QUOTA_LIMIT = 10000;

export const CACHE_KINDS = ["video", "snippet", "channel", "dislike", "sponsorblock", "heatmap", "dearrow"];
export const cacheKindKey = (kind) => `yqs_cache_${kind}`;
export const ALL_CACHE_STORAGE_KEYS = [
  "yqs_cache",
  ...CACHE_KINDS.map(cacheKindKey),
];

export function mergeCacheBuckets(storageItems) {
  const merged = {};
  const legacy = storageItems?.yqs_cache;
  if (legacy && typeof legacy === "object") Object.assign(merged, legacy);
  for (const kind of CACHE_KINDS) {
    const bucket = storageItems?.[cacheKindKey(kind)];
    if (bucket && typeof bucket === "object") Object.assign(merged, bucket);
  }
  return merged;
}

export const STORAGE_KEYS = {
  settings: "yqs_settings",
  cache: "yqs_cache",
  quota: "yqs_quota",
  channelIndex: "yqs_channel_index",
  timeSaved: "yqs_time_saved",
  scoreReports: "yqs_score_reports",
  updateCheck: "yqs_update_check",
};

export const DEFAULT_SETTINGS = {
  apiKey: "",
  enabled: true,
  useReturnYouTubeDislike: false,
  useSponsorBlock: true,
  useMostReplayed: true,
  useDeArrow: true,
  useDeArrowTitles: false,
  useDeArrowThumbnails: false,
  weights: DEFAULT_WEIGHTS,
  thresholds: DEFAULT_THRESHOLDS,
  showOnHome: true,
  showOnSearch: true,
  showOnWatch: true,
  showOnSidebar: true,
  showOnChannel: true,
  hideFilterEnabled: false,
  hideBelowScore: 40,
  hideLowConfidence: false,
  watchPanelCollapsed: false,
  hideWatched: false,
  dimWatched: false,
  hideWatchedThreshold: 90,
  blockedChannels: [],
  favoriteChannels: [],
  blockedKeywords: [],
  blockedTopics: [],
  enableSponsorTimeline: true,
  showRealWatchTime: true,
  highlightTopInFeed: true,
  showHeatmapChapters: true,
  autoSkipSponsorSegments: false,
  autoSkipCategories: ["sponsor", "selfpromo"],
  keyboardShortcutsEnabled: true,
  valleyAutoSpeedEnabled: false,
  valleyAutoSpeedRate: 1.25,         // boost rate inside Most Replayed valleys
  valleyAutoSpeedNormalRate: 1.0,    // rate outside valleys (≥1, never auto-slow)
  badgeBgOpacity: 1.0,               // 0.2–1.0: tier-color background opacity
  badgeTextColor: "#ffffff",         // score number color
  badgeTextSize: 12,                 // score number font-size px (10–20)
  // ===== Custom subtitle overlay =====
  // When enabled, we read YouTube's live caption text via DOM observer and
  // render our own positioned, styled overlay on top of the player. YT's
  // native caption surface is hidden to avoid double display.
  subtitleEnabled: false,
  subtitleFontFamily: "system",        // system | sans | serif | mono | condensed | rounded
  subtitleFontSize: 24,                // 12–56 px
  subtitleFontWeight: 600,             // 400 | 600 | 700
  subtitleTextColor: "#ffffff",
  subtitleBgColor: "#000000",
  subtitleBgOpacity: 0.75,             // 0–1
  subtitleStyle: "box",                // box | pill | line
  subtitleShadow: true,                // legacy drop-shadow toggle; new edge system supersedes
  // Edge effects supersede the legacy shadow boolean. 7 variants from a
  // thin Netflix-style outline to heavy cinematic dual shadow. edgeColor +
  // edgeSize give per-look fine control. "none" disables all edges.
  subtitleEdgeType: "drop-shadow",     // none | thin-outline | thick-outline | drop-shadow | glow | dual-shadow | engraved
  subtitleEdgeColor: "#000000",        // outline / shadow / glow color
  subtitleEdgeSize: 2,                 // 1–8 px / intensity
  subtitlePosition: { x: 0.5, y: 0.88 }, // normalized 0–1 over #movie_player
  subtitleMaxWidth: 84,                // % of player width the overlay may use (30–100)
  // Seek buttons injected into the player's left-controls next to play/pause.
  // Click jumps the video by ±seekSeconds. Complements YT's native arrow-key
  // shortcuts with mouse/touch-friendly buttons.
  seekButtonsEnabled: true,
  seekSeconds: 5,                      // 1–30 s
  // ===== Theme tab =====
  // Extension UI theme (options / popup / stats) — light | dark | auto.
  // Mirrors the pre-existing localStorage flag so the head-inline bootstrap
  // can keep avoiding FOUC. Stored in sync so it follows the user.
  themeMode: "auto",
  // YouTube palette preset key (see PRESETS in shared/themes.js).
  // "system" = do not override YT (default).
  ytPalette: "system",
  // CSS named-color accent override on top of the preset. "default" keeps
  // the preset's own accent color.
  ytAccent: "default",
  // Custom colors used when ytPalette === "custom". Slots: bg, surface,
  // raised, text, textSecondary, accent, border.
  ytPaletteCustom: null,
  // Master switch — when false, the YT palette is never applied (options /
  // popup / stats theming still works). Lets the user keep a preset selected
  // without committing it to YouTube itself.
  applyPaletteOnYouTube: true,
};

export const MESSAGES = {
  SCORE_REQUEST: "SCORE_REQUEST",
  SCORE_RESPONSE: "SCORE_RESPONSE",
  SETTINGS_UPDATED: "SETTINGS_UPDATED",
  CLEAR_CACHE: "CLEAR_CACHE",
  GET_QUOTA: "GET_QUOTA",
  GET_CHANNEL_INFO: "GET_CHANNEL_INFO",
  HEATMAP_REPORT: "HEATMAP_REPORT",
  GET_CHANNEL_LISTS: "GET_CHANNEL_LISTS",
  UPDATE_CHANNEL_LIST: "UPDATE_CHANNEL_LIST",
  RECORD_TIME_SAVED: "RECORD_TIME_SAVED",
  GET_TIME_SAVED: "GET_TIME_SAVED",
  SCORE_REPORT_GET: "SCORE_REPORT_GET",
  SCORE_REPORT_SAVE: "SCORE_REPORT_SAVE",
  SCORE_REPORT_REMOVE: "SCORE_REPORT_REMOVE",
  UPDATE_CHECK: "UPDATE_CHECK",
  UPDATE_INSTALL: "UPDATE_INSTALL",
};
