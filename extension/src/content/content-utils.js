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
  };
})(globalThis);
