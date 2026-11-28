# youtubeQS smoke tests

Browser-based smoke tests for the pure logic modules (currently the heatmap
analyzer, plus replicated decision logic for the watch-panel helpers that live
inside the content-script IIFE and can't be imported directly).

## Run via Claude Code

The smoke test is wired up as a Claude Preview server:

```
/preview start smoke
```

That spawns a tiny PowerShell `HttpListener` on port 8765 serving the project
root, opens `tools/smoke/smoke-test.html`, and exposes results via
`window.__smokeResult = { passed, failed }`.

Stop with `/preview stop smoke` (or just close Claude Code).

## Run standalone

```
powershell -NoProfile -ExecutionPolicy Bypass -File tools/smoke/server.ps1
```

Then open <http://localhost:8765/> in a browser. The test runs on page load
and prints `PASS`/`FAIL` lines plus a `SUMMARY` line.

## What's covered

- `analyzeMarkers` (real module import from
  `extension/src/background/heatmap-analyzer.js`): empty/too-short input, flat
  heatmap, peak timestamp extraction at correct seconds, top-8 cap by
  intensity, raw `heatMarkerRenderer` shape compatibility.
- `realWatchTime`: SponsorBlock skippable-category subtraction math, edge
  cases (null inputs, sub-threshold skip, music_offtopic excluded).
- `buildHeatmapChaptersHTML` decision logic: toggle off, no heatmap, <2 peaks,
  description has chapters → no render.
- `recomputeTop3` candidate filtering and ranking.
- Auto-skip decision (`onAutoSkipTick`): in-segment seek, boundary inset to
  prevent loops, intro/outro not skipped, empty/null safety.

Decision-only logic (the parts that don't touch chrome APIs or the DOM) is
*replicated* inline in the smoke test rather than imported — content-script.js
is a content-script IIFE that uses `chrome.runtime`/`chrome.storage` and can't
be loaded in a plain browser tab. If those helpers ever move to a shared
module, swap the replication for an import.

## Adding a test

Append to `smoke-test.html`:

```js
assert("name", actual === expected, `optional context`);
```

`assert` increments `passed`/`failed` counters and logs to both the page and
`console.log` (which Claude Preview captures).
