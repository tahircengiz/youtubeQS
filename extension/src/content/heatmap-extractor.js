// Runs in the page's main world (injected via <script> from the content script,
// declared in web_accessible_resources). Forwards Most Replayed heatmap data
// to the content script via window.postMessage. No network requests.
//
// Source order (highest fidelity first):
//   1. ytInitialData.frameworkUpdates.entityBatchUpdate.mutations — original
//      structured path. Stopped working on some videos late 2025 when YouTube
//      changed where they ship the marker list.
//   2. Deep recursive scan of ytInitialData / ytInitialPlayerResponse for any
//      object with markerType === "MARKER_TYPE_HEATMAP". Catches relocations.
//   3. Parse the rendered .ytp-heat-map-svg path with getPointAtLength() and
//      synthesize ~100 evenly-spaced markers. Lower fidelity (YouTube renders
//      a smoothed Bezier with ~7 control points) but enough for valley
//      detection, auto-chapters, and a decent score signal.
(() => {
  const SOURCE = "yqs-heatmap";
  const BUCKET_COUNT = 100;

  function currentWatchVideoId() {
    if (location.pathname !== "/watch") return null;
    return new URLSearchParams(location.search).get("v");
  }

  function findHeatmapStructured(data) {
    const mutations = data && data.frameworkUpdates
      && data.frameworkUpdates.entityBatchUpdate
      && data.frameworkUpdates.entityBatchUpdate.mutations;
    if (!Array.isArray(mutations)) return null;
    for (const m of mutations) {
      const list = m && m.payload && m.payload.macroMarkersListEntity
        && m.payload.macroMarkersListEntity.markersList;
      if (list && list.markerType === "MARKER_TYPE_HEATMAP") {
        return Array.isArray(list.markers) ? list.markers : [];
      }
    }
    return null;
  }

  function findHeatmapDeep(root) {
    if (!root || typeof root !== "object") return null;
    const visited = new WeakSet();
    function walk(obj, depth) {
      if (!obj || typeof obj !== "object" || depth > 12) return null;
      if (visited.has(obj)) return null;
      visited.add(obj);
      if (obj.markerType === "MARKER_TYPE_HEATMAP" && Array.isArray(obj.markers)) {
        return obj.markers;
      }
      for (const k in obj) {
        try {
          const r = walk(obj[k], depth + 1);
          if (r) return r;
        } catch { /* foreign access errors */ }
      }
      return null;
    }
    return walk(root, 0);
  }

  function leanMarkers(markers) {
    const out = [];
    for (const m of markers) {
      const r = m && m.heatMarkerRenderer ? m.heatMarkerRenderer : m;
      const value = Number(r && r.heatMarkerIntensityScoreNormalized != null
        ? r.heatMarkerIntensityScoreNormalized
        : r && r.intensityScoreNormalized);
      if (!Number.isFinite(value)) continue;
      out.push({
        startMs: Number((r && (r.timeRangeStartMillis ?? r.startMillis)) || 0),
        durMs: Number((r && (r.markerDurationMillis ?? r.durationMillis)) || 0),
        value,
      });
    }
    return out;
  }

  function videoDurationSec() {
    const v = document.querySelector("video.html5-main-video, video.video-stream");
    if (v && Number.isFinite(v.duration) && v.duration > 0) return v.duration;
    const ls = parseInt(window.ytplayer?.config?.args?.length_seconds || "0", 10);
    if (ls > 0) return ls;
    // Fallback: parse the visible duration label
    const lbl = document.querySelector(".ytp-time-duration");
    if (lbl) {
      const p = lbl.textContent.split(":").map(Number);
      if (p.length === 3) return p[0]*3600 + p[1]*60 + p[2];
      if (p.length === 2) return p[0]*60 + p[1];
    }
    return null;
  }

  // Sample the rendered heatmap SVG and synthesize evenly-spaced markers.
  // YouTube renders intensity as a Bezier curve in a 1000×100 viewBox where
  // x ∈ [0, 1000] maps linearly to video time and y ∈ [0, 100] is inverted
  // intensity (y=0 → high, y=100 → low). Using getPointAtLength gives us a
  // dense walk along the actual stroke, so we can bucket samples by x.
  function extractFromSvg() {
    const path = document.querySelector(".ytp-heat-map-svg path");
    if (!path || typeof path.getTotalLength !== "function") return null;
    let total;
    try { total = path.getTotalLength(); } catch { return null; }
    if (!Number.isFinite(total) || total <= 0) return null;

    const lengthSec = videoDurationSec();
    if (!lengthSec || lengthSec <= 0) return null;

    const buckets = new Array(BUCKET_COUNT).fill(0).map(() => ({ sum: 0, n: 0 }));
    const STEPS = 1500;
    for (let i = 0; i <= STEPS; i++) {
      let pt;
      try { pt = path.getPointAtLength((i / STEPS) * total); } catch { continue; }
      const xNorm = pt.x / 1000;
      if (xNorm < 0 || xNorm > 1.001) continue;
      const intensity = Math.max(0, Math.min(1, (100 - pt.y) / 100));
      const idx = Math.min(BUCKET_COUNT - 1, Math.max(0, Math.floor(xNorm * BUCKET_COUNT)));
      buckets[idx].sum += intensity;
      buckets[idx].n += 1;
    }
    // Fill empty buckets via linear interpolation between neighbors so the
    // analyzer doesn't see fake zero-intensity dips.
    const values = buckets.map(b => b.n > 0 ? b.sum / b.n : null);
    for (let k = 0; k < BUCKET_COUNT; k++) {
      if (values[k] != null) continue;
      let l = k - 1; while (l >= 0 && values[l] == null) l--;
      let r = k + 1; while (r < BUCKET_COUNT && values[r] == null) r++;
      values[k] = (l >= 0 && r < BUCKET_COUNT) ? (values[l] + values[r]) / 2
                : (l >= 0) ? values[l]
                : (r < BUCKET_COUNT) ? values[r]
                : 0;
    }
    const bucketMs = (lengthSec * 1000) / BUCKET_COUNT;
    const markers = [];
    for (let i = 0; i < BUCKET_COUNT; i++) {
      markers.push({
        startMs: Math.round(i * bucketMs),
        durMs: Math.round(bucketMs),
        value: values[i],
      });
    }
    return markers;
  }

  function reportFor(videoId) {
    if (!videoId) return false;
    try {
      const data = window.ytInitialData;
      // Tier 1: structured path (original, fastest when present)
      let raw = data ? findHeatmapStructured(data) : null;
      if (!raw || raw.length === 0) {
        // Tier 2: deep search ytInitialData + ytInitialPlayerResponse
        raw = findHeatmapDeep(window.ytInitialData)
            || findHeatmapDeep(window.ytInitialPlayerResponse);
      }
      if (raw && raw.length > 0) {
        const markers = leanMarkers(raw);
        if (markers.length >= 10) {
          window.postMessage({ source: SOURCE, videoId, present: true, markers, via: "json" }, window.location.origin);
          return true;
        }
      }
      // Tier 3: parse the rendered SVG (works whenever Most Replayed is visible
      // on the page, regardless of where YouTube stashes the raw data).
      const svgMarkers = extractFromSvg();
      if (svgMarkers && svgMarkers.length >= 10) {
        window.postMessage({ source: SOURCE, videoId, present: true, markers: svgMarkers, via: "svg" }, window.location.origin);
        return true;
      }
      // Nothing yet — keep polling.
      return false;
    } catch (_e) {
      return false;
    }
  }

  let lastReported = null;
  let pollCount = 0;
  let pollTimer = null;

  function maybeReport() {
    const id = currentWatchVideoId();
    if (!id) { lastReported = null; return; }
    if (id === lastReported) return;
    // We no longer require ytInitialData specifically — SVG fallback works
    // even before/without it. But there's nothing useful to do until at least
    // one source is plausibly available.
    if (!window.ytInitialData && !document.querySelector(".ytp-heat-map-svg path")) return;
    const ok = reportFor(id);
    if (ok) lastReported = id;
  }

  function reportAbsent() {
    const id = currentWatchVideoId();
    if (!id || id === lastReported) return;
    try {
      window.postMessage({ source: SOURCE, videoId: id, present: false }, window.location.origin);
      lastReported = id;
    } catch {}
  }

  function startPollAfterNavigation() {
    if (pollTimer) clearInterval(pollTimer);
    pollCount = 0;
    pollTimer = setInterval(() => {
      pollCount++;
      maybeReport();
      if (lastReported === currentWatchVideoId()) {
        clearInterval(pollTimer);
        pollTimer = null;
      } else if (pollCount > 30) {
        // Gave up — emit a "no heatmap" so the extension stops waiting and
        // can render the watch panel without Most Replayed.
        reportAbsent();
        clearInterval(pollTimer);
        pollTimer = null;
      }
    }, 500);
  }

  // Initial pass + SPA navigation hooks.
  startPollAfterNavigation();
  document.addEventListener("yt-navigate-finish", () => {
    lastReported = null;
    startPollAfterNavigation();
  });
  document.addEventListener("yt-page-data-updated", maybeReport);
})();
