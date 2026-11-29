// Which lines of a roll-up caption window the subtitle overlay shows.
// Loaded as a content script before content-script.js, which reaches it
// through globalThis.yqsCaptionRollup; tools/unit loads it in a node:vm context.
//
// YouTube paints auto-generated (ASR) captions word by word into a roll-up
// window (.ytp-caption-window-rollup): each spoken line is a
// .caption-visual-line and new words go onto the last one. YouTube trims that
// window to two lines by measuring it, but our suppress CSS hides it with
// display: none, so it can no longer measure and never trims: on a real video
// the window held 25 lines after 50 seconds. The overlay therefore picks the
// lines itself, in pages: a page fills up to PAGE_LINES lines, and the line
// after that starts a fresh page instead of scrolling the old one up.
(function (root) {
  "use strict";

  const PAGE_LINES = 2;

  // lines: the window's visual lines, oldest first, compared by identity
  // (DOM nodes in the content script, strings in tests). pageStart: the line
  // the current page began with, or null. Returns the index in lines where
  // the page to show starts, or -1 when there are no lines.
  function rollupPageStart(lines, pageStart) {
    const n = lines.length;
    if (n === 0) return -1;
    const i = pageStart == null ? -1 : lines.indexOf(pageStart);
    // First look at this window, or YouTube dropped the page's first line
    // (window cleared, seek): show the newest lines that fit in one page.
    if (i === -1) return Math.max(0, n - PAGE_LINES);
    // Lines past the current page start new pages of the same size, so
    // several lines arriving at once still land on a page boundary.
    return i + Math.floor((n - 1 - i) / PAGE_LINES) * PAGE_LINES;
  }

  root.yqsCaptionRollup = { PAGE_LINES, rollupPageStart };
})(globalThis);
