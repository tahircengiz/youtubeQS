// Pure helpers for content-script.js (loaded via manifest before content-script.js).
// Exposed on globalThis.yqsUtils so content scripts stay bundler-free and
// helpers can be tested cleanly in Node or browser harnesses.
(function (root) {
  "use strict";

  const SHORTS_HREF_RE = /\/shorts\//;
  const WATCH_HREF_RE = /\/watch\?v=([A-Za-z0-9_-]{8,})/;
  const SKIPPABLE_SB_CATEGORIES = ["sponsor", "selfpromo", "intro", "outro", "interaction", "preview", "filler"];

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

  function isShortsLink(anchor) {
    return SHORTS_HREF_RE.test(anchor.getAttribute("href") || "");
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
    if (h > 0) return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
    return `${m}:${String(s).padStart(2, "0")}`;
  }

  function buildSparklineHTML(values) {
    if (!Array.isArray(values) || values.length < 2) return "";
    const w = 92, h = 22;
    const n = values.length;
    const step = w / (n - 1);
    const pts = values.map((v, i) => {
      const x = (i * step).toFixed(1);
      const y = (h - (Math.max(0, Math.min(100, v)) / 100) * h).toFixed(1);
      return `${x},${y}`;
    }).join(" ");
    const last = values[n - 1];
    const lastY = (h - (Math.max(0, Math.min(100, last)) / 100) * h).toFixed(1);
    const slope = values[n - 1] - values[0];
    const stroke = slope > 5 ? "#4ad167" : slope < -5 ? "#ef6755" : "#bbb";
    const title = `Son ${n} skor: ${values.join(" → ")}`;
    return `
      <svg class="yqs-cc-spark" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" role="img" aria-label="${escapeHtml(title)}">
        <title>${escapeHtml(title)}</title>
        <polyline points="${pts}" fill="none" stroke="${stroke}" stroke-width="1.5" stroke-linejoin="round"/>
        <circle cx="${w}" cy="${lastY}" r="2.2" fill="${stroke}"/>
      </svg>
    `;
  }

  function isMusicLikeContent(data) {
    if (!data) return false;
    if (data?.details?.categoryId === "10") return true;
    const topics = [
      ...(data.videoTopics || []),
      ...(data.channelTopics || []),
    ];
    for (const t of topics) {
      if (typeof t !== "string") continue;
      if (/\/wiki\/[^?#]*[Mm]usic/.test(t)) return true;
      if (/\/wiki\/Concert(_|$)/.test(t)) return true;
    }
    return false;
  }

  function realWatchTime(durSec, sb) {
    if (!durSec || durSec <= 0) return null;
    if (!sb || !sb.byCategory) return null;
    let skip = 0;
    for (const cat of SKIPPABLE_SB_CATEGORIES) {
      skip += sb.byCategory[cat]?.seconds || 0;
    }
    if (skip < 10) return null;
    const real = Math.max(0, durSec - skip);
    return { realSec: Math.round(real), savedSec: Math.round(skip) };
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

  function tierForScore(score, thresholds) {
    if (score === null || score === undefined) return "gray";
    const th = thresholds || { green: 80, yellow: 50, orange: 30 };
    if (score >= (th.green ?? 80)) return "green";
    if (score >= (th.yellow ?? 50)) return "yellow";
    if (score >= (th.orange ?? 30)) return "orange";
    return "red";
  }

  // Case-folding that treats Turkish İ/I/ı/i equivalently so "istanbul"
  // matches "İSTANBUL" and "ıstanbul" alike.
  function normalizeFilterText(str) {
    if (!str || typeof str !== "string") return "";
    return str
      .replace(/İ/g, "i")
      .replace(/I/g, "i")
      .replace(/ı/g, "i")
      .toLowerCase()
      .replace(/\s+/g, " ")
      .trim();
  }

  // Matches a video's title (or DeArrow alternative title) and Wikipedia topic
  // tags against user-configured blockedKeywords and blockedTopics.
  function matchesContentFilter(data, blockedKeywords, blockedTopics) {
    if (!data) return { blocked: false, reason: null, match: null };
    const kws = Array.isArray(blockedKeywords) ? blockedKeywords : [];
    if (kws.length > 0) {
      const titleNorm = normalizeFilterText(data.title || "");
      const altNorm = normalizeFilterText(data?.details?.dearrow?.alternativeTitle?.text || "");
      for (const kw of kws) {
        const needle = normalizeFilterText(kw);
        if (!needle) continue;
        if ((titleNorm && titleNorm.includes(needle)) || (altNorm && altNorm.includes(needle))) {
          return { blocked: true, reason: "keyword", match: kw };
        }
      }
    }
    const topics = Array.isArray(blockedTopics) ? blockedTopics : [];
    if (topics.length > 0) {
      const videoTopicNames = uniqueTopics([
        ...(data.videoTopics || []),
        ...(data.channelTopics || []),
      ], 16).map(normalizeFilterText);
      for (const rawTopic of topics) {
        const needle = normalizeFilterText(rawTopic);
        if (!needle) continue;
        if (videoTopicNames.some((t) => t === needle || t.includes(needle))) {
          return { blocked: true, reason: "topic", match: rawTopic };
        }
      }
    }
    return { blocked: false, reason: null, match: null };
  }

  function formatSavedDuration(sec) {
    const s = Math.max(0, Math.round(Number(sec) || 0));
    if (s < 60) return `${s} sn`;
    const totalMin = Math.floor(s / 60);
    if (totalMin < 60) {
      const remSec = s % 60;
      return totalMin < 5 && remSec > 0 ? `${totalMin} dk ${remSec} sn` : `${totalMin} dk`;
    }
    const h = Math.floor(totalMin / 60);
    const m = totalMin % 60;
    return m > 0 ? `${h} sa ${m} dk` : `${h} sa`;
  }

  // Evaluates in-page quick-filter chips (all / green / noclickbait / nosponsor / favorites).
  function matchesQuickFilter(data, filterKey, settings) {
    if (!filterKey || filterKey === "all") return true;
    if (!data || data.error || data.unscorable || typeof data.score !== "number") return false;
    if (filterKey === "green") {
      const greenMin = settings?.thresholds?.green ?? 80;
      return data.score >= greenMin;
    }
    if (filterKey === "noclickbait") {
      const tier = data.details?.clickbait?.tier || data.details?.clickbait?.level;
      if (tier === "high" || tier === "medium") return false;
      if (data.details?.dearrow?.alternativeTitle) return false;
      return true;
    }
    if (filterKey === "nosponsor") {
      const sponsorCount = data.details?.sponsorSummary?.byCategory?.sponsor?.count || 0;
      return sponsorCount === 0;
    }
    if (filterKey === "favorites") {
      const favs = settings?.favoriteChannels;
      return !!(data.channelId && Array.isArray(favs) && favs.includes(data.channelId));
    }
    return true;
  }

  // Aggregates scored playlist video data into a summary card model (zero extra API cost).
  function summarizePlaylistScores(entries) {
    const list = Array.isArray(entries) ? entries : [];
    const scored = [];
    let totalDurationSec = 0;
    let savedSec = 0;
    let clickbaitCount = 0;
    let sponsorCount = 0;

    for (const item of list) {
      if (!item || item.error || item.unscorable) continue;
      const score = item.score;
      if (typeof score === "number" && Number.isFinite(score)) {
        scored.push({
          videoId: item.videoId || item.id || "",
          title: item.title || item.videoId || "",
          score,
        });
      }
      const dur = Number(item.durationSec ?? item.details?.durationSec ?? item.details?.sponsorSummary?.durationSeconds ?? 0);
      if (Number.isFinite(dur) && dur > 0) totalDurationSec += dur;
      const sb = item.sponsorSummary || item.details?.sponsorSummary;
      if (sb && sb.byCategory) {
        let itemSkip = 0;
        for (const cat of SKIPPABLE_SB_CATEGORIES) {
          itemSkip += sb.byCategory[cat]?.seconds || 0;
        }
        if (dur > 0) itemSkip = Math.min(dur, itemSkip);
        savedSec += itemSkip;
        if ((sb.byCategory.sponsor?.count || 0) > 0) sponsorCount++;
      }
      const cb = item.clickbait || item.details?.clickbait;
      const cbTier = cb?.tier || cb?.level;
      const da = item.dearrow || item.details?.dearrow;
      if (cbTier === "high" || cbTier === "medium" || da?.alternativeTitle) {
        clickbaitCount++;
      }
    }

    const avgScore = scored.length > 0
      ? Math.round(scored.reduce((s, v) => s + v.score, 0) / scored.length)
      : null;
    const roundedTotal = Math.round(totalDurationSec);
    const roundedSaved = Math.round(savedSec);
    const topVideos = scored
      .slice()
      .sort((a, b) => b.score - a.score)
      .slice(0, 3);

    return {
      count: scored.length,
      avgScore,
      totalDurationSec: roundedTotal,
      savedSec: roundedSaved,
      realDurationSec: Math.max(0, roundedTotal - roundedSaved),
      clickbaitCount,
      sponsorCount,
      topVideos,
    };
  }

  root.yqsUtils = {
    SKIPPABLE_SB_CATEGORIES,
    escapeHtml,
    extractVideoId,
    isShortsLink,
    formatCount,
    formatDuration,
    buildSparklineHTML,
    isMusicLikeContent,
    realWatchTime,
    confidenceLabel,
    countryFlag,
    parseTopicUrl,
    uniqueTopics,
    tierForScore,
    normalizeFilterText,
    matchesContentFilter,
    formatSavedDuration,
    matchesQuickFilter,
    summarizePlaylistScores,
  };
})(globalThis);
