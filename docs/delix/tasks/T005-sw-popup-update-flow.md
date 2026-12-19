# T005 — nativeMessaging permission, SW update flow, popup version row

| id | size | tier | role | wave | status |
|---|---|---|---|---|---|
| T005 | M | 3 | frontend | 1 | open |

**🔐 Approved:** 2026-12-19 user (chat: "T004 ve T005'i sen bu oturumda yap")

**Goal (1 sentence):** The popup shows installed/latest version and a "Güncelle" button; the SW talks to the host and reloads the extension. · **Spec:** `docs/delix/SPEC.md#REQ-1`, `#REQ-2`, §6

## Files
- Modify 🔐: `extension/manifest.json` (line 7: add `"nativeMessaging"` to `permissions`; nothing else)
- Modify: `extension/src/shared/constants.js` (`STORAGE_KEYS`: add `updateCheck: "yqs_update_check"`; `MESSAGES`: add `UPDATE_CHECK`, `UPDATE_INSTALL`)
- Create: `extension/src/shared/updater.js`
- Modify: `extension/src/background/service-worker.js` (imports; two new `case`s after the score-report cases, same shape)
- Modify: `extension/src/popup/popup.html` (after the quota row: new row `<div class="row"><span>Sürüm</span><span class="status" id="updateStatus">—</span></div>` and `<button id="updateInstall" type="button" hidden>Güncelle</button>`)
- Modify: `extension/src/popup/popup.js` (import; new `initUpdateRow()` called from `init()`; click handler)
- Test: `tools/unit/updater.test.mjs` (new)

## Interfaces
- Produced (`updater.js`, no `chrome.*` inside): `NATIVE_HOST = "com.youtubeqs.updater"`, `CHECK_TTL_MS = 6*3600*1000`, `compareVersions(a, b) -> -1|0|1` (numeric triple), `isFresh(checkedAt, now) -> bool`, `isTrustedSender(sender, runtimeId, rootUrl) -> bool` (K57: `sender?.id === runtimeId && typeof sender.url === "string" && sender.url.startsWith(rootUrl)`), `nativeErrorCode(message) -> "host_missing"|"host_forbidden"|null` (exact Chrome texts in SPEC REQ-1), `stateFromHost(resp, now) -> {ok:true, checkedAt, installed, latest, newer} | {ok:false, error}`, `errorText(code) -> string`, `runCheck({ storageGet, storageSet, sendNative, now, runningVersion })`, `runInstall({ connect, storageRemove, reload })`.
- Produced (SW): `UPDATE_CHECK` → `{ok:true, ...UpdateState}` | `{ok:false, error}`; `UPDATE_INSTALL` → `{ok:false, error}` or no reply (reload). Sender failure → `{ok:false, error:"forbidden_sender"}`, host not called.
- Consumed: host protocol from T004 (`contracts/native-host.md`); write against the contract, T004 need not be merged.

## Global Constraints (verbatim from the spec)
- "son başarılı denetim 6 saatten eskiyse host'a `check` göndermek, sonucu `storage.local` içinde `yqs_update_check` anahtarında saklamak"; "yalnız `ok:true` saklanır".
- K59: a fresh cached state whose `installed` ≠ `chrome.runtime.getManifest().version` (`runningVersion`) is stale → call `check` again.
- "`check` için `sendNativeMessage`, `update` için `connectNative`" (K45); update: one `postMessage({cmd:"update"})`, first `onMessage` → `port.disconnect()`; `ok:true` → `chrome.storage.local.remove(updateCheck)` then `chrome.runtime.reload()`. `onDisconnect` before a message → map `chrome.runtime.lastError.message` with `nativeErrorCode`, else `"io"`.
- Texts (K52, `textContent` only): new version `Sürüm <installed> · v<latest> hazır` + visible enabled button; current `Sürüm <installed> · Güncel`, button hidden; `host_missing` → `Güncelleyici kurulu değil (README › Tek tıkla güncelleme)`; `host_forbidden` → `Güncelleyici bu kurulum için değil`; check errors → `Sürüm <getManifest().version> · Denetlenemedi: <text> (<code>)`, e.g. `network` → `GitHub'a ulaşılamadı`; install errors → `<text> (<code>)`, e.g. `digest_mismatch` → `İndirilen dosya doğrulanamadı`, `permission_change` → `Bu sürüm yeni izin istiyor; kurulum betiğiyle kur`. Every code in `native-host.md` §Cevaplar gets a short Turkish text; unknown code → `Beklenmeyen hata`.
- Click: button disabled, status `Kuruluyor…`.
- Design system: popup CSS variables (`popup.html` `:root`) and existing `.row`/`.status`/`button` rules only; no new CSS, colour, font or spacing value; no emoji.
- With no host (smoke test, dev checkout) nothing throws: the row shows the text and the button stays hidden.

## Steps
1. Write `tools/unit/updater.test.mjs` (stub storage/native as in `tools/unit/score-reports-store.test.mjs`): version compare (`0.10.0 > 0.9.9`), freshness at 2 h / 7 h, K59 mismatch forces a check, sender rule (content script URL `https://www.youtube.com/watch?v=x` with the right id → false; popup URL → true; wrong id → false), both Chrome error texts, `runCheck` with a fresh matching cache does not call `sendNative`, errors are not stored, `runInstall` calls `reload` only on `ok:true`. Run, see **red**.
2. Implement.
3. Run, see **green**.
4. Commit `T005: update check and install flow in popup and service worker`; PR with `## How I tested` and a note that the manifest is a protected path.

## Verification command → expected output
`node --test 'tools/unit/*.test.mjs' && node tools/smoke/run-smoke.mjs` → `# fail 0`, `[smoke] SUMMARY: <n> passed, 0 failed`; `node -e "JSON.parse(require('node:fs').readFileSync('extension/manifest.json','utf8'))"` prints nothing

## Review Focus
- Sender check runs before any native call in both cases; `forbidden_sender` path tested.
- `host_missing`/`host_forbidden`/errors never written to `yqs_update_check`.
- `return true` only where `sendResponse` is called asynchronously; install success sends nothing.
- Manifest diff is exactly one permission.

## Don'ts
- Untouchable: `extension/src/options/**`, `tools/updater/**`, `tools/unit/updater/**`, `docs/delix/**`, `.github/workflows/**`, existing tests.
- No options-page update button, no auto-install, no rollback button (spec §2).
- No new dependencies. If a test looks wrong, do not change it: `NEEDS_CONTEXT`.

## Report contract
`.delix/report.md`: status · commands + output · PR number · assumptions · remaining work (manual popup check is the lead's E2E). Read only this card, SPEC §4 REQ-1/2, §6.

## Review findings (filled by the lead)

### Round 1 (dbcb1c8) · qa ACCEPT_WITH_NOTES · security 🔐 HUMAN_APPROVAL
- [P2, qa] not: SW'deki `forbidden_sender` dalının bağlantısı test edilmiyor; yalnız `isTrustedSender` birim testli.
- [Low, security] not: içerik betiği `storage.local`'a yazabildiği için ele geçirilmiş bir youtube.com sayfası sahte
  "hazır" satırı gösterebilir; tıklama yine host'un kendi doğrulamasından geçer. İleride `setAccessLevel(TRUSTED_CONTEXTS)`.
