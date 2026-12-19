# T002 — Watch panel "Skor yüksek / Skor düşük" marking

| id | size | tier | role | wave | status |
|---|---|---|---|---|---|
| T002 | M | 2 | frontend | 1 | open |

**Goal (1 sentence):** Show the mark buttons, the marked state, undo and the note field in the watch panel, driven by the stored report and SW messages. · **Spec:** `docs/delix/SPEC.md#REQ-1`, `#REQ-2`, `#REQ-3`

## Files (disjoint ownership; do not touch files owned by another card)
- Modify: `extension/src/content/content-script.js`:
  - lines ~488–520: new delegated `click` and `keydown` handlers next to the existing panel handlers
  - lines 1439–1480 `ensureWatchPanel`: start the report read when a new panel is created
  - lines 1482–1699 `buildWatchPanelHTML(data)` → `buildWatchPanelHTML(data, report)` plus a new helper `buildScoreReportHTML(data, report)`
  - lines 1758–1809 `renderWatchPanel`: pass `panel.__yqsReport`
- Modify: `extension/src/content/badge.css` (append a `/* ===== Watch-panel score report ===== */` block after line 1849)
- Test: `tools/smoke/content-script-harness.html` — append only:
  - add `local` to the `window.chrome.storage` mock (lines 90–96)
  - add `SCORE_REPORT_SAVE`/`SCORE_REPORT_REMOVE` branches in `respond()` (lines 38–77)
  - add new `H` fields (lines 23–34)
  - add a new scenario block at the end of `run()`, after line 618
  - Existing checks are not changed. `tools/smoke/smoke-test.html` is **not** touched (TEST 28 already reports every harness check).

## Interfaces
- Consumed (from T001; write against these, T001's code is not imported — the content script is a classic IIFE):
  - `chrome.runtime.sendMessage({ type: "SCORE_REPORT_SAVE", report: { videoId, direction, note, snapshot } }, cb)` → `{ ok: true, report } | { ok: false, error }`
  - `chrome.runtime.sendMessage({ type: "SCORE_REPORT_REMOVE", videoId }, cb)` → `{ ok: true } | { ok: false, error }`
  - `chrome.storage.local.get("yqs_score_reports", cb)` → `{ yqs_score_reports: { v: 1, items: Report[] } }`, possibly empty
  - Use string literals with a comment `// mirrors MESSAGES / STORAGE_KEYS.scoreReports in shared/constants.js`, as at `content-script.js:420`.
- `snapshot` = `{ score, tier, confidence, confidenceTier, title, channelId, channelTitle, details }` from `panel.__yqsData` (set at `content-script.js:1761`).
- Produced DOM contract (the harness relies on it):
  - Container `.yqs-wp-report` with `data-state="unmarked|marked"`.
  - Buttons `[data-yqs-report-action="too_high"]` ("Skor yüksek") and `[data-yqs-report-action="too_low"]` ("Skor düşük").
  - Marked state: status `.yqs-wp-report-status` with text `İşaretlendi: skor yüksek` / `İşaretlendi: skor düşük`; button `[data-yqs-report-action="undo"]` "Geri al"; input `.yqs-wp-report-note` (`type="text"`, `maxlength="200"`, value = stored note via `escapeHtml`); button `[data-yqs-report-action="save-note"]` "Kaydet".
  - Error text `.yqs-wp-report-error` ("Kaydedilemedi, tekrar dene").

## Global Constraints (verbatim from the spec)
- "kayıt durumu panel çizimine girdi olarak verilir (`buildWatchPanelHTML(data, report)`), skor cevabı sonradan gelse de işaretli durumu silmez"
- "panelin `videoId`'sine uymayan geç gelen kayıt okuması atılır"
- "WHEN panel "Skor hesaplanamadı" gösterir (skor null, hata ya da unscorable) THEN işaretleme düğmeleri görünmez"
- "Not ve başlık kullanıcı/API metnidir: panelde ve options'ta `escapeHtml` ya da `textContent` ile basılır"
- "Yazma hatasında iyimser UI yok; panel SW cevabını bekler." (K25) "panel hata metni gösterir ve işaretsiz kalır"
- "İşaretli durumda yön değiştirmek için önce "Geri al"; ayrı "yönü değiştir" düğmesi yok" (K24)
- Design system: existing `yqs-wp-*` classes and `extension/src/content/badge.css`. **No colour, font or spacing value that does not already appear in badge.css** (reuse e.g. `.yqs-wp-subtitle`/`.yqs-wp-sub-btn` at lines 1784–1836). Any new icon is inline SVG with `stroke="currentColor"`, never an emoji.

## Steps
1. Extend the harness, appending only:
   - `H.local = {}`, `H.reportFail = false`
   - `storage.local.get(keys, cb)` answering asynchronously (`setTimeout(..., 0)`) from `H.local`
   - in `respond()`: `SCORE_REPORT_SAVE` → if `H.reportFail`, `{ ok:false, error:"STORAGE_FAILED" }`; otherwise upsert `{ videoId, direction, note, score: snapshot.score, createdAt, updatedAt }` into `H.local.yqs_score_reports.items` (keep `createdAt` for the same direction) and return `{ ok:true, report }`. `SCORE_REPORT_REMOVE` → filter out, `{ ok:true }`.
2. Add the scenario block at the end of `run()`. Use 11-char ids `rptvideoA01` and `rptvideoB01` (default score 80 from `respond()`). Set `#watch` to the `ytd-watch-metadata` markup used at line 239 and add a DOM change after every `goTo`. Checks prefixed `report:`:
   - (a) scored panel shows both buttons
   - (b) the `WATCH_ID` (unscorable) panel and an `H.forceError` panel show no `[data-yqs-report-action]`
   - (c) clicking `too_high` sends SAVE with `direction:"too_high"` and `snapshot.score === 80`; status `İşaretlendi: skor yüksek`; note input exists
   - (d) typing a note + Enter sends SAVE with the same direction and that note
   - (e) "Geri al" sends REMOVE and both buttons come back
   - (f) A marked; SPA to B shows two buttons; back to A shows `İşaretlendi`
   - (g) `H.reportFail = true`: click shows `.yqs-wp-report-error`, stays `data-state="unmarked"`
   Wait ~100 ms after clicks and `SCAN_WAIT` after navigation. Keep added waits under ~8 s total (TEST 28 has a 60 s virtual limit at `smoke-test.html:1382`).
3. Run `node tools/smoke/run-smoke.mjs` → **red** on the `harness · report:` lines.
4. Implement:
   - In `ensureWatchPanel`, on a newly created panel: `panel.__yqsReport = undefined`; `chrome.storage.local.get(...)`. In the callback return early if `!panel.isConnected || panel.dataset.videoId !== videoId`; otherwise `panel.__yqsReport = items.find(r => r.videoId === videoId) || null`, and if `panel.__yqsData` exists, `renderWatchPanel(videoId, panel.__yqsData)`.
   - `buildScoreReportHTML(data, report)` returns `""` when `typeof data.score !== "number"` or `report === undefined`; otherwise unmarked or marked markup. Insert it in `buildWatchPanelHTML` just before `<div class="yqs-wp-meta-row">` (line 1697).
   - Click handler: find the button's `.yqs-watch-panel`, disable its report buttons while a request is pending. SAVE success → `panel.__yqsReport = resp.report`, `renderWatchPanel(...)`, focus `.yqs-wp-report-note`. Failure or `chrome.runtime.lastError` → show the error, keep state. REMOVE success → `__yqsReport = null`, re-render. `save-note` or Enter in the note input → SAVE with `direction: panel.__yqsReport.direction` and the input value; `stopPropagation()` on keydown inside the input.
5. Run → **green**; `node --check extension/src/content/content-script.js` prints nothing.
6. Commit `T002: watch panel score report marking`. Open a PR with "## How I tested". A panel screenshot is optional (`.delix/evidence/T002-panel.png`, from the harness page if a browser is available); the real-YouTube check is a lead step after merge.

## Verification command → expected output
`node --test 'tools/unit/*.test.mjs' && node tools/smoke/run-smoke.mjs` → `[smoke] SUMMARY: <n> passed, 0 failed`, with the new `harness · report:` checks counted in `<n>`

## Review Focus
- A late storage read for a panel that has since changed video is dropped (guard in step 4; check (f)).
- Re-render after the score response keeps the marked state (`renderWatchPanel` always passes `panel.__yqsReport`).
- Stored `note` and `title` are escaped (`escapeHtml` inside attribute values).
- Unscorable and error branches (`content-script.js:1769-1806`) render no report markup.
- Typing in the note field does not trigger YouTube hotkeys or the extension's shortcuts.

## Don'ts
- Untouchable: `extension/manifest.json`, `.github/workflows/**`, `docs/delix/**`, `extension/src/shared/**`, `extension/src/background/**`, `extension/src/options/**`, `tools/smoke/smoke-test.html`, existing harness checks.
- No `chrome.storage` writes from the content script (single writer is the SW). No optimistic UI. No "change direction" button. No marking from thumbnail badges or tooltips (K18). The report row stays visible in collapsed panel mode (no new collapse rule).
- If a test looks wrong, **do not change it**: stop and explain it with `NEEDS_CONTEXT` in the report.
- No new dependencies.

## Report contract
At the end, write `.delix/report.md` (≤ 1–2K tokens): status `DONE | DONE_WITH_CONCERNS | NEEDS_CONTEXT | BLOCKED`; evidence (command + output, screenshot path if any); `**PR:**` number; assumptions; remaining work.
Read only this card and SPEC §3 REQ-1..3, §4, §6.

## Review findings (filled by the lead)
- Round 1 (qa ACCEPT, security CLEAN, `8957eb2`): security Low: the report click/keydown handlers do not check `e.isTrusted` and read `videoId` from `panel.dataset`, so a youtube.com page script could create/delete local reports (local impact only, SW sanitizes; same pattern as existing panel handlers; no fix). Real-YouTube check after merge: typing `k`/`f`/`m` in the note must not trigger YouTube hotkeys; a re-render while typing resets an unsaved note.
