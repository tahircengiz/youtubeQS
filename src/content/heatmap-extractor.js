// Runs in the page's main world (injected via <script> from the content script,
// declared in web_accessible_resources). Reads window.ytInitialData on every
// watch-page navigation and forwards heatmap markers to the content script via
// window.postMessage. No network requests — purely reads data the page already
// loaded for itself.
(() => {
  const SOURCE = "yqs-heatmap";

  function findHeatmapMarkers(data) {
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

  function currentWatchVideoId() {
    if (location.pathname !== "/watch") return null;
    return new URLSearchParams(location.search).get("v");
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

  function reportFor(videoId) {
    if (!videoId) return;
    try {
      const data = window.ytInitialData;
      if (!data) return;
      const raw = findHeatmapMarkers(data);
      if (raw && raw.length > 0) {
        const markers = leanMarkers(raw);
        window.postMessage({ source: SOURCE, videoId, present: true, markers }, "*");
      } else {
        window.postMessage({ source: SOURCE, videoId, present: false }, "*");
      }
    } catch (_e) {
      // YouTube may change the data shape — fail silently so the rest of the
      // extension keeps working without heatmap data.
    }
  }

  let lastReported = null;
  let pollCount = 0;
  let pollTimer = null;

  function maybeReport() {
    const id = currentWatchVideoId();
    if (!id) { lastReported = null; return; }
    if (id === lastReported) return;
    if (!window.ytInitialData) return;
    lastReported = id;
    reportFor(id);
  }

  function startPollAfterNavigation() {
    if (pollTimer) clearInterval(pollTimer);
    pollCount = 0;
    pollTimer = setInterval(() => {
      pollCount++;
      maybeReport();
      if (pollCount > 20 || lastReported === currentWatchVideoId()) {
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
