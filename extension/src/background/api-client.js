import { API_BATCH_SIZE } from "../shared/constants.js";
import { consumeQuota, hasQuota, markQuotaExhausted } from "./quota-tracker.js";
import { analyzeDescription } from "./description-quality.js";
import { timeoutSignal } from "./utils.js";

const BASE_URL = "https://www.googleapis.com/youtube/v3";
const API_TIMEOUT_MS = 8000;

function chunk(arr, size) {
  const out = [];
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
  return out;
}

async function callApi(endpoint, params, apiKey) {
  const url = new URL(`${BASE_URL}/${endpoint}`);
  for (const [k, v] of Object.entries(params)) {
    url.searchParams.set(k, v);
  }
  url.searchParams.set("key", apiKey);

  const res = await fetch(url.toString(), { signal: timeoutSignal(API_TIMEOUT_MS) });
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    const err = new Error(`API ${endpoint} ${res.status}: ${body.slice(0, 200)}`);
    err.status = res.status;
    if (res.status === 403 && /quotaExceeded|dailyLimitExceeded/i.test(body)) {
      err.code = "QUOTA_EXCEEDED";
    }
    throw err;
  }
  return res.json();
}

function parseOptionalInt(val) {
  if (val === null || val === undefined || val === "") return null;
  const n = parseInt(val, 10);
  return Number.isFinite(n) ? n : null;
}

export function parseVideoItem(item) {
  const stats = item.statistics || {};
  const snippet = item.snippet || {};
  const details = item.contentDetails || {};
  const topics = item.topicDetails || {};
  const status = item.status || {};
  return {
    id: item.id,
    title: snippet.title,
    channelId: snippet.channelId,
    channelTitle: snippet.channelTitle,
    publishedAt: snippet.publishedAt,
    liveBroadcastContent: snippet.liveBroadcastContent,
    categoryId: snippet.categoryId,
    defaultLanguage: snippet.defaultLanguage || snippet.defaultAudioLanguage || null,
    tags: snippet.tags || [],
    // Description text is large (~5 KB) and we cache thousands of videos,
    // so we analyze it once and store only the derived stats. The raw
    // description string is intentionally dropped here.
    descriptionStats: analyzeDescription(snippet.description || ""),
    duration: details.duration,
    caption: details.caption === "true",
    viewCount: parseInt(stats.viewCount || "0", 10),
    // YouTube omits likeCount/commentCount when likes are hidden or comments
    // are disabled (e.g. madeForKids). Keep null so scoring skips the factor
    // instead of scoring 0 or triggering BOT_VIEW_SIGNAL.
    likeCount: parseOptionalInt(stats.likeCount),
    commentCount: parseOptionalInt(stats.commentCount),
    topicCategories: Array.isArray(topics.topicCategories) ? topics.topicCategories : [],
    madeForKids: !!status.madeForKids,
    license: status.license || null,
  };
}

function parseChannelItem(item) {
  const stats = item.statistics || {};
  const snippet = item.snippet || {};
  const branding = item.brandingSettings || {};
  const brandingChannel = branding.channel || {};
  const topics = item.topicDetails || {};
  return {
    id: item.id,
    title: snippet.title || brandingChannel.title || null,
    subscriberCount: parseInt(stats.subscriberCount || "0", 10),
    hiddenSubscriberCount: !!stats.hiddenSubscriberCount,
    videoCount: parseInt(stats.videoCount || "0", 10),
    totalViewCount: parseInt(stats.viewCount || "0", 10),
    publishedAt: snippet.publishedAt,
    country: snippet.country || brandingChannel.country || null,
    keywords: brandingChannel.keywords || null,
    topicCategories: Array.isArray(topics.topicCategories) ? topics.topicCategories : [],
  };
}

export async function fetchVideos(videoIds, apiKey) {
  if (!apiKey) throw new Error("API key girilmemiş");
  if (videoIds.length === 0) return {};

  const result = {};
  const batches = chunk(videoIds, API_BATCH_SIZE);

  for (const batch of batches) {
    if (!(await hasQuota(1))) {
      const err = new Error("Günlük quota aşıldı");
      err.code = "QUOTA_EXCEEDED";
      throw err;
    }
    let data;
    try {
      data = await callApi(
        "videos",
        {
          part: "statistics,snippet,contentDetails,topicDetails,status",
          id: batch.join(","),
          maxResults: API_BATCH_SIZE,
        },
        apiKey
      );
    } catch (err) {
      if (err.code === "QUOTA_EXCEEDED") await markQuotaExhausted();
      throw err;
    }
    await consumeQuota(1);
    for (const item of data.items || []) {
      result[item.id] = parseVideoItem(item);
    }
  }
  return result;
}

export async function fetchChannels(channelIds, apiKey) {
  if (!apiKey) throw new Error("API key girilmemiş");
  if (channelIds.length === 0) return {};

  const result = {};
  const batches = chunk(channelIds, API_BATCH_SIZE);

  for (const batch of batches) {
    if (!(await hasQuota(1))) {
      const err = new Error("Günlük quota aşıldı");
      err.code = "QUOTA_EXCEEDED";
      throw err;
    }
    let data;
    try {
      data = await callApi(
        "channels",
        {
          part: "statistics,snippet,brandingSettings,topicDetails",
          id: batch.join(","),
          maxResults: API_BATCH_SIZE,
        },
        apiKey
      );
    } catch (err) {
      if (err.code === "QUOTA_EXCEEDED") await markQuotaExhausted();
      throw err;
    }
    await consumeQuota(1);
    for (const item of data.items || []) {
      result[item.id] = parseChannelItem(item);
    }
  }
  return result;
}

export async function validateApiKey(apiKey) {
  try {
    await callApi("videos", { part: "id", id: "dQw4w9WgXcQ" }, apiKey);
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}
