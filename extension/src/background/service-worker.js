import { MESSAGES, STORAGE_KEYS } from "../shared/constants.js";
import { getSettings } from "../shared/storage.js";
import { getChannelLists, updateChannelList, migrateLegacyChannelLists } from "../shared/channel-lists.js";
import { fetchVideos, fetchChannels, validateApiKey } from "./api-client.js";
import { fetchDislikes } from "./dislike-client.js";
import { fetchSponsorBlock, summarizeSegments } from "./sponsorblock-client.js";
import { fetchDeArrow, summarizeBranding } from "./dearrow-client.js";
import { analyzeClickbait } from "./clickbait-detector.js";
import { analyzeMarkers } from "./heatmap-analyzer.js";
import {
  getMany as cacheGetMany,
  setMany as cacheSetMany,
  clearAll as cacheClearAll,
} from "./cache.js";
import { getQuota } from "./quota-tracker.js";
import { recordTimeSaved, getTimeSaved } from "./time-saved.js";
import { saveReport, deleteReport, getReport } from "./score-reports-store.js";
import { computeScore, tierFor, parseDurationSeconds } from "./score-calculator.js";
import { NATIVE_HOST, isTrustedSender, runCheck, runInstall } from "../shared/updater.js";

// Content scripts reach storage.local only through this SW (a compromised renderer of a
// youtube.com tab must not write the update state or the reports). Runs on every SW start;
// the onStartup listener makes Chrome start the SW (and so this) right at browser start.
function restrictLocalStorage() {
  if (typeof chrome.storage.local.setAccessLevel !== "function") return;
  chrome.storage.local.setAccessLevel({ accessLevel: "TRUSTED_CONTEXTS" })
    .catch((err) => console.error("[yqs] storage.local access level", err));
}
restrictLocalStorage();
chrome.runtime.onStartup.addListener(restrictLocalStorage);

chrome.runtime.onInstalled.addListener((details) => {
  if (details.reason === "install") {
    chrome.runtime.openOptionsPage();
  }
  // Updates from v0.4.0 and earlier still carry the channel lists inside
  // yqs_settings; move them to their own chunks.
  migrateLegacyChannelLists().catch((err) => console.error("[yqs] channel list migration failed", err));
});

// ===== Per-channel score index =====

const MAX_PER_CHANNEL = 50;
const channelScoreIndex = {};
let channelIndexLoaded = false;
let channelIndexSaveTimer = null;

async function loadChannelIndex() {
  if (channelIndexLoaded) return;
  const res = await chrome.storage.local.get(STORAGE_KEYS.channelIndex);
  Object.assign(channelScoreIndex, res?.[STORAGE_KEYS.channelIndex] || {});
  channelIndexLoaded = true;
}

function scheduleChannelIndexSave() {
  if (channelIndexSaveTimer) return;
  channelIndexSaveTimer = setTimeout(() => {
    channelIndexSaveTimer = null;
    chrome.storage.local.set({ [STORAGE_KEYS.channelIndex]: channelScoreIndex }).catch(() => {});
  }, 3000);
}

// Opts-style signature so we can grow the persisted shape without churning
// every callsite. Older entries that lack the newer fields (confidenceTier,
// penaltyCodes, missingFactors) stay readable — consumers must treat those
// fields as optional.
function addToChannelIndex(channelId, videoId, opts) {
  if (!channelId || opts == null) return;
  const { score, replayScore, title, channelTitle,
          confidenceTier, penaltyCodes, missingFactors } = opts;
  if (score === null || score === undefined) return;
  if (!channelScoreIndex[channelId]) channelScoreIndex[channelId] = { title: channelTitle, videos: [] };
  channelScoreIndex[channelId].title = channelTitle || channelScoreIndex[channelId].title;
  const arr = channelScoreIndex[channelId].videos;
  const existing = arr.findIndex((e) => e.videoId === videoId);
  if (existing >= 0) arr.splice(existing, 1);
  const replay = (typeof replayScore === "number" && Number.isFinite(replayScore)) ? replayScore : null;
  arr.unshift({
    videoId,
    score,
    replayScore: replay,
    title,
    timestamp: Date.now(),
    confidenceTier: confidenceTier || null,
    penaltyCodes: Array.isArray(penaltyCodes) ? penaltyCodes.slice(0, 6) : [],
    missingFactors: Array.isArray(missingFactors) ? missingFactors.slice(0, 8) : [],
  });
  if (arr.length > MAX_PER_CHANNEL) arr.length = MAX_PER_CHANNEL;
  scheduleChannelIndexSave();
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message || !message.type) return false;

  switch (message.type) {
    case MESSAGES.SCORE_REQUEST:
      handleScoreRequest(message.videoIds || [])
        .then((scores) => sendResponse({ ok: true, scores }))
        .catch((err) => {
          console.error("[yqs] SCORE_REQUEST failed", err);
          sendResponse({ ok: false, error: err.message, code: err.code });
        });
      return true;

    case MESSAGES.GET_QUOTA:
      getQuota()
        .then((q) => sendResponse({ ok: true, used: q.used, limit: q.limit, date: q.date }))
        .catch((err) => sendResponse({ ok: false, error: err.message }));
      return true;

    case MESSAGES.CLEAR_CACHE:
      cacheClearAll()
        .then(() => sendResponse({ ok: true }))
        .catch((err) => sendResponse({ ok: false, error: err.message }));
      return true;

    case "VALIDATE_API_KEY":
      validateApiKey(message.apiKey || "")
        .then((result) => sendResponse(result))
        .catch((err) => sendResponse({ ok: false, error: err.message }));
      return true;

    case MESSAGES.GET_CHANNEL_INFO:
      handleChannelInfoRequest(message.channelId, message.fetchChannelData)
        .then((info) => sendResponse({ ok: true, info }))
        .catch((err) => sendResponse({ ok: false, error: err.message }));
      return true;

    case MESSAGES.HEATMAP_REPORT:
      handleHeatmapReport(message.videoId, message.markers, message.present)
        .then(() => sendResponse({ ok: true }))
        .catch((err) => sendResponse({ ok: false, error: err.message }));
      return true;

    case MESSAGES.GET_CHANNEL_LISTS:
      getChannelLists()
        .then((lists) => sendResponse({ ok: true, lists }))
        .catch((err) => sendResponse({ ok: false, error: err.message }));
      return true;

    case MESSAGES.UPDATE_CHANNEL_LIST:
      updateChannelList(message.channelId, message.action)
        .then((lists) => sendResponse({ ok: true, lists }))
        .catch((err) => {
          console.error("[yqs] UPDATE_CHANNEL_LIST failed", err);
          sendResponse({ ok: false, error: err.message });
        });
      return true;

    case MESSAGES.RECORD_TIME_SAVED:
      recordTimeSaved({
        source: message.source,
        seconds: message.seconds,
        count: message.count,
      })
        .then((stats) => sendResponse({ ok: true, stats }))
        .catch((err) => sendResponse({ ok: false, error: err.message }));
      return true;

    case MESSAGES.GET_TIME_SAVED:
      getTimeSaved()
        .then((stats) => sendResponse({ ok: true, stats }))
        .catch((err) => sendResponse({ ok: false, error: err.message }));
      return true;

    case MESSAGES.SCORE_REPORT_GET:
      if (sender?.id !== chrome.runtime.id) {
        sendResponse({ ok: false, error: "INVALID_REPORT" });
        return false;
      }
      getReport(message.videoId).then((report) => sendResponse({ ok: true, report }));
      return true;

    case MESSAGES.SCORE_REPORT_SAVE:
      if (sender?.id !== chrome.runtime.id) {
        sendResponse({ ok: false, error: "INVALID_REPORT" });
        return false;
      }
      saveReport(message.report, {
        now: new Date(),
        extVersion: chrome.runtime.getManifest().version,
      }).then(sendResponse);
      return true;

    case MESSAGES.SCORE_REPORT_REMOVE:
      if (sender?.id !== chrome.runtime.id) {
        sendResponse({ ok: false, error: "INVALID_REPORT" });
        return false;
      }
      deleteReport(message.videoId).then(sendResponse);
      return true;

    case MESSAGES.UPDATE_CHECK:
      if (!isTrustedSender(sender, chrome.runtime.id, chrome.runtime.getURL(""))) {
        sendResponse({ ok: false, error: "forbidden_sender" });
        return false;
      }
      runCheck({
        storageGet: async () => (await chrome.storage.local.get(STORAGE_KEYS.updateCheck))[STORAGE_KEYS.updateCheck],
        storageSet: (state) => chrome.storage.local.set({ [STORAGE_KEYS.updateCheck]: state }),
        sendNative: (msg) => chrome.runtime.sendNativeMessage(NATIVE_HOST, msg),
        now: Date.now(),
        runningVersion: chrome.runtime.getManifest().version,
      }).then(sendResponse, () => sendResponse({ ok: false, error: "internal" }));
      return true;

    case MESSAGES.UPDATE_INSTALL:
      if (!isTrustedSender(sender, chrome.runtime.id, chrome.runtime.getURL(""))) {
        sendResponse({ ok: false, error: "forbidden_sender" });
        return false;
      }
      // Success reloads the extension, so only failures get a reply.
      runInstall({
        connect: () => chrome.runtime.connectNative(NATIVE_HOST),
        lastErrorMessage: () => chrome.runtime.lastError?.message,
        storageRemove: () => chrome.storage.local.remove(STORAGE_KEYS.updateCheck),
        reload: () => chrome.runtime.reload(),
      }).then((result) => {
        if (!result.ok) sendResponse(result);
      }, () => sendResponse({ ok: false, error: "internal" }));
      return true;

    default:
      return false;
  }
});

async function handleHeatmapReport(videoId, markers, present) {
  if (!videoId) return;
  const stats = present ? analyzeMarkers(markers) : { hasHeatmap: false };
  await cacheSetMany("heatmap", { [videoId]: stats });
}

async function loadHeatmaps(videoIds) {
  if (videoIds.length === 0) return {};
  const { hits } = await cacheGetMany("heatmap", videoIds);
  return hits;
}

async function handleChannelInfoRequest(channelId, fetchChannelData) {
  if (!channelId) return null;
  await loadChannelIndex();
  const settings = await getSettings();

  let channel = null;
  const cached = await cacheGetMany("channel", [channelId]);
  if (cached.hits[channelId]) {
    channel = cached.hits[channelId];
  } else if (fetchChannelData && settings.apiKey) {
    try {
      const fetched = await fetchChannels([channelId], settings.apiKey);
      if (fetched[channelId]) {
        channel = fetched[channelId];
        await cacheSetMany("channel", { [channelId]: channel });
      }
    } catch {}
  }

  const indexEntry = channelScoreIndex[channelId] || null;
  const videos = indexEntry?.videos || [];
  const avg = videos.length > 0
    ? Math.round(videos.reduce((s, v) => s + v.score, 0) / videos.length)
    : null;
  const top = videos.slice().sort((a, b) => b.score - a.score).slice(0, 3);
  // Most-recent-first → reverse for chronological trend in the hover card.
  const trend = videos
    .slice(0, 12)
    .map((v) => v.score)
    .filter((s) => typeof s === "number")
    .reverse();

  // Replay-value rollup: only count entries that actually had heatmap data
  // (older entries from before this feature lack the field and stay null).
  const replayScores = videos
    .map((v) => v.replayScore)
    .filter((s) => typeof s === "number" && Number.isFinite(s));
  const replayAverage = replayScores.length >= 3
    ? Math.round(replayScores.reduce((s, v) => s + v, 0) / replayScores.length)
    : null;
  const replayCoverage = videos.length > 0
    ? Math.round((replayScores.length / videos.length) * 100)
    : null;

  return {
    channelId,
    channelTitle: indexEntry?.title || channel?.title || null,
    channel,
    cachedVideoCount: videos.length,
    averageScore: avg,
    topVideos: top,
    trend,
    replayAverage,
    replayCoverage,
    replaySampleSize: replayScores.length,
    isBlocked: (settings.blockedChannels || []).includes(channelId),
    isFavorited: (settings.favoriteChannels || []).includes(channelId),
  };
}

async function loadVideos(videoIds, apiKey) {
  const { hits, misses } = await cacheGetMany("video", videoIds);
  const result = { ...hits };
  const errors = {};

  if (misses.length === 0) return { videos: result, errors };

  try {
    const fetched = await fetchVideos(misses, apiKey);
    if (Object.keys(fetched).length > 0) {
      await cacheSetMany("video", fetched);
    }
    Object.assign(result, fetched);
    for (const id of misses) {
      if (!fetched[id]) errors[id] = { error: "NOT_FOUND" };
    }
  } catch (err) {
    const code = err.code === "QUOTA_EXCEEDED" ? "QUOTA_EXCEEDED" : "API_ERROR";
    for (const id of misses) {
      errors[id] = { error: code, message: err.message };
    }
  }

  return { videos: result, errors };
}

async function loadChannels(channelIds, apiKey) {
  if (channelIds.length === 0) return {};
  const { hits, misses } = await cacheGetMany("channel", channelIds);
  const result = { ...hits };

  if (misses.length === 0) return result;

  try {
    const fetched = await fetchChannels(misses, apiKey);
    if (Object.keys(fetched).length > 0) {
      await cacheSetMany("channel", fetched);
    }
    Object.assign(result, fetched);
  } catch (err) {
    console.warn("[yqs] channel fetch failed:", err.message);
  }
  return result;
}

async function loadDislikes(videoIds) {
  if (videoIds.length === 0) return {};
  const { hits, misses } = await cacheGetMany("dislike", videoIds);
  const result = { ...hits };

  if (misses.length === 0) return result;

  const fetched = await fetchDislikes(misses);
  const toCache = {};
  for (const id of misses) {
    if (fetched[id]) {
      toCache[id] = fetched[id];
      result[id] = fetched[id];
    } else {
      result[id] = null;
    }
  }
  if (Object.keys(toCache).length > 0) {
    await cacheSetMany("dislike", toCache);
  }
  return result;
}

async function loadSponsorBlock(videoIds) {
  if (videoIds.length === 0) return {};
  const { hits, misses } = await cacheGetMany("sponsorblock", videoIds);
  const result = { ...hits };

  if (misses.length === 0) return result;

  const fetched = await fetchSponsorBlock(misses);
  const toCache = {};
  for (const id of misses) {
    if (fetched[id]) {
      toCache[id] = fetched[id];
      result[id] = fetched[id];
    } else {
      result[id] = null;
    }
  }
  if (Object.keys(toCache).length > 0) {
    await cacheSetMany("sponsorblock", toCache);
  }
  return result;
}

async function loadDeArrow(videoIds) {
  if (videoIds.length === 0) return {};
  const { hits, misses } = await cacheGetMany("dearrow", videoIds);
  const result = { ...hits };

  if (misses.length === 0) return result;

  const fetched = await fetchDeArrow(misses);
  const toCache = {};
  for (const id of misses) {
    if (fetched[id] !== undefined) {
      const value = fetched[id] || { titles: [], thumbnails: [] };
      toCache[id] = value;
      result[id] = value;
    } else {
      result[id] = null;
    }
  }
  if (Object.keys(toCache).length > 0) {
    await cacheSetMany("dearrow", toCache);
  }
  return result;
}

function isUnscorable(video) {
  if (!video) return true;
  if (video.liveBroadcastContent && video.liveBroadcastContent !== "none") return true;
  if (video.viewCount < 100) return true;
  return false;
}

function unscorableReason(video) {
  if (!video) return "NO_DATA";
  if (video.liveBroadcastContent && video.liveBroadcastContent !== "none") return "LIVE";
  if (video.viewCount < 100) return "LOW_VIEWS";
  return "INSUFFICIENT_DATA";
}

async function handleScoreRequest(videoIds) {
  if (videoIds.length === 0) return {};

  const settings = await getSettings();
  if (!settings.enabled) return {};
  if (!settings.apiKey) {
    return Object.fromEntries(videoIds.map((id) => [id, { error: "NO_API_KEY" }]));
  }

  await loadChannelIndex();

  const unique = [...new Set(videoIds)];
  const { videos, errors } = await loadVideos(unique, settings.apiKey);

  const channelIds = [...new Set(
    Object.values(videos).map((v) => v.channelId).filter(Boolean)
  )];

  const scorableIds = Object.entries(videos)
    .filter(([_, v]) => !isUnscorable(v))
    .map(([id]) => id);

  const [channels, dislikes, sponsorBlock, heatmaps, dearrows] = await Promise.all([
    loadChannels(channelIds, settings.apiKey),
    settings.useReturnYouTubeDislike ? loadDislikes(scorableIds) : Promise.resolve({}),
    settings.useSponsorBlock ? loadSponsorBlock(scorableIds) : Promise.resolve({}),
    settings.useMostReplayed ? loadHeatmaps(scorableIds) : Promise.resolve({}),
    settings.useDeArrow ? loadDeArrow(scorableIds) : Promise.resolve({}),
  ]);

  const out = {};
  for (const id of unique) {
    if (errors[id]) {
      out[id] = errors[id];
      continue;
    }
    const video = videos[id];
    if (!video) {
      out[id] = { error: "NOT_FOUND" };
      continue;
    }

    const base = {
      title: video.title,
      channelTitle: video.channelTitle,
      viewCount: video.viewCount,
      likeCount: video.likeCount,
      commentCount: video.commentCount,
      publishedAt: video.publishedAt,
      liveBroadcastContent: video.liveBroadcastContent,
      videoTopics: video.topicCategories || [],
      madeForKids: !!video.madeForKids,
      channelCountry: null,
      channelTopics: [],
    };

    if (isUnscorable(video)) {
      out[id] = { ...base, score: null, confidence: 0, unscorable: unscorableReason(video) };
      continue;
    }

    const channel = channels[video.channelId];
    if (channel) {
      base.channelCountry = channel.country || null;
      base.channelTopics = channel.topicCategories || [];
    }
    const dislikeData = dislikes[id];
    const sb = sponsorBlock[id];
    const durationSecondsForSummary = parseDurationSeconds(video.duration);
    const sponsorSummary = sb ? summarizeSegments(sb, durationSecondsForSummary) : null;
    const clickbait = analyzeClickbait(video);
    const dearrowBranding = summarizeBranding(dearrows[id]);

    const result = computeScore({
      video,
      channel,
      dislikeCount: dislikeData?.dislikes ?? null,
      weights: settings.weights,
      clickbait,
      sponsorSummary,
      heatmapStats: heatmaps[id] || null,
      dearrowBranding,
    });

    out[id] = {
      ...base,
      channelId: video.channelId,
      score: result.score,
      confidence: result.confidence,
      confidenceTier: result.confidenceTier,
      tier: tierFor(result.score, settings.thresholds),
      details: result.details,
    };

    if (result.score !== null && result.score !== undefined) {
      addToChannelIndex(video.channelId, id, {
        score: result.score,
        replayScore: result.details?.factors?.replayValue?.score ?? null,
        title: video.title,
        channelTitle: video.channelTitle,
        confidenceTier: result.confidenceTier,
        penaltyCodes: (result.details?.penalties?.reasons || []).map((r) => r.code),
        missingFactors: result.details?.missing || [],
      });
    }
  }

  return out;
}
