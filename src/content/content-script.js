(() => {
  const BADGE_CLASS = "yqs-badge";
  const BADGE_ATTR = "data-yqs-id";
  const BADGE_STATE_ATTR = "data-yqs-state";
  const WATCH_PANEL_CLASS = "yqs-watch-panel";
  const HIDDEN_CLASS = "yqs-card-hidden";
  const DEBOUNCE_MS = 350;
  const MAX_BATCH_PER_REQUEST = 50;

  const WATCH_TITLE_SELECTORS = [
    "ytd-watch-metadata div#title h1",
    "ytd-watch-flexy div#title h1",
    "#above-the-fold #title h1",
    "ytd-watch-metadata h1.ytd-watch-metadata",
  ];

  const CARD_TAG_RE = /^(YTD-RICH-ITEM-RENDERER|YTD-VIDEO-RENDERER|YTD-GRID-VIDEO-RENDERER|YTD-COMPACT-VIDEO-RENDERER|YT-LOCKUP-VIEW-MODEL)$/;

  const THUMBNAIL_CHILD_SELECTOR = [
    "yt-thumbnail-view-model",
    "yt-collection-thumbnail-view-model",
    "ytd-thumbnail",
    "ytd-playlist-thumbnail",
    "yt-image",
    "img",
  ].join(",");

  const TITLE_ANCHOR_IDS = new Set(["video-title-link", "video-title", "title", "channel-name", "avatar-link", "author-text", "owner-name"]);
  const SHORTS_HREF_RE = /\/shorts\//;
  const WATCH_HREF_RE = /\/watch\?v=([A-Za-z0-9_-]{8,})/;

  const FACTOR_LABELS = {
    engagement: "Engagement",
    sentiment: "Like sentiment",
    discussion: "Discussion",
    channelPerf: "Channel perf.",
    channelTrust: "Channel trust",
    replayValue: "Most Replayed",
    descriptionQuality: "Description",
  };
  const FACTOR_ORDER = ["engagement", "sentiment", "discussion", "channelPerf", "channelTrust", "replayValue", "descriptionQuality"];

  console.log("[yqs] content script loaded on", location.href);

  // Inject the page-world heatmap extractor so we can read window.ytInitialData
  // (content scripts run in an isolated world). One-shot per document.
  (function injectHeatmapExtractor() {
    if (document.querySelector('script[data-yqs="heatmap-extractor"]')) return;
    try {
      const s = document.createElement("script");
      s.dataset.yqs = "heatmap-extractor";
      s.src = chrome.runtime.getURL("src/content/heatmap-extractor.js");
      s.onload = () => s.remove();
      (document.head || document.documentElement).appendChild(s);
    } catch (err) {
      console.warn("[yqs] heatmap extractor inject failed:", err);
    }
  })();

  window.addEventListener("message", (event) => {
    if (event.source !== window) return;
    const d = event.data;
    if (!d || d.source !== "yqs-heatmap" || !d.videoId) return;
    try {
      chrome.runtime.sendMessage({
        type: "HEATMAP_REPORT",
        videoId: d.videoId,
        present: !!d.present,
        markers: d.present ? d.markers : null,
      }, () => { void chrome.runtime.lastError; });
    } catch (_e) { /* ignore */ }
  });

  // ===== Settings cache (read from chrome.storage.sync) =====

  let settings = {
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
  const yqsHiddenCards = new Set();
  const WATCHED_CLASS = "yqs-card-watched-hidden";
  const PARTIAL_CLASS = "yqs-card-partial-watched";
  const BLOCKED_CLASS = "yqs-card-channel-blocked";

  function reapplyAllFiltersOnAll() {
    reapplyHideFilter();
    applyWatchPanelCollapse();
    document.querySelectorAll("." + BADGE_CLASS).forEach((badge) => {
      const data = badge.__yqsData;
      const card = findCardContainer(badge);
      if (data && card) applyBlockedClass(card, data.channelId);
      if (data) {
        const isFav = data.channelId && (settings.favoriteChannels || []).includes(data.channelId);
        if (isFav) badge.setAttribute("data-yqs-fav", "true"); else badge.removeAttribute("data-yqs-fav");
        if (data.score !== null && data.score !== undefined && !data.error && !data.unscorable) {
          badge.innerHTML = isFav
            ? '<span class="yqs-fav-star">★</span><span class="yqs-score-num">' + data.score + '</span>'
            : '<span class="yqs-score-num">' + data.score + '</span>';
        }
      }
    });
    const links = document.querySelectorAll("a[href*='/watch?v=']");
    for (const link of links) {
      if (!isThumbnailLink(link)) continue;
      const card = findCardContainer(link);
      const pct = getWatchedProgress(link);
      applyWatchedClass(card, pct);
    }
  }

  chrome.storage.sync.get("yqs_settings", (res) => {
    Object.assign(settings, res?.yqs_settings || {});
    reapplyAllFiltersOnAll();
  });
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "sync" || !changes.yqs_settings) return;
    Object.assign(settings, changes.yqs_settings.newValue || {});
    reapplyAllFiltersOnAll();
  });

  function applyWatchPanelCollapse() {
    document.querySelectorAll("." + WATCH_PANEL_CLASS).forEach((panel) => {
      panel.classList.toggle("yqs-collapsed", !!settings.watchPanelCollapsed);
    });
  }

  function toggleWatchPanelCollapsed() {
    const next = !settings.watchPanelCollapsed;
    settings.watchPanelCollapsed = next;
    chrome.storage.sync.get("yqs_settings", (res) => {
      const current = res?.yqs_settings || {};
      chrome.storage.sync.set({ yqs_settings: { ...current, watchPanelCollapsed: next } });
    });
    applyWatchPanelCollapse();
  }

  document.addEventListener("click", (e) => {
    const btn = e.target.closest(".yqs-wp-toggle");
    if (!btn) return;
    e.preventDefault();
    e.stopPropagation();
    toggleWatchPanelCollapsed();
  }, true);

  // ===== Utilities =====

  function escapeHtml(str) {
    if (str === null || str === undefined) return "";
    return String(str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function extractVideoId(href) {
    if (!href) return null;
    const m = href.match(WATCH_HREF_RE);
    return m ? m[1] : null;
  }

  function formatCount(n) {
    if (n === null || n === undefined || isNaN(n)) return "—";
    if (n >= 1e9) return (n / 1e9).toFixed(1) + "B";
    if (n >= 1e6) return (n / 1e6).toFixed(1) + "M";
    if (n >= 1e3) return (n / 1e3).toFixed(1) + "K";
    return String(n);
  }

  function formatDuration(sec) {
    if (!sec || isNaN(sec)) return null;
    const h = Math.floor(sec / 3600);
    const m = Math.floor((sec % 3600) / 60);
    const s = sec % 60;
    if (h > 0) return `${h}:${String(m).padStart(2,"0")}:${String(s).padStart(2,"0")}`;
    return `${m}:${String(s).padStart(2,"0")}`;
  }

  function confidenceLabel(tier) {
    return tier === "high" ? "Yüksek güven"
      : tier === "medium" ? "Orta güven"
      : tier === "low" ? "Düşük güven" : "Güven bilinmiyor";
  }

  function countryFlag(code) {
    if (!code || typeof code !== "string" || code.length !== 2) return "";
    const c = code.toUpperCase();
    if (!/^[A-Z]{2}$/.test(c)) return "";
    const A = 0x1F1E6;
    try {
      return String.fromCodePoint(A + c.charCodeAt(0) - 65, A + c.charCodeAt(1) - 65);
    } catch {
      return "";
    }
  }

  function parseTopicUrl(url) {
    if (!url || typeof url !== "string") return null;
    const m = url.match(/\/wiki\/([^/?#]+)/);
    if (!m) return null;
    try {
      const decoded = decodeURIComponent(m[1]);
      return decoded.replace(/_/g, " ").replace(/\s+\([^)]*\)\s*$/, "").trim();
    } catch {
      return null;
    }
  }

  function uniqueTopics(urls, limit = 3) {
    if (!Array.isArray(urls) || urls.length === 0) return [];
    const seen = new Set();
    const out = [];
    for (const u of urls) {
      const name = parseTopicUrl(u);
      if (!name) continue;
      const key = name.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(name);
      if (out.length >= limit) break;
    }
    return out;
  }

  function isShortsLink(anchor) {
    return SHORTS_HREF_RE.test(anchor.getAttribute("href") || "");
  }

  // Skip thumbnails that are far outside the viewport. Long YouTube feeds can
  // have 100+ off-screen cards; scanning them all on every mutation wastes API
  // quota and slows scoring of cards the user actually sees. The margin lets
  // us pre-score cards just outside the viewport so they're ready when the
  // user scrolls.
  const VIEWPORT_PRESCAN_MARGIN = 600;

  function isNearViewport(rect) {
    return rect.bottom > -VIEWPORT_PRESCAN_MARGIN
        && rect.top < window.innerHeight + VIEWPORT_PRESCAN_MARGIN;
  }

  function isThumbnailLink(anchor) {
    if (TITLE_ANCHOR_IDS.has(anchor.id)) return false;
    if (anchor.closest("h1, h2, h3, h4, ytd-channel-name, #channel-name, #text-container")) return false;
    const rect = anchor.getBoundingClientRect();
    if (rect.width < 100 || rect.height < 60) return false;
    const ratio = rect.width / rect.height;
    if (ratio < 1.2 || ratio > 2.5) return false;
    if (!isNearViewport(rect)) return false;
    if (!anchor.querySelector(THUMBNAIL_CHILD_SELECTOR)) return false;
    return true;
  }

  function findCardContainer(el) {
    let card = null;
    let cur = el.parentElement;
    while (cur && cur.tagName !== "BODY") {
      if (CARD_TAG_RE.test(cur.tagName)) card = cur;
      cur = cur.parentElement;
    }
    return card;
  }

  function getWatchedProgress(thumbLink) {
    const candidates = thumbLink.querySelectorAll(
      "#progress, .ytd-thumbnail-overlay-resume-playback-renderer #progress, " +
      ".ytThumbnailOverlayProgressBarHostWatchedProgressBarSegmentFilled, " +
      ".YtThumbnailOverlayProgressBarHostWatchedProgressBarSegmentFilled"
    );
    for (const el of candidates) {
      const w = el.style.width || "";
      const pct = parseFloat(w);
      if (!isNaN(pct) && pct > 0) return pct;
      const attr = el.getAttribute("progress") || el.dataset.progress;
      if (attr) {
        const p = parseFloat(attr);
        if (!isNaN(p)) return p * (p <= 1 ? 100 : 1);
      }
    }
    return 0;
  }

  function applyWatchedClass(card, pct) {
    if (!card) return;
    card.classList.remove(WATCHED_CLASS, PARTIAL_CLASS);
    if (pct >= (settings.hideWatchedThreshold || 90)) {
      if (settings.hideWatched) card.classList.add(WATCHED_CLASS);
      else if (settings.dimWatched) card.classList.add(PARTIAL_CLASS);
    } else if (pct > 5 && settings.dimWatched) {
      card.classList.add(PARTIAL_CLASS);
    }
  }

  function applyBlockedClass(card, channelId) {
    if (!card) return;
    if (channelId && (settings.blockedChannels || []).includes(channelId)) {
      card.classList.add(BLOCKED_CLASS);
    } else {
      card.classList.remove(BLOCKED_CLASS);
    }
  }

  function shouldHide(data) {
    if (!settings.hideFilterEnabled) return false;
    if (data.score === null || data.score === undefined) return false;
    if (data.score < settings.hideBelowScore) return true;
    if (settings.hideLowConfidence && data.confidenceTier === "low") return true;
    return false;
  }

  function applyHideFilter(badge, data) {
    const card = findCardContainer(badge);
    if (!card) return;
    if (shouldHide(data)) {
      card.classList.add(HIDDEN_CLASS);
      yqsHiddenCards.add(card);
      card.__yqsData = data;
    } else {
      card.classList.remove(HIDDEN_CLASS);
      yqsHiddenCards.delete(card);
    }
  }

  function reapplyHideFilter() {
    for (const card of [...yqsHiddenCards]) {
      const data = card.__yqsData;
      if (!data) {
        card.classList.remove(HIDDEN_CLASS);
        yqsHiddenCards.delete(card);
        continue;
      }
      if (!shouldHide(data)) {
        card.classList.remove(HIDDEN_CLASS);
        yqsHiddenCards.delete(card);
      }
    }
    document.querySelectorAll("." + BADGE_CLASS).forEach((badge) => {
      const data = badge.__yqsData;
      if (!data) return;
      if (shouldHide(data)) applyHideFilter(badge, data);
    });
  }

  // ===== HTML tooltip =====

  let tooltipEl = null;
  let hideTooltipTimer = null;
  function ensureTooltipEl() {
    if (tooltipEl && document.body.contains(tooltipEl)) return tooltipEl;
    tooltipEl = document.createElement("div");
    tooltipEl.id = "yqs-tooltip";
    document.body.appendChild(tooltipEl);
    return tooltipEl;
  }

  function buildFactorRowsHTML(factors, used, effectiveWeights) {
    const rows = [];
    for (const key of FACTOR_ORDER) {
      const f = factors?.[key];
      const score = f?.score;
      const has = score !== null && score !== undefined;
      const pct = has ? Math.max(0, Math.min(100, score)) : 0;
      const weight = effectiveWeights?.[key];
      const weightLabel = weight ? ` ${Math.round(weight * 100)}%` : "";
      rows.push(`
        <div class="yqs-tt-factor" data-missing="${has ? "false" : "true"}">
          <span class="yqs-tt-factor-label">${escapeHtml(FACTOR_LABELS[key])}${weightLabel}</span>
          <span class="yqs-tt-factor-bar"><span class="yqs-tt-factor-fill" style="width:${pct}%"></span></span>
          <span class="yqs-tt-factor-val">${has ? Math.round(score) : "—"}</span>
        </div>
      `);
    }
    return rows.join("");
  }

  function buildTooltipHTML(data) {
    if (!data) return "";
    if (data.error) {
      const msg = data.error === "NO_API_KEY" ? "API key girilmemiş — ayarlardan ekleyin"
        : data.error === "QUOTA_EXCEEDED" ? "Günlük API quota aşıldı"
        : "Veri çekilemedi";
      return `<div class="yqs-tt-title">⚠️ Hata</div><div class="yqs-tt-channel">${escapeHtml(msg)}</div>`;
    }

    const tier = data.tier || "gray";
    const scoreText = data.score !== null && data.score !== undefined ? String(data.score)
      : data.unscorable === "LIVE" ? "LIVE"
      : data.unscorable === "LOW_VIEWS" ? "—"
      : "—";

    const confTier = data.confidenceTier || "low";
    const confLabel = confidenceLabel(confTier);
    const confValue = typeof data.confidence === "number" ? data.confidence : "?";

    const factors = data.details?.factors;
    const effectiveWeights = data.details?.effectiveWeights;
    const used = data.details?.usedFactors;

    const clickbait = data.details?.clickbait;
    let clickbaitHTML = "";
    if (clickbait && clickbait.tier !== "low") {
      const tierLabel = clickbait.tier === "high" ? "Yüksek" : "Orta";
      const tierColor = clickbait.tier === "high" ? "#ee8b6a" : "#f4cd6a";
      const topFlags = (clickbait.flags || []).slice(0, 3).map(f => `<div class="yqs-tt-penalty-reason">· ${escapeHtml(f.note)}</div>`).join("");
      clickbaitHTML = `<div class="yqs-tt-flag" style="color:${tierColor}">🎣 Clickbait riski: <strong>${tierLabel}</strong> (${clickbait.score}/100)${topFlags}</div>`;
    }

    const sb = data.details?.sponsorSummary;
    let sponsorHTML = "";
    if (sb && sb.segmentCount > 0) {
      const adSec = Math.round(sb.sponsorAdSeconds || 0);
      const adMin = Math.floor(adSec / 60), adS = adSec % 60;
      const adTime = adMin > 0 ? `${adMin}:${String(adS).padStart(2, "0")}` : `${adS}sn`;
      const pct = sb.sponsorAdPct ? Math.round(sb.sponsorAdPct * 100) : null;
      const color = (sb.sponsorAdPct || 0) >= 0.20 ? "#ee8b6a" : (sb.sponsorAdPct || 0) >= 0.08 ? "#f4cd6a" : "#aaa";
      const pctText = pct !== null ? ` (%${pct})` : "";
      if (sb.sponsorAdSeconds > 0) {
        sponsorHTML = `<div class="yqs-tt-flag" style="color:${color}">🛒 Sponsor/reklam: <strong>${adTime}</strong>${pctText}</div>`;
      } else if (sb.segmentCount > 0) {
        sponsorHTML = `<div class="yqs-tt-flag" style="color:#aaa">📍 ${sb.segmentCount} SB segment (intro/outro)</div>`;
      }
    }

    const penalty = data.details?.penalties;
    let penaltyHTML = "";
    if (penalty && penalty.penalty > 0) {
      const items = penalty.reasons.map(r => `<div class="yqs-tt-penalty-reason">· ${escapeHtml(r.note)}</div>`).join("");
      penaltyHTML = `<div class="yqs-tt-penalty">⚠️ Toplam penaltı: −${penalty.penalty}${items}</div>`;
    }

    const ageDays = data.details?.ageDays;
    const ageLabel = ageDays !== null && ageDays !== undefined ? `${ageDays} gün önce` : null;

    let statsParts = [
      `📺 ${formatCount(data.viewCount)} view`,
      `👍 ${formatCount(data.likeCount)}`,
      `💬 ${formatCount(data.commentCount)}`,
    ];
    if (ageLabel) statsParts.push(`📅 ${ageLabel}`);

    let scorableInfoHTML = "";
    if (data.unscorable) {
      const reasons = {
        LIVE: "Canlı yayın — skor hesaplanamaz",
        LOW_VIEWS: "Yetersiz view (< 100)",
        INSUFFICIENT_DATA: "Yetersiz veri",
      };
      scorableInfoHTML = `<div class="yqs-tt-meta">ℹ ${escapeHtml(reasons[data.unscorable] || data.unscorable)}</div>`;
    }

    const flag = countryFlag(data.channelCountry);
    const videoTopics = uniqueTopics(data.videoTopics, 4);
    const channelTopics = uniqueTopics(data.channelTopics, 3);
    const allTopics = uniqueTopics([...(data.videoTopics || []), ...(data.channelTopics || [])], 4);
    const topicsHTML = allTopics.length > 0
      ? `<div class="yqs-tt-topics">${allTopics.map(t => `<span class="yqs-tt-topic">${escapeHtml(t)}</span>`).join("")}</div>`
      : "";

    return `
      <div class="yqs-tt-title">${escapeHtml(data.title || "—")}</div>
      <div class="yqs-tt-channel">${flag ? flag + " " : ""}${escapeHtml(data.channelTitle || "")}</div>
      ${topicsHTML}
      <div class="yqs-tt-score-row">
        <div class="yqs-tt-score" data-score-tier="${tier}">${scoreText}</div>
        <div class="yqs-tt-confidence">
          <div class="yqs-tt-confidence-label" data-tier="${confTier}">${confLabel}</div>
          <div>Güven: ${confValue}/100</div>
        </div>
      </div>
      <div class="yqs-tt-factors">${buildFactorRowsHTML(factors, used, effectiveWeights)}</div>
      ${clickbaitHTML}
      ${sponsorHTML}
      ${penaltyHTML}
      <div class="yqs-tt-stats">${statsParts.map(s => `<span>${s}</span>`).join("")}</div>
      ${scorableInfoHTML}
    `;
  }

  function positionTooltip(anchor) {
    const tt = ensureTooltipEl();
    const ar = anchor.getBoundingClientRect();
    tt.style.left = "0px";
    tt.style.top = "0px";
    const tr = tt.getBoundingClientRect();
    const margin = 8;
    let x = ar.left;
    let y = ar.bottom + margin;
    if (x + tr.width > window.innerWidth - 12) x = window.innerWidth - tr.width - 12;
    if (x < 12) x = 12;
    if (y + tr.height > window.innerHeight - 12) {
      const above = ar.top - tr.height - margin;
      y = above >= 12 ? above : Math.max(12, window.innerHeight - tr.height - 12);
    }
    tt.style.left = x + "px";
    tt.style.top = y + "px";
  }

  function showTooltip(badge) {
    const data = badge.__yqsData;
    if (!data) return;
    if (hideTooltipTimer) { clearTimeout(hideTooltipTimer); hideTooltipTimer = null; }
    const tt = ensureTooltipEl();
    tt.innerHTML = buildTooltipHTML(data);
    tt.setAttribute("data-visible", "true");
    positionTooltip(badge);
  }

  function hideTooltip() {
    if (!tooltipEl) return;
    if (hideTooltipTimer) return;
    hideTooltipTimer = setTimeout(() => {
      hideTooltipTimer = null;
      if (tooltipEl) tooltipEl.removeAttribute("data-visible");
    }, 80);
  }

  document.addEventListener("mouseover", (e) => {
    const badge = e.target.closest("." + BADGE_CLASS);
    if (!badge) return;
    showTooltip(badge);
  }, true);
  document.addEventListener("mouseout", (e) => {
    const badge = e.target.closest("." + BADGE_CLASS);
    if (!badge) return;
    const next = e.relatedTarget && e.relatedTarget.closest && e.relatedTarget.closest("." + BADGE_CLASS);
    if (next === badge) return;
    hideTooltip();
  }, true);
  window.addEventListener("scroll", hideTooltip, true);

  // ===== Thumbnail badges =====

  function ensureBadge(anchor, videoId) {
    if (anchor.getAttribute(BADGE_ATTR) === videoId) {
      return anchor.querySelector(":scope > ." + BADGE_CLASS);
    }
    const existing = anchor.querySelector(":scope > ." + BADGE_CLASS);
    if (existing) existing.remove();

    const badge = document.createElement("div");
    badge.className = BADGE_CLASS;
    badge.setAttribute(BADGE_STATE_ATTR, "loading");
    badge.textContent = "…";
    const cs = getComputedStyle(anchor);
    if (cs.position === "static") anchor.style.position = "relative";
    anchor.appendChild(badge);

    anchor.setAttribute(BADGE_ATTR, videoId);
    return badge;
  }

  function renderBadge(badge, data) {
    if (!badge) return;
    badge.__yqsData = data;

    if (!data || data.error) {
      badge.setAttribute(BADGE_STATE_ATTR, "error");
      badge.removeAttribute("data-score-tier");
      badge.removeAttribute("data-yqs-confidence");
      const err = data && data.error;
      if (err === "NO_API_KEY") badge.textContent = "?";
      else if (err === "QUOTA_EXCEEDED") badge.textContent = "!";
      else badge.textContent = "—";
      return;
    }
    if (data.unscorable) {
      badge.setAttribute(BADGE_STATE_ATTR, "data");
      badge.removeAttribute("data-score-tier");
      badge.removeAttribute("data-yqs-confidence");
      const labels = { LIVE: "LIVE", LOW_VIEWS: "—", INSUFFICIENT_DATA: "—" };
      badge.textContent = labels[data.unscorable] || "—";
      return;
    }
    badge.setAttribute(BADGE_STATE_ATTR, "data");
    if (data.tier) badge.setAttribute("data-score-tier", data.tier);
    else badge.removeAttribute("data-score-tier");
    if (data.confidenceTier) badge.setAttribute("data-yqs-confidence", data.confidenceTier);
    else badge.removeAttribute("data-yqs-confidence");
    const isFav = data.channelId && (settings.favoriteChannels || []).includes(data.channelId);
    if (isFav) badge.setAttribute("data-yqs-fav", "true"); else badge.removeAttribute("data-yqs-fav");
    badge.innerHTML = isFav
      ? '<span class="yqs-fav-star">★</span><span class="yqs-score-num">' + data.score + '</span>'
      : '<span class="yqs-score-num">' + data.score + '</span>';

    const card = findCardContainer(badge);
    applyBlockedClass(card, data.channelId);
    applyHideFilter(badge, data);
  }

  function findThumbnailLinks() {
    const candidates = document.querySelectorAll("a[href*='/watch?v=']");
    const out = [];
    for (const a of candidates) {
      if (isShortsLink(a)) continue;
      if (!isThumbnailLink(a)) continue;
      out.push(a);
    }
    return out;
  }

  const pendingBadges = new Map();

  let scanLogged = false;
  function scanCards() {
    const links = findThumbnailLinks();
    const toFetch = [];

    if (!scanLogged) {
      console.log("[yqs] first scan:", links.length, "thumbnail link(s) found");
      scanLogged = true;
    }

    for (const link of links) {
      const videoId = extractVideoId(link.getAttribute("href"));
      if (!videoId) continue;

      const card = findCardContainer(link);
      const watchedPct = getWatchedProgress(link);
      applyWatchedClass(card, watchedPct);

      const previousId = link.getAttribute(BADGE_ATTR);
      if (previousId === videoId) {
        const badge = link.querySelector(":scope > ." + BADGE_CLASS);
        if (badge && badge.getAttribute(BADGE_STATE_ATTR) === "data") continue;
        if (badge && badge.getAttribute(BADGE_STATE_ATTR) === "loading") continue;
      }
      const badge = ensureBadge(link, videoId);
      if (!badge) continue;
      const list = pendingBadges.get(videoId) || [];
      list.push(badge);
      pendingBadges.set(videoId, list);
      toFetch.push(videoId);
    }

    if (toFetch.length > 0) {
      const unique = [...new Set(toFetch)];
      console.log("[yqs] requesting scores for", unique.length, "video(s)");
      for (let i = 0; i < unique.length; i += MAX_BATCH_PER_REQUEST) {
        requestScores(unique.slice(i, i + MAX_BATCH_PER_REQUEST));
      }
    }
  }

  function requestScores(videoIds) {
    try {
      chrome.runtime.sendMessage({ type: "SCORE_REQUEST", videoIds }, (response) => {
        if (chrome.runtime.lastError) {
          console.warn("[yqs] sendMessage error:", chrome.runtime.lastError.message);
          return;
        }
        if (!response || !response.ok) {
          console.warn("[yqs] SCORE_REQUEST failed:", response?.error, response?.code);
          return;
        }
        applyScores(response.scores || {});
      });
    } catch (err) {
      console.warn("[yqs] sendMessage threw:", err);
    }
  }

  const DEARROW_THUMB_BASE = "https://dearrow-thumb.ajay.app/api/v1/getThumbnail";

  function applyDearrowThumbnail(badge, videoId, alt) {
    if (!alt) return;
    // Community voted for the YouTube default — leave the original thumb.
    if (alt.useYouTubeDefault) return;
    if (typeof alt.timestamp !== "number" || !Number.isFinite(alt.timestamp)) return;

    const link = badge.closest("a[href*='/watch?v=']");
    if (!link) return;
    if (link.dataset.yqsDearrowThumb === videoId) return; // already swapped

    const img = link.querySelector("img");
    if (!img) return;

    // Save originals so the onerror handler (and future revert) can restore.
    if (img.dataset.yqsOrigSrc === undefined) {
      img.dataset.yqsOrigSrc = img.src || "";
      img.dataset.yqsOrigSrcset = img.srcset || "";
    }
    const url = `${DEARROW_THUMB_BASE}?videoID=${encodeURIComponent(videoId)}&time=${encodeURIComponent(alt.timestamp)}`;
    img.onerror = () => {
      // DeArrow service / keyframe missing → quietly revert to the YouTube thumb.
      if (img.dataset.yqsOrigSrc) {
        img.src = img.dataset.yqsOrigSrc;
        img.srcset = img.dataset.yqsOrigSrcset || "";
      }
      img.onerror = null;
    };
    img.src = url;
    img.srcset = ""; // YouTube's responsive srcset would otherwise undo us
    link.dataset.yqsDearrowThumb = videoId;
  }

  function applyScores(scores) {
    for (const [videoId, data] of Object.entries(scores)) {
      const badges = pendingBadges.get(videoId) || [];
      const altThumb = data?.details?.dearrow?.alternativeThumbnail;
      for (const badge of badges) {
        if (!document.body.contains(badge)) continue;
        renderBadge(badge, data);
        if (settings.useDeArrowThumbnails && altThumb) {
          applyDearrowThumbnail(badge, videoId, altThumb);
        }
      }
      pendingBadges.delete(videoId);
      if (videoId === currentWatchVideoId()) {
        renderWatchPanel(videoId, data);
        const sb = data?.details?.sponsorSummary;
        if (sb && sb.segments && sb.segments.length > 0) {
          renderSponsorTimeline(videoId, sb.segments, data?.details?.durationSec || sb.durationSeconds || 0);
        }
      }
    }
  }

  // ===== Watch page detail panel =====

  function currentWatchVideoId() {
    if (location.pathname !== "/watch") return null;
    return new URLSearchParams(location.search).get("v");
  }

  function getPlayerWidth() {
    const candidates = [
      "#movie_player",
      "ytd-player",
      "#ytd-player",
      ".html5-video-player",
      "#player-container-outer",
      "#player",
    ];
    for (const sel of candidates) {
      const el = document.querySelector(sel);
      if (!el) continue;
      const w = el.getBoundingClientRect().width;
      if (w > 200) return w;
    }
    return null;
  }

  function syncWatchPanelWidth() {
    const panels = document.querySelectorAll("." + WATCH_PANEL_CLASS);
    if (panels.length === 0) return;
    const w = getPlayerWidth();
    panels.forEach((p) => {
      if (w) p.style.maxWidth = w + "px";
      else p.style.maxWidth = "";
    });
  }

  window.addEventListener("resize", syncWatchPanelWidth, { passive: true });

  let playerResizeObserver = null;
  function attachPlayerResizeObserver() {
    if (!window.ResizeObserver) return;
    const candidates = ["#movie_player", "ytd-player", "#ytd-player"];
    let player = null;
    for (const sel of candidates) {
      player = document.querySelector(sel);
      if (player) break;
    }
    if (!player) return;
    if (playerResizeObserver) {
      try { playerResizeObserver.disconnect(); } catch {}
    }
    playerResizeObserver = new ResizeObserver(() => syncWatchPanelWidth());
    playerResizeObserver.observe(player);
  }

  function ensureWatchPanel(videoId) {
    if (!videoId) return null;
    let title = null;
    for (const sel of WATCH_TITLE_SELECTORS) {
      title = document.querySelector(sel);
      if (title) break;
    }
    if (!title) return null;
    const container = title.parentElement;
    if (!container) return null;
    let panel = container.querySelector("." + WATCH_PANEL_CLASS);
    if (panel && panel.dataset.videoId === videoId) {
      syncWatchPanelWidth();
      return panel;
    }
    if (panel) panel.remove();

    panel = document.createElement("div");
    panel.className = WATCH_PANEL_CLASS + (settings.watchPanelCollapsed ? " yqs-collapsed" : "");
    panel.dataset.videoId = videoId;
    panel.setAttribute(BADGE_STATE_ATTR, "loading");
    panel.innerHTML = `
      <button class="yqs-wp-toggle" type="button" aria-label="Detayları aç/kapa" title="Detayları aç/kapa">
        <span class="yqs-wp-toggle-label"></span>
        <span class="yqs-wp-toggle-icon">⌃</span>
      </button>
      <div class="yqs-wp-header">
        <div class="yqs-wp-score">…</div>
        <div class="yqs-wp-summary">
          <div class="yqs-wp-summary-label">Yükleniyor…</div>
          <div class="yqs-wp-summary-conf">Skor hesaplanıyor</div>
        </div>
      </div>
    `;
    container.insertBefore(panel, title.nextSibling);
    syncWatchPanelWidth();
    setTimeout(syncWatchPanelWidth, 500);
    setTimeout(syncWatchPanelWidth, 1500);
    attachPlayerResizeObserver();
    return panel;
  }

  function buildWatchPanelHTML(data) {
    const tier = data.tier || "gray";
    const confTier = data.confidenceTier || "low";
    const scoreText = data.score !== null && data.score !== undefined ? String(data.score)
      : data.unscorable === "LIVE" ? "LIVE"
      : "—";

    const factors = data.details?.factors;
    const effectiveWeights = data.details?.effectiveWeights;
    const used = data.details?.usedFactors;

    const factorRows = FACTOR_ORDER.map(key => {
      const f = factors?.[key];
      const score = f?.score;
      const has = score !== null && score !== undefined;
      const pct = has ? Math.max(0, Math.min(100, score)) : 0;
      const weight = effectiveWeights?.[key];
      const weightLabel = weight ? ` ${Math.round(weight * 100)}%` : "";
      return `
        <div class="yqs-wp-factor" data-missing="${has ? "false" : "true"}">
          <span class="yqs-wp-factor-label">${escapeHtml(FACTOR_LABELS[key])}${weightLabel}</span>
          <span class="yqs-wp-factor-bar"><span class="yqs-wp-factor-fill" style="width:${pct}%"></span></span>
          <span class="yqs-wp-factor-val">${has ? Math.round(score) : "—"}</span>
        </div>
      `;
    }).join("");

    const clickbait = data.details?.clickbait;
    let clickbaitHTML = "";
    if (clickbait) {
      const tierLabel = clickbait.tier === "high" ? "Yüksek risk"
        : clickbait.tier === "medium" ? "Orta risk"
        : "Düşük risk";
      const tierClass = clickbait.tier === "low" ? "ok" : clickbait.tier === "medium" ? "warn" : "danger";
      const flags = (clickbait.flags || []).slice(0, 4).map(f => `<li>${escapeHtml(f.note)}</li>`).join("");
      clickbaitHTML = `
        <div class="yqs-wp-section yqs-wp-clickbait" data-tier="${tierClass}">
          <div class="yqs-wp-section-head">
            <span class="yqs-wp-section-title">🎣 Clickbait analizi</span>
            <span class="yqs-wp-section-badge">${tierLabel} · ${clickbait.score}/100</span>
          </div>
          ${flags ? `<ul class="yqs-wp-flag-list">${flags}</ul>` : `<div class="yqs-wp-section-note">Başlıkta clickbait sinyali tespit edilmedi.</div>`}
        </div>
      `;
    }

    const sb = data.details?.sponsorSummary;
    let sponsorHTML = "";
    if (sb) {
      const adSec = Math.round(sb.sponsorAdSeconds || 0);
      const adMin = Math.floor(adSec / 60), adS = adSec % 60;
      const adTime = adMin > 0 ? `${adMin}:${String(adS).padStart(2, "0")}` : `${adS}sn`;
      const pct = sb.sponsorAdPct !== null ? Math.round(sb.sponsorAdPct * 100) : null;
      const tierClass = (sb.sponsorAdPct || 0) >= 0.20 ? "danger" : (sb.sponsorAdPct || 0) >= 0.08 ? "warn" : "ok";
      const catLines = Object.entries(sb.byCategory || {}).map(([cat, info]) => {
        const label = sb.categoryLabels?.[cat] || cat;
        const sec = Math.round(info.seconds);
        const minS = Math.floor(sec / 60), s = sec % 60;
        const t = minS > 0 ? `${minS}:${String(s).padStart(2, "0")}` : `${s}sn`;
        return `<li>${escapeHtml(label)} — <strong>${t}</strong> (${info.count} segment)</li>`;
      }).join("");
      const headLine = sb.segmentCount === 0
        ? "SponsorBlock'ta segment kaydı yok"
        : `Sponsor/reklam: <strong>${adTime}</strong>${pct !== null ? ` (%${pct})` : ""}`;
      sponsorHTML = `
        <div class="yqs-wp-section yqs-wp-sponsor" data-tier="${tierClass}">
          <div class="yqs-wp-section-head">
            <span class="yqs-wp-section-title">🛒 SponsorBlock</span>
            <span class="yqs-wp-section-badge">${sb.segmentCount} segment</span>
          </div>
          <div class="yqs-wp-section-note">${headLine}</div>
          ${catLines ? `<ul class="yqs-wp-flag-list">${catLines}</ul>` : ""}
        </div>
      `;
    }

    const penalty = data.details?.penalties;
    let penaltyHTML = "";
    if (penalty && penalty.penalty > 0) {
      const items = penalty.reasons.map(r => `<div class="yqs-wp-penalty-reason">· ${escapeHtml(r.note)}</div>`).join("");
      penaltyHTML = `<div class="yqs-wp-penalty">⚠️ Toplam penaltı skoru: −${penalty.penalty}${items}</div>`;
    }

    const dearrow = data.details?.dearrow;
    let dearrowHTML = "";
    if (dearrow && dearrow.hasData && dearrow.alternativeTitle) {
      const t = dearrow.alternativeTitle;
      const lockedBadge = t.locked ? " · 🔒" : "";
      const tierClass = t.locked ? "danger" : t.votes >= 5 ? "warn" : "ok";
      dearrowHTML = `
        <div class="yqs-wp-section yqs-wp-dearrow" data-tier="${tierClass}">
          <div class="yqs-wp-section-head">
            <span class="yqs-wp-section-title">🏷️ DeArrow</span>
            <span class="yqs-wp-section-badge">${t.votes} oy${lockedBadge}</span>
          </div>
          <div class="yqs-wp-section-note">Alternatif başlık: <em>"${escapeHtml(t.text)}"</em></div>
        </div>
      `;
    }

    const heatmap = data.details?.heatmap;
    let heatmapHTML = "";
    if (heatmap && heatmap.hasHeatmap) {
      const peakLabel = heatmap.peakCount === 0
        ? "düz dağılım"
        : heatmap.peakCount === 1
        ? "1 belirgin hotspot"
        : `${heatmap.peakCount} hotspot`;
      const tierClass = heatmap.score >= 70 ? "ok" : heatmap.score >= 40 ? "warn" : "danger";
      heatmapHTML = `
        <div class="yqs-wp-section yqs-wp-replay" data-tier="${tierClass}">
          <div class="yqs-wp-section-head">
            <span class="yqs-wp-section-title">🔥 Most Replayed</span>
            <span class="yqs-wp-section-badge">${heatmap.score}/100</span>
          </div>
          <div class="yqs-wp-section-note">${peakLabel} · std ${heatmap.stdDev.toFixed(2)}</div>
        </div>
      `;
    }

    const durSec = data.details?.durationSec;
    const durLabel = formatDuration(durSec);
    const ageDays = data.details?.ageDays;

    const meta = [];
    meta.push(`<span>📺 <strong>${formatCount(data.viewCount)}</strong> view</span>`);
    meta.push(`<span>👍 <strong>${formatCount(data.likeCount)}</strong></span>`);
    meta.push(`<span>💬 <strong>${formatCount(data.commentCount)}</strong></span>`);
    if (durLabel) meta.push(`<span>⏱ <strong>${durLabel}</strong></span>`);
    if (ageDays !== null && ageDays !== undefined) meta.push(`<span>📅 <strong>${ageDays}</strong> gün önce</span>`);

    const sectionsHTML = (clickbaitHTML || sponsorHTML || heatmapHTML || dearrowHTML)
      ? `<div class="yqs-wp-sections-row">${clickbaitHTML}${sponsorHTML}${heatmapHTML}${dearrowHTML}</div>`
      : "";

    const flag = countryFlag(data.channelCountry);
    const allTopics = uniqueTopics([...(data.videoTopics || []), ...(data.channelTopics || [])], 5);
    const topicsHTML = allTopics.length > 0
      ? `<div class="yqs-wp-topics">${allTopics.map(t => `<span class="yqs-wp-topic">${escapeHtml(t)}</span>`).join("")}</div>`
      : "";
    const flagBadge = flag ? `<span class="yqs-wp-flag" title="${escapeHtml(data.channelCountry || "")}">${flag}</span>` : "";

    return `
      <button class="yqs-wp-toggle" type="button" aria-label="Detayları aç/kapa" title="Detayları aç/kapa">
        <span class="yqs-wp-toggle-label"></span>
        <span class="yqs-wp-toggle-icon">⌃</span>
      </button>
      <div class="yqs-wp-top-row">
        <div class="yqs-wp-header">
          <div class="yqs-wp-score" data-score-tier="${tier}">${scoreText}</div>
          <div class="yqs-wp-summary">
            <div class="yqs-wp-summary-label">${data.score !== null && data.score !== undefined ? `Kalite skoru: ${data.score} / 100` : "Skor hesaplanamadı"} ${flagBadge}</div>
            <div class="yqs-wp-summary-conf" data-tier="${confTier}">${confidenceLabel(confTier)} (${data.confidence ?? "?"}/100)</div>
            ${topicsHTML}
          </div>
        </div>
        <div class="yqs-wp-factors">${factorRows}</div>
      </div>
      ${sectionsHTML}
      ${penaltyHTML}
      <div class="yqs-wp-meta-row">${meta.join("")}</div>
    `;
  }

  function renderWatchPanel(videoId, data) {
    const panel = document.querySelector("." + WATCH_PANEL_CLASS + "[data-video-id='" + videoId + "']");
    if (!panel) return;
    const toggleHTML = `
      <button class="yqs-wp-toggle" type="button" aria-label="Detayları aç/kapa" title="Detayları aç/kapa">
        <span class="yqs-wp-toggle-label"></span>
        <span class="yqs-wp-toggle-icon">⌃</span>
      </button>
    `;
    if (!data || data.error) {
      panel.setAttribute(BADGE_STATE_ATTR, "error");
      const msg = data?.error === "NO_API_KEY" ? "API key girilmemiş"
        : data?.error === "QUOTA_EXCEEDED" ? "Günlük quota aşıldı"
        : "Veri çekilemedi";
      panel.innerHTML = toggleHTML + `
        <div class="yqs-wp-header">
          <div class="yqs-wp-score">—</div>
          <div class="yqs-wp-summary">
            <div class="yqs-wp-summary-label">⚠️ ${escapeHtml(msg)}</div>
          </div>
        </div>
      `;
      return;
    }
    if (data.unscorable) {
      panel.setAttribute(BADGE_STATE_ATTR, "data");
      const reasons = {
        LIVE: "🔴 Canlı yayın — skor hesaplanamaz",
        LOW_VIEWS: "Yetersiz view sayısı (< 100)",
        INSUFFICIENT_DATA: "Yetersiz veri",
      };
      panel.innerHTML = toggleHTML + `
        <div class="yqs-wp-header">
          <div class="yqs-wp-score">—</div>
          <div class="yqs-wp-summary">
            <div class="yqs-wp-summary-label">${escapeHtml(reasons[data.unscorable] || data.unscorable)}</div>
            <div class="yqs-wp-summary-conf">Skor şu an hesaplanamıyor</div>
          </div>
        </div>
        <div class="yqs-wp-meta-row">
          <span>📺 <strong>${formatCount(data.viewCount)}</strong> view</span>
          <span>👍 <strong>${formatCount(data.likeCount)}</strong></span>
          <span>💬 <strong>${formatCount(data.commentCount)}</strong></span>
        </div>
      `;
      return;
    }
    panel.setAttribute(BADGE_STATE_ATTR, "data");
    panel.innerHTML = buildWatchPanelHTML(data);
  }

  let lastWatchId = null;
  function checkWatchPage() {
    const videoId = currentWatchVideoId();
    if (!videoId) { lastWatchId = null; clearSponsorTimeline(); return; }
    if (videoId === lastWatchId) { ensureWatchPanel(videoId); return; }
    // ensureWatchPanel returns null when YouTube's title element isn't on the
    // page yet (early SPA navigation race). If we set lastWatchId before that
    // check we permanently lock out the score request — the next call hits the
    // videoId === lastWatchId branch and never retries. Commit lastWatchId only
    // after we successfully create the panel.
    const panel = ensureWatchPanel(videoId);
    if (!panel) return;
    lastWatchId = videoId;
    clearSponsorTimeline();
    requestScores([videoId]);
  }

  // ===== Sponsor timeline on video player =====

  const SB_COLORS = {
    sponsor: "rgba(255, 119, 0, 0.85)",
    selfpromo: "rgba(255, 170, 0, 0.85)",
    interaction: "rgba(0, 187, 255, 0.85)",
    intro: "rgba(0, 170, 255, 0.85)",
    outro: "rgba(160, 160, 255, 0.85)",
    preview: "rgba(170, 0, 170, 0.85)",
    music_offtopic: "rgba(0, 170, 0, 0.85)",
    filler: "rgba(136, 136, 136, 0.85)",
  };
  const SB_LABELS = {
    sponsor: "Sponsor reklam",
    selfpromo: "Self-promo",
    interaction: "Like/abone hatırlatma",
    intro: "Intro",
    outro: "Outro",
    preview: "Önizleme/recap",
    music_offtopic: "Müzik dışı",
    filler: "Filler/tangent",
  };

  let sponsorTimelineState = null;

  function clearSponsorTimeline() {
    document.querySelectorAll(".yqs-sb-segment").forEach((s) => s.remove());
    sponsorTimelineState = null;
  }

  function findProgressBar() {
    return document.querySelector(".ytp-progress-bar");
  }

  function findVideoElement() {
    return document.querySelector("video.html5-main-video, video.video-stream");
  }

  function renderSponsorTimeline(videoId, segments, durationSec) {
    if (!settings.enableSponsorTimeline) return;
    if (!segments || segments.length === 0) return;
    if (!durationSec || durationSec <= 0) {
      const v = findVideoElement();
      if (v && v.duration && !isNaN(v.duration)) durationSec = v.duration;
      else return;
    }

    const bar = findProgressBar();
    if (!bar) {
      sponsorTimelineState = { videoId, segments, duration: durationSec, retries: (sponsorTimelineState?.retries || 0) + 1 };
      if (sponsorTimelineState.retries < 20) {
        setTimeout(() => {
          if (videoId === currentWatchVideoId()) renderSponsorTimeline(videoId, segments, durationSec);
        }, 500);
      }
      return;
    }
    sponsorTimelineState = { videoId, segments, duration: durationSec, retries: 0 };

    bar.querySelectorAll(":scope > .yqs-sb-segment").forEach((s) => s.remove());

    for (const seg of segments) {
      const start = Math.max(0, seg.start || 0);
      const end = Math.min(durationSec, seg.end || 0);
      if (end <= start) continue;
      const leftPct = (start / durationSec) * 100;
      const widthPct = ((end - start) / durationSec) * 100;
      const el = document.createElement("div");
      el.className = "yqs-sb-segment";
      el.dataset.category = seg.category;
      el.style.cssText = `left:${leftPct}%; width:${widthPct}%; background:${SB_COLORS[seg.category] || "rgba(255,255,255,0.4)"}`;
      const dur = Math.round(end - start);
      el.title = `${SB_LABELS[seg.category] || seg.category} · ${dur}sn — atlamak için tıkla`;
      el.addEventListener("click", (e) => {
        e.preventDefault();
        e.stopPropagation();
        const v = findVideoElement();
        if (v) v.currentTime = end + 0.05;
      }, true);
      bar.appendChild(el);
    }
  }

  // ===== Channel hover card =====

  let channelCardEl = null;
  let channelCardHideTimer = null;
  let channelCardLoadToken = 0;

  function ensureChannelCard() {
    if (channelCardEl && document.body.contains(channelCardEl)) return channelCardEl;
    channelCardEl = document.createElement("div");
    channelCardEl.id = "yqs-channel-card";
    channelCardEl.addEventListener("mouseenter", () => {
      if (channelCardHideTimer) { clearTimeout(channelCardHideTimer); channelCardHideTimer = null; }
    });
    channelCardEl.addEventListener("mouseleave", () => hideChannelCard());
    document.body.appendChild(channelCardEl);
    return channelCardEl;
  }

  function positionChannelCard(anchor) {
    const card = ensureChannelCard();
    card.style.left = "0px";
    card.style.top = "0px";
    const ar = anchor.getBoundingClientRect();
    const cr = card.getBoundingClientRect();
    let x = ar.left;
    let y = ar.bottom + 8;
    if (x + cr.width > window.innerWidth - 12) x = window.innerWidth - cr.width - 12;
    if (x < 12) x = 12;
    if (y + cr.height > window.innerHeight - 12) {
      const above = ar.top - cr.height - 8;
      y = above >= 12 ? above : Math.max(12, window.innerHeight - cr.height - 12);
    }
    card.style.left = x + "px";
    card.style.top = y + "px";
  }

  function buildChannelCardHTML(info, fallbackTitle) {
    if (!info) return `<div class="yqs-cc-title">${escapeHtml(fallbackTitle || "Kanal")}</div><div class="yqs-cc-loading">Yükleniyor…</div>`;

    const ch = info.channel;
    const title = info.channelTitle || ch?.title || fallbackTitle || "Kanal";
    const flag = countryFlag(ch?.country);
    const subs = ch?.subscriberCount;
    const subsLabel = ch?.hiddenSubscriberCount ? "abone gizli" : (subs != null ? `${formatCount(subs)} abone` : "—");
    const ageYears = ch?.publishedAt
      ? ((Date.now() - new Date(ch.publishedAt).getTime()) / (365.25 * 86400000))
      : null;
    const ageLabel = ageYears != null ? `${ageYears.toFixed(1)}y` : "—";
    const videoCount = ch?.videoCount != null ? `${formatCount(ch.videoCount)} video` : "—";
    const channelTopics = uniqueTopics(ch?.topicCategories, 4);
    const topicsHTML = channelTopics.length > 0
      ? `<div class="yqs-cc-topics">${channelTopics.map(t => `<span class="yqs-cc-topic">${escapeHtml(t)}</span>`).join("")}</div>`
      : "";

    const avg = info.averageScore;
    const tierFor = (s) => s == null ? "gray" : s >= 75 ? "green" : s >= 55 ? "yellow" : s >= 35 ? "orange" : "red";
    const avgTier = tierFor(avg);

    const replayAvg = info.replayAverage;
    const replaySample = info.replaySampleSize || 0;
    const replayCoverage = info.replayCoverage;
    const replayTier = tierFor(replayAvg);
    const replayHTML = replayAvg != null
      ? `<div class="yqs-cc-avg">
           <div class="yqs-cc-avg-num" data-score-tier="${replayTier}">🔥 ${replayAvg}</div>
           <div class="yqs-cc-avg-label">${replaySample} videoda Most Replayed${replayCoverage != null ? ` (%${replayCoverage} kapsama)` : ""}</div>
         </div>`
      : "";

    const topItems = (info.topVideos || []).map((v) => `
      <li>
        <a class="yqs-cc-video-link" href="https://www.youtube.com/watch?v=${encodeURIComponent(v.videoId)}" target="_self">
          <span class="yqs-cc-video-score" data-score-tier="${tierFor(v.score)}">${v.score}</span>
          <span class="yqs-cc-video-title">${escapeHtml(v.title || v.videoId)}</span>
        </a>
      </li>
    `).join("");

    const cachedNote = info.cachedVideoCount > 0
      ? `${info.cachedVideoCount} eklenti-cached video ortalaması`
      : "Henüz cache'lenmiş video yok";

    const blockBtn = info.isBlocked
      ? `<button class="yqs-cc-btn" data-action="unblock">✕ Engeli kaldır</button>`
      : `<button class="yqs-cc-btn" data-action="block">🚫 Engelle</button>`;
    const favBtn = info.isFavorited
      ? `<button class="yqs-cc-btn yqs-cc-btn-fav active" data-action="unfav">★ Favori</button>`
      : `<button class="yqs-cc-btn yqs-cc-btn-fav" data-action="fav">☆ Favorile</button>`;

    return `
      <div class="yqs-cc-head">
        <div class="yqs-cc-title">${flag ? flag + " " : ""}${escapeHtml(title)}</div>
        <div class="yqs-cc-meta">${subsLabel} · ${ageLabel} · ${videoCount}${ch?.country ? " · " + escapeHtml(ch.country) : ""}</div>
        ${topicsHTML}
      </div>
      <div class="yqs-cc-row">
        <div class="yqs-cc-avg">
          <div class="yqs-cc-avg-num" data-score-tier="${avgTier}">${avg != null ? avg : "—"}</div>
          <div class="yqs-cc-avg-label">${cachedNote}</div>
        </div>
        ${replayHTML}
      </div>
      ${topItems ? `<div class="yqs-cc-section-title">En yüksek skorlu (cache):</div><ul class="yqs-cc-top-list">${topItems}</ul>` : ""}
      <div class="yqs-cc-actions">${blockBtn} ${favBtn}</div>
    `;
  }

  function showChannelCard(anchor, channelId, fallbackTitle) {
    if (!channelId) return;
    if (channelCardHideTimer) { clearTimeout(channelCardHideTimer); channelCardHideTimer = null; }
    const card = ensureChannelCard();
    const token = ++channelCardLoadToken;
    card.dataset.channelId = channelId;
    card.innerHTML = buildChannelCardHTML(null, fallbackTitle);
    card.setAttribute("data-visible", "true");
    positionChannelCard(anchor);

    chrome.runtime.sendMessage(
      { type: "GET_CHANNEL_INFO", channelId, fetchChannelData: true },
      (resp) => {
        if (token !== channelCardLoadToken) return;
        if (chrome.runtime.lastError) return;
        if (!resp || !resp.ok) return;
        card.innerHTML = buildChannelCardHTML(resp.info, fallbackTitle);
        positionChannelCard(anchor);
      }
    );
  }

  function hideChannelCard() {
    if (channelCardHideTimer) return;
    channelCardHideTimer = setTimeout(() => {
      channelCardHideTimer = null;
      if (channelCardEl) channelCardEl.removeAttribute("data-visible");
    }, 200);
  }

  function findChannelAnchorForLink(channelLink) {
    const card = findCardContainer(channelLink);
    if (!card) return null;
    const thumbLink = card.querySelector("a[href*='/watch?v=']");
    if (!thumbLink) return null;
    const badge = thumbLink.querySelector("." + BADGE_CLASS);
    const data = badge?.__yqsData;
    return data?.channelId || null;
  }

  document.addEventListener("mouseover", (e) => {
    const link = e.target.closest("a[href^='/@'], a[href*='/channel/']");
    if (!link) return;
    if (link.closest("." + BADGE_CLASS + ", #yqs-tooltip, #yqs-channel-card, ." + WATCH_PANEL_CLASS)) return;
    const channelId = findChannelAnchorForLink(link);
    if (!channelId) return;
    const fallbackTitle = (link.textContent || "").trim();
    showChannelCard(link, channelId, fallbackTitle);
  }, true);

  document.addEventListener("mouseout", (e) => {
    const link = e.target.closest("a[href^='/@'], a[href*='/channel/']");
    if (!link) return;
    if (e.relatedTarget && e.relatedTarget.closest && e.relatedTarget.closest("#yqs-channel-card")) return;
    hideChannelCard();
  }, true);

  document.addEventListener("click", (e) => {
    const btn = e.target.closest("#yqs-channel-card .yqs-cc-btn");
    if (!btn) return;
    e.preventDefault();
    e.stopPropagation();
    const channelId = channelCardEl?.dataset.channelId;
    if (!channelId) return;
    const action = btn.getAttribute("data-action");
    chrome.storage.sync.get("yqs_settings", (res) => {
      const cur = res?.yqs_settings || {};
      let blocked = [...(cur.blockedChannels || [])];
      let favs = [...(cur.favoriteChannels || [])];
      if (action === "block") {
        if (!blocked.includes(channelId)) blocked.push(channelId);
        favs = favs.filter((c) => c !== channelId);
      } else if (action === "unblock") {
        blocked = blocked.filter((c) => c !== channelId);
      } else if (action === "fav") {
        if (!favs.includes(channelId)) favs.push(channelId);
        blocked = blocked.filter((c) => c !== channelId);
      } else if (action === "unfav") {
        favs = favs.filter((c) => c !== channelId);
      }
      chrome.storage.sync.set({ yqs_settings: { ...cur, blockedChannels: blocked, favoriteChannels: favs } });
    });
  }, true);

  // ===== Main loop =====

  let scanTimer = null;
  function scheduleScan() {
    if (scanTimer) return;
    scanTimer = setTimeout(() => {
      scanTimer = null;
      try { scanCards(); checkWatchPage(); }
      catch (e) { console.warn("[yqs] scan failed:", e); }
    }, DEBOUNCE_MS);
  }

  const observer = new MutationObserver(() => scheduleScan());
  observer.observe(document.body, { childList: true, subtree: true });

  // Scrolling alone doesn't trigger MutationObserver (YouTube reuses the same
  // <a> elements and just translates them), so cards becoming newly-visible
  // would otherwise miss scoring until the next unrelated DOM change. Hook a
  // throttled rescan to scroll so the prescan margin can do its job.
  let scrollScanTimer = null;
  window.addEventListener("scroll", () => {
    if (scrollScanTimer) return;
    scrollScanTimer = setTimeout(() => {
      scrollScanTimer = null;
      scheduleScan();
    }, 250);
  }, { passive: true });

  scheduleScan();
})();
