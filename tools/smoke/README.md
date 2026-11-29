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

On macOS / Linux, any static server on the repo root works, e.g.
`python3 -m http.server 8765 --bind 127.0.0.1`, then open
<http://127.0.0.1:8765/tools/smoke/smoke-test.html>. The full run takes about
30 s because of the content-script harness (TEST 28).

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
- Settings and channel-list storage (real imports of
  `extension/src/shared/storage.js` and `channel-lists.js`, against a
  `chrome.storage.sync` mock that enforces Chrome's 8,192-byte item and
  102,400-byte total quotas): large lists, one-click-at-a-time blocking,
  chunk cleanup, migration from the v0.4.0 layout, hover-card action rules.
- Options "Kanallar" card row model (TEST 27c, real import of
  `extension/src/options/channel-rows.js`): channel names from the channel
  index, then the API cache; the "Bilinmeyen kanal" label for unknown
  channels; short IDs and channel links; Turkish alphabetical order; search by
  name or ID that treats İ/I/ı/i as one letter; empty and duplicate IDs dropped.
- Content script on fake YouTube pages (TEST 28):
  `content-script-harness.html` loads the real
  `extension/src/content/content-script.js` in an iframe with `chrome.*`
  mocked and switches the page path with `history.replaceState`. It checks the
  "Nerede gösterilsin" toggles per page type and that the channel lists come
  from the service worker. It also checks the watched-video filter against
  YouTube's current thumbnail progress bar markup (also where badges are off)
  and that it is not applied on the watch history page (`/feed/history`),
  that hidden cards come back when the setting is turned off or switched to
  dimming, and that no card is scanned between `yt-navigate-start` and
  `yt-navigate-finish`, while the old page is still on screen under the new
  URL. Then the master switch (`enabled`): off removes badges, card classes,
  the palette, the watch panel and the player tools and sends no score
  request; on again brings them back without a DOM change. Last, DeArrow
  thumbnails (`useDeArrowThumbnails`): the master switch, the setting and the
  page's badge toggle put YouTube's thumbnail back, also on a card YouTube
  reused for another video, and on again swaps them without a reload. The
  harness records DeArrow image URLs instead of loading them.

Decision-only logic (the parts that don't touch chrome APIs or the DOM) is
*replicated* inline in the smoke test rather than imported — content-script.js
is a content-script IIFE that uses `chrome.runtime`/`chrome.storage` and can't
be loaded in a plain browser tab. If those helpers ever move to a shared
module, swap the replication for an import. Behaviour that needs the DOM goes
through the harness instead.

## Node unit tests

The pure modules (score calculator, clickbait detector, description
quality, heatmap analyzer, SponsorBlock and DeArrow summaries, and the
channel-list chunk helpers) also have Node unit tests in `tools/unit/`. They use only `node:test` and
`node:assert`, so on a Mac with Node 22 there is nothing to install. From the
repo root:

```
node --test 'tools/unit/*.test.mjs'
```

Keep the quotes: Node 22 expands the glob itself, and it does not accept a bare
directory such as `tools/unit/`. CI runs the same command on every pull request
and push to `main` (`.github/workflows/ci.yml`).

## Adding a test

Append to `smoke-test.html`:

```js
assert("name", actual === expected, `optional context`);
```

`assert` increments `passed`/`failed` counters and logs to both the page and
`console.log` (which Claude Preview captures).
