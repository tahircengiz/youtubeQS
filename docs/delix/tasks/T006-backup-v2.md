# T006 — Full backup v2 export/import

| id | size | tier | role | wave | status |
|---|---|---|---|---|---|
| T006 | M | 2 | frontend | 1 | open |

**Goal (1 sentence):** Options export writes settings, channel lists, score reports and time-saved stats as v2; import accepts v1 and v2. · **Spec:** `docs/delix/SPEC.md#REQ-5`; contract `docs/delix/contracts/backup-format.md`

## Files
- Create: `extension/src/options/backup.js` (pure, no `chrome.*`, no DOM)
- Modify: `extension/src/options/options.js` (imports; replace `EXPORT_*`, `onExportSettings`, `onImportFileChosen` (~630–705); keep `ioStatus` and the listeners at ~1698–1700)
- Test: `tools/unit/backup.test.mjs` (new)

## Interfaces
- Produced: `BACKUP_FORMAT="youtubeQS-settings"`, `BACKUP_VERSION=2`, `MAX_BACKUP_BYTES=20*1024*1024`; `buildBackup({ settings, channelLists, scoreReports, timeSaved, includeApiKey, now }) -> object`; `backupFileName(now) -> "youtubeQS-backup-<ts>.json"` (ts as today's export); `parseBackup(data, currentSettings) -> { version, settings?, channelLists?, scoreReports?, timeSaved?, skipped: string[], apiKeyChanges: bool }` (throws `Geçersiz dosya` / `Desteklenmeyen versiyon: <v>`); `restoreReports(raw) -> {v:1, items}|null`; `restoreTimeSaved(raw) -> object|null`.
- Consumed (read-only): `getSettings`/`saveSettings` (`shared/storage.js`; `getSettings` includes both lists), `getChannelLists`/`saveChannelLists`/`stripChannelLists`/`CHANNEL_LIST_PREFIXES` (`shared/channel-lists.js`), `sanitizeImportedSettings` (`shared/sanitize-settings.js`), `sanitizeReport`, `REPORT_CAP` (`shared/score-reports.js`), `normalizeTimeSaved` (`background/time-saved.js`), `STORAGE_KEYS.scoreReports/timeSaved` (`constants.js`).

## Global Constraints (verbatim from the spec)
- v2 file exactly as `backup-format.md`; `settings` = `stripChannelLists(getSettings())`, no `apiKey` when the checkbox is off; excluded: `yqs_cache*`, `yqs_quota`, `yqs_channel_index`, `yqs_update_check`.
- "> 20 MB `file.text()` çağrılmadan reddedilir" → check `file.size`.
- v1: today's behaviour (`options.js` ~681–699) plus the `confirm()`; reports and stats untouched.
- v2: "var olan her bölüm değiştirilir (K51); olmayan bölüme dokunulmaz; `settings` içinde liste gelirse yok sayılır". `channelLists`: only `Object.keys(CHANNEL_LIST_PREFIXES)`, read with `Object.hasOwn`, ids through `sanitizeImportedSettings({ [name]: list }).channelLists[name]`; a missing or non-array name → `[]`; no spread / `for…in` over imported objects.
- `scoreReports` restore: per item, `sanitizeReport({ videoId, direction, note, snapshot: { score, tier, title, channelId, channelTitle, confidence, confidenceTier, details } }, { now: new Date(item.createdAt), extVersion: item.extVersion })`, then `updatedAt = item.updatedAt`; reject the item unless both stamps satisfy `new Date(s).toISOString() === s`; dedupe by `videoId`, sort `createdAt` desc, keep `REPORT_CAP`. Do not modify `score-reports.js`.
- `timeSaved`: `normalizeTimeSaved`, then keep the newest 24 `byMonth` keys.
- Invalid section → skipped, named in the status line; others still applied. Writes straight to `storage.sync`/`storage.local` from options (K53).
- `confirm()` before applying (both versions): "Bu dosya mevcut ayarların, kanal listelerinin, itirazların ve istatistiğin yerine geçecek." + " API anahtarı da değişecek." when `apiKeyChanges`. Absent `apiKey` keeps the current key.
- All imported text shown with `textContent` (`ioStatus` already does).
- Design system: no HTML/CSS change; existing `#ioStatus` and buttons (`options.html` backup card).

## Steps
1. Write `tools/unit/backup.test.mjs`: export → parse round trip equals inputs (report `createdAt`/`updatedAt`/`extVersion` kept); v2 settings contain no lists; `includeApiKey:false` → no `apiKey`; v1 file yields settings + lists, no reports/stats; `channelLists` with `__proto__` and an unknown key → ignored, `Object.prototype` unchanged; bad `_format`, `_version: 3`, `"2"`; a broken `scoreReports` section is skipped while settings apply; `byMonth` with 30 months → 24 newest; `apiKeyChanges` true/false. Run, see **red**.
2. Implement `backup.js`, then wire `options.js` (export reads `chrome.storage.local.get([scoreReports, timeSaved])`, defaults `{v:1, items:[]}` / `normalizeTimeSaved()`; import: size check → `text` → `JSON.parse` → `parseBackup` → `confirm` → `autosave.flush()` → writes → `reloadForm()`).
3. Run, see **green**.
4. Commit `T006: full backup v2 export and import`; PR with `## How I tested`.

## Verification command → expected output
`node --test 'tools/unit/*.test.mjs' && node tools/smoke/run-smoke.mjs` → `# fail 0`, `[smoke] SUMMARY: <n> passed, 0 failed`; `node --check extension/src/options/backup.js` prints nothing

## Review Focus
- v1 path behaviour-identical apart from the confirm.
- No imported object is merged by spread; `hasOwn` everywhere.
- Cancelled `confirm` writes nothing.

## Don'ts
- Untouchable: `extension/src/shared/**` (incl. `constants.js`, K53), `extension/src/background/**`, `extension/src/popup/**`, `extension/manifest.json`, `tools/updater/**`, `docs/delix/**`, existing tests.
- No merge mode, no partial-section picker. No new dependencies. If a test looks wrong: `NEEDS_CONTEXT`.

## Report contract
`.delix/report.md`: status · commands + output · PR number · assumptions · remaining work (manual import check in the lead's migration rehearsal). Read only this card, SPEC REQ-5, `contracts/backup-format.md`.

## Review findings (filled by the lead)

### Round 1 (93f2d05) · qa ACCEPT_WITH_NOTES · security CLEAN
- [P2, qa] not: `options.html` yardım metni kartın Files listesinde yoktu; metin doğru, kapsam notu olarak kabul.
- [P2, qa + Low, security] not: içe aktarma yazımları atomik değil; yarıda kalan sync kota hatası kısmi içe aktarma bırakır.
- [Low, security] not: `extVersion` uzunluğu sınırsız; `restoreReports`'ta kesilebilir.
- [Ön-mevcut] `sanitize-settings.js` `ytPalette in PRESETS` miras alınan adları geçiriyor (etkisiz görünüyor); `Object.hasOwn`'a geçilmeli.
