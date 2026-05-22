import { STORAGE_KEYS, DEFAULT_THRESHOLDS } from "../shared/constants.js";
import { getSettings } from "../shared/storage.js";

const $ = (id) => document.getElementById(id);

function tierFor(score, thresholds) {
  if (score == null) return "gray";
  if (score >= thresholds.green) return "green";
  if (score >= thresholds.yellow) return "yellow";
  if (score >= thresholds.orange) return "orange";
  return "red";
}

function median(arr) {
  if (arr.length === 0) return null;
  const sorted = [...arr].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0
    ? Math.round((sorted[mid - 1] + sorted[mid]) / 2)
    : sorted[mid];
}

function mean(arr) {
  if (arr.length === 0) return null;
  return Math.round(arr.reduce((s, v) => s + v, 0) / arr.length);
}

function escapeHtml(s) {
  return String(s == null ? "" : s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function formatBytes(n) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

async function loadAll() {
  const [{ [STORAGE_KEYS.channelIndex]: idx }, { [STORAGE_KEYS.cache]: cache }, { [STORAGE_KEYS.quota]: quota }] = await Promise.all([
    chrome.storage.local.get(STORAGE_KEYS.channelIndex),
    chrome.storage.local.get(STORAGE_KEYS.cache),
    chrome.storage.local.get(STORAGE_KEYS.quota),
  ]);
  const settings = await getSettings();
  return { idx: idx || {}, cache: cache || {}, quota: quota || {}, settings };
}

function computeChannelStats(idx) {
  const channels = [];
  const allScores = [];
  for (const [chId, info] of Object.entries(idx)) {
    const videos = info?.videos || [];
    if (videos.length === 0) continue;
    const scores = videos.map((v) => v.score).filter((s) => typeof s === "number");
    if (scores.length === 0) continue;
    const replayScores = videos.map((v) => v.replayScore).filter((s) => typeof s === "number");
    channels.push({
      id: chId,
      title: info.title || chId,
      count: scores.length,
      avgScore: mean(scores),
      replayAvg: replayScores.length >= 3 ? mean(replayScores) : null,
    });
    allScores.push(...scores);
  }
  return { channels, allScores };
}

function renderKPIs(allScores, channels) {
  $("kpiTotal").textContent = allScores.length.toLocaleString("tr-TR");
  $("kpiChannels").textContent = channels.length.toLocaleString("tr-TR");
  $("kpiMean").textContent = mean(allScores) ?? "—";
  $("kpiMedian").textContent = median(allScores) ?? "—";
}

function renderHistogram(allScores, thresholds) {
  const histogram = new Array(10).fill(0);
  for (const s of allScores) {
    const idx = Math.max(0, Math.min(9, Math.floor(s / 10)));
    histogram[idx]++;
  }
  const max = Math.max(1, ...histogram);
  const el = $("histogram");
  el.innerHTML = histogram.map((count, i) => {
    const lo = i * 10;
    const hi = i * 10 + 9;
    const heightPct = (count / max) * 100;
    const midScore = lo + 5;
    const tier = tierFor(midScore, thresholds);
    return `
      <div class="hist-bar" data-tier="${tier}" style="height:${heightPct}%" title="${lo}–${hi}: ${count} video">
        ${count > 0 ? `<div class="hist-bar-count">${count}</div>` : ""}
        <div class="hist-bar-label">${lo}–${hi}</div>
      </div>
    `;
  }).join("");

  // Tier summary below histogram
  const tierCounts = { green: 0, yellow: 0, orange: 0, red: 0 };
  for (const s of allScores) tierCounts[tierFor(s, thresholds)]++;
  const total = allScores.length || 1;
  $("tierRow").innerHTML = ["green", "yellow", "orange", "red"].map((t) => {
    const labels = { green: "Yeşil (kaliteli)", yellow: "Sarı (ortalama)", orange: "Turuncu (düşük)", red: "Kırmızı (şüpheli)" };
    const pct = Math.round((tierCounts[t] / total) * 100);
    return `<span class="tier-chip"><span class="tier-dot" data-tier="${t}"></span>${labels[t]}: <strong>${tierCounts[t]}</strong> (${pct}%)</span>`;
  }).join("");
}

function renderChannelTables(channels, thresholds) {
  const eligible = channels.filter((c) => c.count >= 3);

  const top = [...eligible].sort((a, b) => b.avgScore - a.avgScore).slice(0, 10);
  const bottom = [...eligible].sort((a, b) => a.avgScore - b.avgScore).slice(0, 10);

  function row(c, i, withReplay) {
    const tier = tierFor(c.avgScore, thresholds);
    return `
      <tr>
        <td>${i + 1}</td>
        <td class="ch-name">${escapeHtml(c.title)}</td>
        <td><span class="score-pill" data-tier="${tier}">${c.avgScore}</span></td>
        <td>${c.count}</td>
        ${withReplay ? `<td>${c.replayAvg != null ? `🔥 ${c.replayAvg}` : "—"}</td>` : ""}
      </tr>
    `;
  }

  if (top.length === 0) {
    $("topChannelsBody").innerHTML = `<tr><td colspan="5" class="empty">Henüz yeterli veri yok. En az 3 video skorlanmış kanallar burada görünecek.</td></tr>`;
  } else {
    $("topChannelsBody").innerHTML = top.map((c, i) => row(c, i, true)).join("");
  }

  if (bottom.length === 0) {
    $("bottomChannelsBody").innerHTML = `<tr><td colspan="4" class="empty">—</td></tr>`;
  } else {
    $("bottomChannelsBody").innerHTML = bottom.map((c, i) => row(c, i, false)).join("");
  }
}

function renderCacheStats(cache) {
  const byKind = {};
  for (const k of Object.keys(cache)) {
    const kind = k.split(":")[0];
    byKind[kind] = (byKind[kind] || 0) + 1;
  }
  const totalEntries = Object.keys(cache).length;
  const totalBytes = new Blob([JSON.stringify(cache)]).size;

  const kindOrder = ["video", "snippet", "channel", "dislike", "sponsorblock", "heatmap", "dearrow"];
  const kindLabels = {
    video: "Video stats",
    snippet: "Video snippet",
    channel: "Kanal",
    dislike: "Dislike (RYD)",
    sponsorblock: "SponsorBlock",
    heatmap: "Most Replayed",
    dearrow: "DeArrow",
  };

  const items = [];
  items.push(`<div class="cache-item"><strong>${totalEntries.toLocaleString("tr-TR")}</strong> <span class="kind">entry</span></div>`);
  items.push(`<div class="cache-item"><strong>${formatBytes(totalBytes)}</strong> <span class="kind">depolama</span></div>`);
  for (const kind of kindOrder) {
    if (!byKind[kind]) continue;
    items.push(`<div class="cache-item"><strong>${byKind[kind]}</strong> <span class="kind">${kindLabels[kind] || kind}</span></div>`);
  }
  $("cacheStats").innerHTML = items.join("");
}

function renderQuotaStats(quota) {
  const used = quota?.used || 0;
  const limit = quota?.limit || 10000;
  const remaining = Math.max(0, limit - used);
  const pct = Math.round((used / limit) * 100);
  const day = quota?.day || "—";
  $("quotaStats").innerHTML = `
    <div class="cache-item"><strong>${used.toLocaleString("tr-TR")} / ${limit.toLocaleString("tr-TR")}</strong> <span class="kind">bugün kullanılan</span></div>
    <div class="cache-item"><strong>${remaining.toLocaleString("tr-TR")}</strong> <span class="kind">kalan</span></div>
    <div class="cache-item"><strong>${pct}%</strong> <span class="kind">doluluk</span></div>
    <div class="cache-item"><strong>${escapeHtml(day)}</strong> <span class="kind">quota günü (PT)</span></div>
  `;
}

async function refresh() {
  try {
    const { idx, cache, quota, settings } = await loadAll();
    const thresholds = settings.thresholds || DEFAULT_THRESHOLDS;
    const { channels, allScores } = computeChannelStats(idx);
    renderKPIs(allScores, channels);
    renderHistogram(allScores, thresholds);
    renderChannelTables(channels, thresholds);
    renderCacheStats(cache);
    renderQuotaStats(quota);
    $("lastUpdated").textContent = `Son güncelleme: ${new Date().toLocaleTimeString("tr-TR")}`;
  } catch (err) {
    console.error("[yqs:stats] failed:", err);
    $("lastUpdated").textContent = `Hata: ${err.message}`;
  }
}

document.addEventListener("DOMContentLoaded", () => {
  $("refresh").addEventListener("click", refresh);
  refresh();
});
