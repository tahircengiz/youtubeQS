# T003 — Options "Skor itirazları" card

| id | size | tier | role | wave | status |
|---|---|---|---|---|---|
| T003 | M | 2 | ui-ux | 2 | open |

**Goal (1 sentence):** List, delete and export score reports in a new card on the options "Skor" tab, with live updates. · **Spec:** `docs/delix/SPEC.md#REQ-5`, `#REQ-6`

## Files (disjoint ownership; do not touch files owned by another card)
- Modify: `extension/src/options/options.html`:
  - lines 14–23: add a `yqs-i-download` `<symbol>` to the sprite (24×24, stroke path: arrow down into a tray)
  - after line 342, before `</section>` at line 344: new `<div class="card reports-card">` with `<h2>Skor itirazları</h2>`, a hint, a head row with count `#reportCount` and button `#reportsExport` (`class="ghost"`, sprite icon + "JSON indir"), `<ul class="report-list" id="reportList">`, `<div id="reportStatus" class="status" role="status">`
- Modify: `extension/src/options/options.js`:
  - line 16: `import { buildReportRows, buildExport, exportFileName } from "../shared/score-reports.js";` (`STORAGE_KEYS` and `MESSAGES` already imported at lines 3–14)
  - after line 915: new section `// ===== Score reports card =====`
  - line 1516: call `initReportsCard()` after `initChannelsCard()`
- Modify: `extension/src/options/options.css` (append a `.reports-card` / `.report-*` block after line 943)
- Test: none automated (K28). Row model and export are unit-tested in T001.

## Interfaces
- Consumed (from T001, merged before this card starts): `buildReportRows(items) -> Row[]` (Row as in T001: `videoId, title, url, channel, score, tier, direction, directionLabel, note, dateText`), `buildExport(items, { now, extVersion })`, `exportFileName(now)`, `STORAGE_KEYS.scoreReports`, `MESSAGES.SCORE_REPORT_REMOVE` → `{ ok } | { ok:false, error }`.
- Reads: `chrome.storage.local.get(STORAGE_KEYS.scoreReports)`, `items = Array.isArray(v?.items) ? v.items : []`.
- Live updates: `chrome.storage.onChanged`; when `area === "local"` and `changes[STORAGE_KEYS.scoreReports]` is set, refresh (debounce 60 ms, as `scheduleChannelRefresh` at `options.js:875-878`).

## Global Constraints (verbatim from the spec)
- "kayıtları `createdAt` azalan sırada listelemek: başlık (izleme linki), kanal, skor (tier rengiyle), yön, not, tarih ve kaldır düğmesi; kayıt yoksa boş durum metni."
- "kayıt yokken düğme pasif olmak"; "dosya `{ _exportedAt, extVersion, count: 3, reports: [...] }` biçimindedir ve API anahtarı ya da ayar içermez"
- "Not ve başlık kullanıcı/API metnidir: … options'ta `escapeHtml` ya da `textContent` ile basılır". Build rows with `createElement` + `textContent` only; no `innerHTML`.
- "Kanallar kartının liste/kaldır düzeni ve ayar dışa aktarmanın dosya indirme kodu yeniden kullanılır" (K20). Copy the patterns of `channelRowItem`/`channelEmptyItem` (`options.js:776-825`, `svgIcon`) and the Blob download (`options.js:653-662`).
- Design system: `:root` tokens in `options.css` (lines 20–112) and the `yqs-i-*` sprite only. **No new colour, font or spacing value.** Tier colour via `data-tier` on the score element, palette copied exactly from `extension/src/stats/stats.css:259-263` (`.score-pill[data-tier=…]`, same as `COLORS` in `shared/constants.js:107-113`).
- Deletion only through the SW message; options never calls `chrome.storage.local.set` (K22, K29).

## Steps
1. No automated test for the DOM wiring (K28). Before implementing, run the verification command once and record it green as the baseline.
2. Implement:
   - `refreshReports()` reads storage, keeps items in `reportState.items`, calls `renderReports()`.
   - `renderReports()`: `buildReportRows(items)`; each `<li class="report-row">` has a title link (`href = row.url`, `target="_blank"`, `rel="noopener noreferrer"`), the channel, `<span class="report-score" data-tier>` with the score, the direction label, the note (omitted when empty), `dateText`, and a remove button `ghost report-remove` with `data-video-id`, the `x` icon and "Kaldır". No items → `<li class="report-empty">` "Henüz skor itirazı yok" + "İzleme sayfasındaki panelden bir videoyu "Skor yüksek" ya da "Skor düşük" diye işaretle." Set `#reportCount` and `$("reportsExport").disabled = items.length === 0`.
   - Remove handler: disable the button, `await chrome.runtime.sendMessage({ type: MESSAGES.SCORE_REPORT_REMOVE, videoId })`; on `ok` drop from state, re-render, status "Kayıt silindi"; otherwise status "Silinemedi: <error>" and re-enable.
   - Export handler: `const now = new Date()`; `buildExport(reportState.items, { now, extVersion: chrome.runtime.getManifest().version })`; Blob download with `a.download = exportFileName(now)`.
3. Run the verification command and `node --check extension/src/options/options.js`; both green.
4. Commit `T003: options score reports card`. Open a PR with "## How I tested" (commands and outputs; state that the manual browser check is pending).
5. Manual browser check is a **lead step after merge** (this session has no loaded extension): in `.delix/report.md` under remaining work, list the checklist — rows appear live and newest first; remove takes the row away; 0 records → empty state + disabled button; downloaded JSON has the 4 keys and correct `count`; light and dark themes look right. For seeding, include the DevTools snippet: three `chrome.runtime.sendMessage({ type: "SCORE_REPORT_SAVE", report: { videoId: "<11 chars>", direction: "too_high", note: "test", snapshot: { score: 72, tier: "yellow", title: "T", channelTitle: "C", details: {} } } })` calls with different videoIds.

## Verification command → expected output
`node --test 'tools/unit/*.test.mjs' && node tools/smoke/run-smoke.mjs` → `[smoke] SUMMARY: <n> passed, 0 failed`; `node --check extension/src/options/options.js` prints nothing

## Review Focus
- Every user/API string goes through `textContent`; the new code has no `innerHTML`.
- `onChanged` filter is `area === "local"` plus the key; other local writes (cache, quota) do not re-render.
- Export holds only `reportState.items`, no settings or `apiKey`.
- Export button's disabled state follows the live update (0 → 1 record enables it).

## Don'ts
- Untouchable: `extension/manifest.json`, `.github/workflows/**`, `docs/delix/**`, `extension/src/shared/**`, `extension/src/background/**`, `extension/src/content/**`, all of `tools/**`.
- No import, "delete all", search, filter or sort options (spec §2). No new smoke harness (K28).
- If a test looks wrong, **do not change it**: stop and explain it with `NEEDS_CONTEXT` in the report.
- No new dependencies.

## Report contract
At the end, write `.delix/report.md` (≤ 1–2K tokens): status `DONE | DONE_WITH_CONCERNS | NEEDS_CONTEXT | BLOCKED`; evidence (commands, outputs); `**PR:**` number; assumptions; remaining work (manual checklist).
Read only this card and SPEC §3 REQ-5/6, §4, §6.

## Review findings (filled by the lead)
- Round 1 (qa ACCEPT_WITH_NOTES, security CLEAN, `7ba395c`): [P2] `options.js:339-341` count and export-disabled use `items.length` while rows drop falsy entries (`items: [null]` would show count 1 + empty state; unreachable since the SW writes sanitized reports; no fix). Implementer concern: copied tier palette has white-text contrast below 4.5:1 on green/orange/gray (same as stats page; palette decision out of scope).
