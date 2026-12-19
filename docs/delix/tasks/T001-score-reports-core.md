# T001 — Score report logic, store, SW messages

| id | size | tier | role | wave | status |
|---|---|---|---|---|---|
| T001 | M | 2 | backend | 1 | open |

**Goal (1 sentence):** Add the pure logic, the single-writer store and the SW `SCORE_REPORT_SAVE`/`SCORE_REPORT_REMOVE` handlers for score reports. · **Spec:** `docs/delix/SPEC.md#REQ-2`, `#REQ-3`, `#REQ-4`, `#REQ-6`, `#REQ-7`, plus the REQ-5 row model

## Files (disjoint ownership; do not touch files owned by another card)
- Create: `extension/src/shared/score-reports.js` (pure, no `chrome.*`, no DOM)
- Create: `extension/src/background/score-reports-store.js`
- Modify: `extension/src/shared/constants.js` (lines 148–154 `STORAGE_KEYS`: add `scoreReports: "yqs_score_reports"`; lines 242–254 `MESSAGES`: add `SCORE_REPORT_SAVE: "SCORE_REPORT_SAVE"`, `SCORE_REPORT_REMOVE: "SCORE_REPORT_REMOVE"`)
- Modify: `extension/src/background/service-worker.js` (line 16 import; lines 137–152 add two `case`s before `default:` at line 153)
- Test (new): `tools/unit/score-reports.test.mjs`
- Test (new): `tools/unit/score-reports-store.test.mjs`

## Interfaces
- Produced (`shared/score-reports.js`):
  - `REPORT_CAP = 500`, `NOTE_MAX = 200`, `DETAILS_MAX_BYTES = 16384`
  - `sanitizeReport(input, { now, extVersion }) -> Report | null`. `input = { videoId, direction, note, snapshot }`, where `snapshot = { score, tier, confidence, confidenceTier, title, channelId, channelTitle, details }`. Rules:
    - `videoId` must match `/^[A-Za-z0-9_-]{11}$/` and `direction` must be `"too_high"` or `"too_low"`; otherwise return `null`.
    - `snapshot` must be an object and `snapshot.score` a finite number; otherwise return `null`.
    - `score` and `confidence` are clamped to 0–100. A non-numeric `confidence` becomes `null`.
    - `note` is `typeof note === "string" ? note.trim().slice(0, 200) : ""`.
    - `title` is `String(x ?? "").slice(0, 300)`; `channelTitle` and `channelId` use `.slice(0, 120)`.
    - `tier` is kept if it is one of `green|yellow|orange|red|gray`, otherwise `"gray"`. `confidenceTier` is kept if it is a string (`.slice(0, 16)`), otherwise `null`.
    - `details` is `JSON.parse(JSON.stringify(snapshot.details ?? {}))` inside try/catch (catch returns `null`). Only these top-level keys stay: `factors, usedFactors, missing, effectiveWeights, penalties, clickbait, heatmap, confidenceInfo, durationSec, ageDays, categoryId`. Inner values are untouched.
    - If `new TextEncoder().encode(JSON.stringify(details)).length > 16384`, return `null`.
    - `createdAt = updatedAt = now.toISOString()`. `extVersion` is a string.
    - The result has exactly the spec §4 `Report` fields (unknown input keys are never copied).
  - `upsertReport(items, report, cap = REPORT_CAP) -> Report[]`: new array, never mutates input.
    - Same `videoId` and same direction: keep the existing record, change only `note` and `updatedAt`.
    - Different direction or new video: the new report replaces any old one.
    - Then sort by `createdAt` descending (tie-break `videoId`) and `.slice(0, cap)`.
  - `removeReport(items, videoId) -> Report[]`
  - `buildReportRows(items) -> Row[]`, sorted by `createdAt` descending. `Row = { videoId, title (falls back to videoId when empty), url: "https://www.youtube.com/watch?v=" + encodeURIComponent(videoId), channel, score, tier, direction, directionLabel ("Skor yüksek" | "Skor düşük"), note, dateText: new Date(createdAt).toLocaleDateString("tr-TR") }`
  - `buildExport(items, { now, extVersion }) -> { _exportedAt: now.toISOString(), extVersion, count: items.length, reports: [...items] }` (exactly these 4 keys)
  - `exportFileName(now) -> "youtubeQS-score-reports-" + now.toISOString().replace(/[:.]/g, "-").slice(0, 19) + ".json"` (same timestamp format as `extension/src/options/options.js:656`)
- Produced (`background/score-reports-store.js`), following the `writeQueue` pattern in `extension/src/background/time-saved.js:9,91-101`:
  - `saveReport(input, { now = new Date(), extVersion }) -> Promise<{ ok: true, report } | { ok: false, error }>`:
    1. Sanitize first. On `null`, return `{ ok:false, error:"INVALID_REPORT" }` without writing.
    2. In the queue: read `STORAGE_KEYS.scoreReports`; `items = Array.isArray(raw?.items) ? raw.items : []`; `upsertReport`; `set({ [key]: { v: 1, items: next } })`.
    3. Return the record stored for that videoId (so the caller sees the preserved `createdAt`).
    4. Any get or set rejection returns `{ ok:false, error:"STORAGE_FAILED" }`.
  - `deleteReport(videoId) -> Promise<{ ok: true } | { ok: false, error }>`: invalid id → `INVALID_REPORT`; read/filter/write in the same queue; storage error → `STORAGE_FAILED`.
- Produced (SW messages):
  - `SCORE_REPORT_SAVE`: `{ type, report }` → `saveReport(message.report, { now: new Date(), extVersion: chrome.runtime.getManifest().version })`
  - `SCORE_REPORT_REMOVE`: `{ type, videoId }` → `deleteReport(message.videoId)`
  - Both cases first check `if (sender?.id !== chrome.runtime.id) { sendResponse({ ok:false, error:"INVALID_REPORT" }); return false; }`, then `.then(sendResponse)` and `return true`.
- Consumed by: T002 (message shapes only), T003 (`buildReportRows`, `buildExport`, `exportFileName`, `STORAGE_KEYS.scoreReports`, `MESSAGES.SCORE_REPORT_REMOVE`).

## Global Constraints (verbatim from the spec)
- "depoya yalnız service worker'dan yazmak; gelen kaydı `sanitizeReport` ile doğrulamak ve geçersizini reddetmek."
- "`details` düz JSON olarak kopyalanır ve yalnız listedeki üst düzey anahtarlar kalır (`sponsorSummary`, `dearrow` atılır); iç sayılar dokunulmadan kalır (`durationSec: 3600` korunur). Serileştirilmiş `details` 16 KB'ı aşarsa kayıt `INVALID_REPORT` olur. Yalnız `score` ve `confidence` 0–100'e sıkıştırılır; metinler kısaltılır (başlık ≤ 300, kanal ≤ 120)."
- "SW mesajları yalnız eklentinin kendisinden kabul edilir (`sender.id === chrome.runtime.id`)"
- "`storage.set` hatasında `{ ok: false, error: "STORAGE_FAILED" }` döner"
- "Okuma mesajı yok (`SCORE_REPORT_GET`, `SCORE_REPORTS_LIST` çıkarıldı)" (K29)
- Storage shape `{ v: 1, items: Report[] }` in `chrome.storage.local`. The manifest does not change.

## Steps
1. Write `tools/unit/score-reports.test.mjs` (`node:test`, `node:assert/strict`, import from `../../extension/src/shared/score-reports.js`). At least:
   - valid input yields all Report fields, `createdAt === updatedAt`; extra input keys (e.g. `apiKey`) give `Object.keys(report)` equal to the spec list
   - 250-char note equals `note.trim().slice(0,200)`
   - videoIds of 10 or 12 chars, or containing `$`, are rejected; so is direction `"x"`; non-numeric `snapshot.score` is rejected
   - `durationSec: 3600` kept; `sponsorSummary`, `dearrow` and unknown keys dropped
   - `details` over 16 KB → `null`; cyclic `details` → `null` without throwing
   - score 150 → 100, -5 → 0; title 400 → 300 chars; channelTitle 200 → 120
   - same-direction upsert keeps `createdAt` and `score`, updates `note`/`updatedAt`
   - different-direction upsert fully replaces (one item, new `createdAt`)
   - 500 items + a new one → 500 items, new present, oldest `createdAt` gone even if its note was edited recently
   - upsert does not mutate its input; `removeReport` works
   - `buildReportRows`: descending order, labels, url; `[]` for no items
   - `buildExport`: exactly 4 keys, `count: 3`, JSON string has no `apiKey`
   - `exportFileName(new Date("2026-12-19T10:20:30.456Z")) === "youtubeQS-score-reports-2026-12-19T10-20-30.json"`
2. Write `tools/unit/score-reports-store.test.mjs`. Copy the mock from `tools/unit/time-saved.test.mjs:12-29`, add a `failSet` flag that makes `set` reject. Tests:
   - two parallel `saveReport` calls for different videos keep both
   - rejected `set` → `STORAGE_FAILED`, pre-seeded value still deep-equal
   - STORAGE_FAILED followed by a successful save works (queue survives a rejection)
   - invalid input → `INVALID_REPORT`, `set` never called
   - `deleteReport` removes the record; invalid id → `INVALID_REPORT`
   - second same-direction save returns the original `createdAt`
3. Run `node --test tools/unit/score-reports.test.mjs tools/unit/score-reports-store.test.mjs` and see **red** (module not found).
4. Implement the files listed above, and only those.
5. Run the verification command → **green**. Then `find extension tools \( -name '*.js' -o -name '*.mjs' \) -print0 | xargs -0 -n1 node --check` prints nothing.
6. Commit `T001: score report logic, store and SW messages`. Open a PR whose body includes "## How I tested" (command + output).

## Verification command → expected output
`node --test 'tools/unit/*.test.mjs' && node tools/smoke/run-smoke.mjs` → node test ends with `# fail 0`; smoke prints `[smoke] SUMMARY: <n> passed, 0 failed`

## Review Focus
- The queue survives a rejected op (`writeQueue = nextOp.catch(() => {})`); a failed set does not block later saves.
- `sanitizeReport` never copies unknown snapshot keys into the Report.
- The SW handler only forwards to the store; it has no storage code of its own (K27).
- Cyclic or BigInt `details` returns `null` and does not throw.

## Don'ts
- Untouchable: `extension/manifest.json`, `.github/workflows/**`, `docs/delix/**`, existing tests in `tools/unit/**` and `tools/smoke/**`.
- No read messages or `GET` handler (K29). Do not touch content script or options files.
- If a test looks wrong, **do not change it**: stop and explain it with `NEEDS_CONTEXT` in the report.
- No new dependencies.

## Report contract
At the end, write `.delix/report.md` (≤ 1–2K tokens): status `DONE | DONE_WITH_CONCERNS | NEEDS_CONTEXT | BLOCKED`; evidence (command + output); `**PR:**` number; assumptions; remaining work.
Read only this card and SPEC §3–§6.

## Review findings (filled by the lead)
- Round 1 (qa ACCEPT, security CLEAN, `23a2c44`): [P2] `score-reports-store.js:50` `deleteReport` writes even when the videoId is absent (harmless, no fix). Security Low notes for T002/T003: `details`, `title`, `channelTitle`, `note` are stored as-is; render only via `textContent`/`escapeHtml`.
