export const DEFAULT_WEIGHTS = {
  engagement: 0.25,
  sentiment: 0.21,
  discussion: 0.08,
  channelPerf: 0.12,
  channelTrust: 0.17,
  replayValue: 0.09,
  descriptionQuality: 0.08,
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

export const STORAGE_KEYS = {
  settings: "yqs_settings",
  cache: "yqs_cache",
  quota: "yqs_quota",
  channelIndex: "yqs_channel_index",
};

export const DEFAULT_SETTINGS = {
  apiKey: "",
  enabled: true,
  useReturnYouTubeDislike: false,
  useSponsorBlock: true,
  useMostReplayed: true,
  useDeArrow: true,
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
  enableSponsorTimeline: true,
};

export const MESSAGES = {
  SCORE_REQUEST: "SCORE_REQUEST",
  SCORE_RESPONSE: "SCORE_RESPONSE",
  SETTINGS_UPDATED: "SETTINGS_UPDATED",
  CLEAR_CACHE: "CLEAR_CACHE",
  GET_QUOTA: "GET_QUOTA",
  GET_CHANNEL_INFO: "GET_CHANNEL_INFO",
  HEATMAP_REPORT: "HEATMAP_REPORT",
};
