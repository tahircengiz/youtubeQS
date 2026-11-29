import { STORAGE_KEYS, DEFAULT_THRESHOLDS, DAILY_QUOTA_LIMIT, MESSAGES, ALL_CACHE_STORAGE_KEYS, mergeCacheBuckets } from "../shared/constants.js";
import { getSettings } from "../shared/storage.js";
import { formatSavedDuration, normalizeTimeSaved, monthKey } from "../background/time-saved.js";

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

function getPacificDateKey(date = new Date()) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Los_Angeles",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}

async function loadQuota() {
  try {
    const resp = await chrome.runtime.sendMessage({ type: MESSAGES.GET_QUOTA });
    if (resp && resp.ok) {
      return { used: resp.used || 0, limit: resp.limit || DAILY_QUOTA_LIMIT, date: resp.date || getPacificDateKey() };
    }
  } catch {}
  const { [STORAGE_KEYS.quota]: stored } = await chrome.storage.local.get(STORAGE_KEYS.quota);
  const today = getPacificDateKey();
  if (!stored || stored.date !== today) {
    return { used: 0, limit: DAILY_QUOTA_LIMIT, date: today };
  }
  return { used: stored.used || 0, limit: DAILY_QUOTA_LIMIT, date: stored.date };
}

async function loadTimeSaved() {
  try {
    const resp = await chrome.runtime.sendMessage({ type: MESSAGES.GET_TIME_SAVED });
    if (resp && resp.ok && resp.stats) return resp.stats;
  } catch {}
  const { [STORAGE_KEYS.timeSaved]: stored } = await chrome.storage.local.get(STORAGE_KEYS.timeSaved);
  const state = normalizeTimeSaved(stored);
  const mk = monthKey();
  const thisMonth = state.byMonth[mk] || { sponsorSec: 0, valleySec: 0 };
  return {
    ...state,
    totalSec: Math.round(state.sponsorSec + state.valleySec),
    thisMonthKey: mk,
    thisMonthSec: Math.round(thisMonth.sponsorSec + thisMonth.valleySec),
  };
}

async function loadAll() {
  const [{ [STORAGE_KEYS.channelIndex]: idx }, rawCache, quota, timeSaved, settings] = await Promise.all([
    chrome.storage.local.get(STORAGE_KEYS.channelIndex),
    chrome.storage.local.get(ALL_CACHE_STORAGE_KEYS),
    loadQuota(),
    loadTimeSaved(),
    getSettings(),
  ]);
  return { idx: idx || {}, cache: mergeCacheBuckets(rawCache), quota: quota || {}, timeSaved, settings };
}

function computeChannelStats(idx) {
  const channels = [];
  const allScores = [];
  const allEntries = [];
  for (const [chId, info] of Object.entries(idx)) {
    const videos = info?.videos || [];
    if (videos.length === 0) continue;
    const scores = videos.map((v) => v.score).filter((s) => typeof s === "number");
    if (scores.length === 0) continue;
    const replayScores = videos.map((v) => v.replayScore).filter((s) => typeof s === "number");
    // Videos are stored most-recent-first; reverse for a chronological trend.
    const trend = videos
      .slice(0, 15)
      .map((v) => v.score)
      .filter((s) => typeof s === "number")
      .reverse();
    channels.push({
      id: chId,
      title: info.title || chId,
      count: scores.length,
      avgScore: mean(scores),
      replayAvg: replayScores.length >= 3 ? mean(replayScores) : null,
      trend,
    });
    allScores.push(...scores);
    allEntries.push(...videos);
  }
  return { channels, allScores, allEntries };
}

// Compact inline SVG sparkline of recent scores. Returns markup safe to embed
// in tables / hover cards. Range fixed 0–100 so cross-channel comparisons are
// visually consistent (a 60→80 channel doesn't look as steep as a 20→40 one).
function sparkline(values, opts = {}) {
  const w = opts.width || 80;
  const h = opts.height || 24;
  if (!values || values.length < 2) {
    return `<span class="spark-empty" title="Yeterli veri yok">—</span>`;
  }
  const n = values.length;
  const step = w / (n - 1);
  const pts = values.map((v, i) => {
    const x = (i * step).toFixed(1);
    const y = (h - (Math.max(0, Math.min(100, v)) / 100) * h).toFixed(1);
    return `${x},${y}`;
  }).join(" ");
  const last = values[n - 1];
  const lastY = (h - (Math.max(0, Math.min(100, last)) / 100) * h).toFixed(1);
  // Color the line by the trend (last-vs-first slope) for a quick read.
  const slope = values[n - 1] - values[0];
  const stroke = slope > 5 ? "#4ad167" : slope < -5 ? "#ef6755" : "#aaa";
  const title = `Son ${n} skor: ${values.join(" → ")}`;
  return `
    <svg class="spark" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" role="img" aria-label="${title}">
      <title>${title}</title>
      <polyline points="${pts}" fill="none" stroke="${stroke}" stroke-width="1.5" stroke-linejoin="round"/>
      <circle cx="${(w).toFixed(1)}" cy="${lastY}" r="2" fill="${stroke}"/>
    </svg>
  `;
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
        <td>${sparkline(c.trend)}</td>
        ${withReplay ? `<td>${c.replayAvg != null ? `🔥 ${c.replayAvg}` : "—"}</td>` : ""}
      </tr>
    `;
  }

  if (top.length === 0) {
    $("topChannelsBody").innerHTML = `<tr><td colspan="6" class="empty">Henüz yeterli veri yok. En az 3 video skorlanmış kanallar burada görünecek.</td></tr>`;
  } else {
    $("topChannelsBody").innerHTML = top.map((c, i) => row(c, i, true)).join("");
  }

  if (bottom.length === 0) {
    $("bottomChannelsBody").innerHTML = `<tr><td colspan="5" class="empty">—</td></tr>`;
  } else {
    $("bottomChannelsBody").innerHTML = bottom.map((c, i) => row(c, i, false)).join("");
  }
}

// ===== New sections (confidence pie, penalty histogram, factor gap) =====

const PENALTY_LABELS = {
  CLICKBAIT_HIGH: "Clickbait — yüksek",
  CLICKBAIT_MEDIUM: "Clickbait — orta",
  HEAVY_SPONSOR: "Ağır sponsor (%30+)",
  MODERATE_SPONSOR: "Orta sponsor (%15+)",
  BOT_VIEW_SIGNAL: "Bot view şüphesi",
  DEARROW_LOCKED_TITLE: "DeArrow kilitli alt başlık",
  DEARROW_VOTED_TITLE: "DeArrow oy almış alt başlık",
  DEARROW_LOW_VOTE_TITLE: "DeArrow hafif eleştiri",
};

const FACTOR_LABELS = {
  engagement: "Engagement",
  sentiment: "Like sentiment (RYD)",
  discussion: "Discussion",
  channelPerf: "Channel performance",
  channelTrust: "Channel trust",
  replayValue: "Most Replayed",
  descriptionQuality: "Description",
};

function renderConfidencePie(entries) {
  const counts = { high: 0, medium: 0, low: 0, unknown: 0 };
  for (const e of entries) {
    const t = e?.confidenceTier;
    if (t === "high" || t === "medium" || t === "low") counts[t]++;
    else counts.unknown++;
  }
  const isEmpty = entries.length === 0;
  const total = entries.length || 1;
  // Conic-gradient pie chart — pure CSS, no library.
  const order = ["high", "medium", "low", "unknown"];
  const colors = { high: "#4ad167", medium: "#f0cf52", low: "#ef6755", unknown: "#666" };
  let cursor = 0;
  const stops = order.map((k) => {
    const pct = (counts[k] / total) * 100;
    const seg = `${colors[k]} ${cursor.toFixed(2)}% ${(cursor + pct).toFixed(2)}%`;
    cursor += pct;
    return seg;
  }).join(", ");
  const pie = $("confPie");
  pie.style.background = isEmpty ? "" : `conic-gradient(${stops})`;
  pie.dataset.empty = isEmpty ? "true" : "false";

  $("confLegend").innerHTML = order.map((k) => {
    const labels = { high: "Yüksek güven", medium: "Orta güven", low: "Düşük güven", unknown: "Bilinmiyor" };
    const n = counts[k];
    const pct = Math.round((n / total) * 100);
    return `<span class="conf-chip" style="--c:${colors[k]}">${labels[k]}: <strong>${n}</strong> (${pct}%)</span>`;
  }).join("");
}

function renderPenaltyList(entries) {
  const counts = {};
  let totalWithAny = 0;
  for (const e of entries) {
    const codes = Array.isArray(e?.penaltyCodes) ? e.penaltyCodes : [];
    if (codes.length > 0) totalWithAny++;
    for (const c of codes) counts[c] = (counts[c] || 0) + 1;
  }
  const ranked = Object.entries(counts).sort((a, b) => b[1] - a[1]);
  if (ranked.length === 0) {
    $("penaltyList").innerHTML = `<p class="empty">Henüz penaltı kaydı yok — ya hiç ağır sponsor / clickbait yakalanmadı, ya da kanal cache'in bu özelliklerden önce dolmuş (eski entry'ler penaltı bilgisi taşımıyor).</p>`;
    return;
  }
  const total = entries.length || 1;
  const max = ranked[0][1];
  $("penaltyList").innerHTML = `
    <div class="penalty-summary">${totalWithAny} / ${total} video en az bir penaltı aldı (${Math.round(totalWithAny / total * 100)}%).</div>
    ${ranked.map(([code, n]) => {
      const label = PENALTY_LABELS[code] || code;
      const widthPct = (n / max) * 100;
      const sharePct = Math.round((n / total) * 100);
      return `
        <div class="penalty-row">
          <span class="penalty-label">${escapeHtml(label)}</span>
          <span class="penalty-bar"><span class="penalty-fill" style="width:${widthPct}%"></span></span>
          <span class="penalty-count"><strong>${n}</strong> (${sharePct}%)</span>
        </div>
      `;
    }).join("")}
  `;
}

function renderFactorGap(entries) {
  const counts = {};
  let totalKnown = 0;
  for (const e of entries) {
    if (!Array.isArray(e?.missingFactors)) continue;
    totalKnown++;
    for (const f of e.missingFactors) counts[f] = (counts[f] || 0) + 1;
  }
  if (totalKnown === 0) {
    $("factorGap").innerHTML = `<p class="empty">Faktör eksiklik verisi henüz birikmedi. Yeni skorlanan videolarda dolacak.</p>`;
    return;
  }
  const allFactors = Object.keys(FACTOR_LABELS);
  const rows = allFactors
    .map((f) => ({ f, n: counts[f] || 0 }))
    .sort((a, b) => b.n - a.n);
  $("factorGap").innerHTML = `
    <div class="penalty-summary">${totalKnown} video analiz edildi. Bar = bu faktörün eksik olduğu video oranı (ne kadar düşükse o kadar iyi).</div>
    ${rows.map(({ f, n }) => {
      const pct = Math.round((n / totalKnown) * 100);
      const tier = pct >= 50 ? "danger" : pct >= 20 ? "warn" : "ok";
      return `
        <div class="penalty-row">
          <span class="penalty-label">${escapeHtml(FACTOR_LABELS[f])}</span>
          <span class="penalty-bar"><span class="penalty-fill" data-tier="${tier}" style="width:${pct}%"></span></span>
          <span class="penalty-count"><strong>${n}</strong> (${pct}%)</span>
        </div>
      `;
    }).join("")}
  `;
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
  const limit = quota?.limit || DAILY_QUOTA_LIMIT;
  const remaining = Math.max(0, limit - used);
  const pct = Math.round((used / limit) * 100);
  const day = quota?.date || "—";
  $("quotaStats").innerHTML = `
    <div class="cache-item"><strong>${used.toLocaleString("tr-TR")} / ${limit.toLocaleString("tr-TR")}</strong> <span class="kind">bugün kullanılan</span></div>
    <div class="cache-item"><strong>${remaining.toLocaleString("tr-TR")}</strong> <span class="kind">kalan</span></div>
    <div class="cache-item"><strong>${pct}%</strong> <span class="kind">doluluk</span></div>
    <div class="cache-item"><strong>${escapeHtml(day)}</strong> <span class="kind">quota günü (PT)</span></div>
  `;
}

function renderTimeSaved(ts) {
  if (!$("kpiSavedTotal")) return;
  const totalSec = ts?.totalSec || 0;
  const monthSec = ts?.thisMonthSec || 0;
  const sponsorSec = Math.round(ts?.sponsorSec || 0);
  const sponsorCount = ts?.sponsorCount || 0;
  const valleySec = Math.round(ts?.valleySec || 0);
  const valleyCount = ts?.valleyCount || 0;
  $("kpiSavedTotal").textContent = formatSavedDuration(totalSec);
  $("kpiSavedMonth").textContent = formatSavedDuration(monthSec);
  $("kpiSavedMonthLabel").textContent = ts?.thisMonthKey ? `Bu ay (${ts.thisMonthKey})` : "Bu ay";
  $("kpiSavedSponsor").textContent = formatSavedDuration(sponsorSec);
  $("kpiSavedSponsorLabel").textContent = `SponsorBlock (${sponsorCount.toLocaleString("tr-TR")} atlama)`;
  $("kpiSavedValley").textContent = formatSavedDuration(valleySec);
  $("kpiSavedValleyLabel").textContent = `Valley hız (${valleyCount.toLocaleString("tr-TR")} bölüm)`;
}

async function refresh() {
  try {
    const { idx, cache, quota, timeSaved, settings } = await loadAll();
    if (settings.themeMode && ["light", "dark", "auto"].includes(settings.themeMode)) {
      document.documentElement.setAttribute("data-theme", settings.themeMode);
      try { localStorage.setItem("yqs:options:theme", settings.themeMode); } catch {}
    }
    const thresholds = settings.thresholds || DEFAULT_THRESHOLDS;
    const { channels, allScores, allEntries } = computeChannelStats(idx);
    renderKPIs(allScores, channels);
    renderTimeSaved(timeSaved);
    renderHistogram(allScores, thresholds);
    renderConfidencePie(allEntries);
    renderPenaltyList(allEntries);
    renderFactorGap(allEntries);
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
