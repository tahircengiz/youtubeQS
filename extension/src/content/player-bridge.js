// Runs in the page's main world (injected via <script> from the content
// script, declared in web_accessible_resources). The reason we need it:
//
// YouTube's <video> player exposes a higher-level API on the container
// element (`#movie_player`): setPlaybackRate / getPlaybackRate /
// getAvailablePlaybackRates. Calling these updates YouTube's INTERNAL state,
// which then drives the speed indicator in YouTube's settings menu and any
// other in-page UI surface.
//
// Content scripts run in an isolated JS world. They share the DOM with the
// page but NOT page-installed expando functions. So content scripts can read
// `#movie_player` as a DOM element but `el.setPlaybackRate` is undefined from
// that side. Setting `video.playbackRate` directly works (it's a standard
// HTMLMediaElement property) but YouTube's UI doesn't observe it.
//
// This bridge listens for postMessages from the content script and forwards
// the call into the player's native API. Pattern mirrors heatmap-extractor.js.
(() => {
  const SOURCE = "yqs-player-bridge";

  function findPlayer() {
    return document.querySelector("#movie_player")
        || document.querySelector(".html5-video-player");
  }

  function setRate(rate) {
    const p = findPlayer();
    if (!p || typeof p.setPlaybackRate !== "function") {
      // Last-resort fallback so the speed still changes, even if YT UI won't sync.
      const v = document.querySelector("video.html5-main-video, video.video-stream");
      if (v) {
        try { v.playbackRate = rate; } catch (_) { /* ignore */ }
      }
      return false;
    }
    try {
      p.setPlaybackRate(rate);
      return true;
    } catch (_) {
      return false;
    }
  }

  window.addEventListener("message", (event) => {
    if (event.source !== window || event.origin !== window.location.origin) return;
    const d = event.data;
    if (!d || d.source !== "yqs-player" || d.cmd !== "setRate") return;
    const ok = setRate(Number(d.rate));
    // Echo back so the content script can confirm the bridge is alive.
    window.postMessage({ source: SOURCE, cmd: "setRateAck", rate: d.rate, ok }, window.location.origin);
  });

  // Mark presence so the content script can detect "bridge ready" before
  // sending its first command.
  window.postMessage({ source: SOURCE, cmd: "ready" }, window.location.origin);
})();
