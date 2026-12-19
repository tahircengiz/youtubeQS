# T004 — Native messaging host + install.sh

| id | size | tier | role | wave | status |
|---|---|---|---|---|---|
| T004 | L | 3 | devops | 1 | open |

**🔐 Approved:** 2026-12-19 user (chat: "T004 ve T005'i sen bu oturumda yap"; host only in a temporary test profile, K58)

**Goal (1 sentence):** A Python stdlib native host `com.youtubeqs.updater` that verifies and installs the latest GitHub release atomically, plus `install.sh` (install / `--uninstall`). · **Spec:** `docs/delix/SPEC.md#REQ-3`, `#REQ-4`, part of `#REQ-2` (the host finishes the swap even if stdout is closed), §8, §9; contract `docs/delix/contracts/native-host.md` (whole file)

## Files
- Create: `tools/updater/host.py` (shebang `#!/usr/bin/python3 -I`, mode 0755)
- Create: `tools/updater/install.sh` (bash, `set -euo pipefail`, mode 0755)
- Create: `tools/updater/com.youtubeqs.updater.json.in` (template with `@HOST_PATH@` and `@ORIGIN@`)
- Test: `tools/unit/updater/test_host.py`, `tools/unit/updater/test_install.py` (new; `sys.path.insert(0, <repo>/tools/updater)` before `import host`)
- Test: `tools/unit/updater-host.test.mjs` (new Node wrapper, K49)

## Interfaces
- Produced: stdio protocol exactly as in `native-host.md` §İstekler/§Cevaplar/§Kodlar (4-byte LE length + UTF-8 JSON, one request, one reply, reply ≤ 1 MB).
- Produced (`host.py`, module level, for tests only; never from env or argv): `API_URL`, `ALLOWED_HOSTS`, `MAX_ZIP_BYTES=10 MiB`, `MAX_UNPACKED_BYTES=50 MiB`, `MAX_ENTRIES=2000`, `LOG_PATH=~/Library/Logs/youtubeQS-updater.log`, `CONFIG_PATH=Path(__file__).resolve().parent/"config.json"`; `_open(url)` = the only network call (urllib, TLS verified, no automatic redirect, 15 s timeout); `main(argv, stdin, stdout) -> int`; `check_zip(path)`, `extract_zip(path, staging)`, `permission_diff(old_manifest, new_manifest) -> list[str]`, `fetch_latest_zip(dest) -> (tag, path)`.
- Produced (`install.sh`): `[--from <dir|zip>] [--root <dir>] [--profile <chrome-user-data-dir>]`, `--uninstall [--root] [--profile]`; writes `<root>/updater/config.json` = `{"install_root": "<root>", "allowed_origin": "chrome-extension://<ID>/"}` (K58); prints the ID and the `extension/current` path to load.
- Consumed by T005: host name `com.youtubeqs.updater`, error codes in `native-host.md` §Cevaplar.

## Global Constraints (verbatim from the spec)
- "yalnız sabit depo `tahircengiz/youtubeQS`'un `releases/latest` kaydını kabul etmek ve kurmadan önce … §Doğrulama adımlarının hepsini geçirmek." Follow `native-host.md` §Doğrulama step by step, in order.
- "her komut önce kilidi almayı denemek ve yalnız kilit elindeyken, `current/` yok ve `previous/` varsa onu geri almak" (K54); `check` without the lock → `busy`, touches nothing.
- "elle, girdi girdi açma (`extractall` yok), `realpath` ile `staging/` içinde kalma denetimi, dosyalar 0644 / dizinler 0755"; real decompressed bytes counted, not `file_size`.
- "`argv[1]` izinli origin değilse red" → `forbidden_origin` before any network call (K56). Missing or bad `config.json` → `not_installed`.
- "`install.sh` kurulum kökünü 0700, `host.py`'yi 0755, host manifest'ini 0644 yapar ve bunlardan biri grup/herkes tarafından yazılabilirse kurmayı reddeder." Check with `find <p> -maxdepth 0 -perm -020 -o -perm -002` (works on macOS and Linux CI).
- "`--profile` verilirse host manifest `<profile>/NativeMessagingHosts/`'a yazılır"; default `~/Library/Application Support/Google/Chrome/NativeMessagingHosts/`; default root `~/Library/Application Support/youtubeQS`. `extension/current` is a real directory, never a symlink (K43).
- ID = first 32 hex chars of `sha256(<absolute path of extension/current, symlinks resolved, no trailing slash>)`, `0-f` → `a-p` (`native-host.md` §Host manifest). Resolve with `cd -P … && pwd -P` (`/tmp` and `/var` are symlinks on macOS).
- `install.sh --from` with an existing `current/`: print `permission_diff` and ask `[y/N]` on stdin; anything but `y` → exit 1, nothing changed (K55). Without `--from`: `python3 -I -c` importing `host` and calling `fetch_latest_zip` (same checks as `update`).
- `--uninstall` removes the host manifest and `<root>/updater/` only; never `extension/` or extension data.
- Log: time, command, versions, error code only; no response bodies, no signed URLs; rotate at 1 MB, keep one old file.
- Python 3.9 compatible (macOS `/usr/bin/python3`; CI ubuntu is newer): no `match`, no `X | Y` types. Stdlib only.

## Steps
1. Write `tools/unit/updater-host.test.mjs`: `spawnSync("python3", ["-I","-m","unittest","discover","-s","tools/unit/updater","-p","test_*.py","-v"], { cwd: <repo root from import.meta.url>, encoding: "utf8" })`, `assert.equal(r.status, 0, r.stdout + r.stderr)`.
2. Write the Python tests first (zips built in `tempfile` dirs at runtime, no binary fixtures; network via a patched `host._open`, no real GitHub); run the verification command, see **red**. Cover: framing (bad length, bad JSON, unknown `cmd` → `bad_request`); `forbidden_origin` makes no `_open` call; `not_installed`; `bad_release` (bad tag, wrong asset name, no `digest`); `not_newer`; `too_large` (asset size, and a high-ratio entry over a lowered `MAX_UNPACKED_BYTES`); `bad_redirect` (non-allowed host, `http`); `digest_mismatch`; `bad_zip` for `../x`, absolute path, backslash, NUL, symlink `external_attr`, NFC+casefold duplicate, > `MAX_ENTRIES`, no root `manifest.json`; `version_mismatch` (version and `name`); `permission_change` (added permission, added `content_scripts` match, changed `web_accessible_resources`) and a permission removal passes; swap result (`current` new, `previous` old) and `current/` unchanged after every failure; recovery (`current` missing + `previous` present); `busy` while the test holds `flock` on `updater/.lock`, and `check` in that state leaves `previous/` in place; a `stdout` whose `write` raises `BrokenPipeError` still ends with a finished swap. `test_install.py`: `--from <dir> --root <tmp> --profile <tmp>` → config.json values, modes 0700/0755/0644, host manifest `path` + `allowed_origins`, printed ID equals a Python reference of the algorithm, and the reference gives `odhgnbkgpcaklmfofffgnlnmckkgndel` for `/Users/tacengiz/Documents/projects/youtubeQS/extension`; refusal when root is chmod 0777 beforehand; `--from` with an added permission and stdin `n` → exit 1, `current` unchanged; `--uninstall` leaves `extension/`.
3. Implement (only the paths in Files). Before choosing urllib vs `/usr/bin/curl` (K48), run `/usr/bin/python3 -c "import urllib.request;urllib.request.urlopen('https://api.github.com')"` on the Mac and record the result in the report; never `-k`/unverified contexts.
4. Run, see **green**.
5. Commit `T004: native updater host and install script`; PR with `## How I tested`.

## Verification command → expected output
`node --test 'tools/unit/*.test.mjs' && node tools/smoke/run-smoke.mjs` → `# fail 0` and `[smoke] SUMMARY: <n> passed, 0 failed`; `python3 -I -m unittest discover -s tools/unit/updater -p 'test_*.py'` → `OK`

## Review Focus
- Order: lock → recovery → network; `check` never writes without the lock.
- Every `staging` write goes through `O_NOFOLLOW` + `realpath` check; zip `external_attr` modes ignored.
- No code path reads repo, origin or root from env/argv; `API_URL` cannot be changed at runtime.
- `BrokenPipeError` handling covers the reply write only, after the swap.
- `install.sh` quotes every path (root contains a space: `Application Support`).

## Don'ts
- Untouchable: `extension/**`, `.github/workflows/**`, `docs/delix/**`, `docs/delix/delix.json`, existing files in `tools/unit/` and `tools/smoke/`.
- Do not run `install.sh` without `--root` and `--profile` pointing into the scratchpad; never write to the daily Chrome profile or `~/Library/Application Support/Google/Chrome` (K58).
- No `extractall`, no `unzip`, no `shell=True`, no new dependencies.
- If a test looks wrong, do not change it: stop, `NEEDS_CONTEXT`.

## Report contract
`.delix/report.md` (≤ 1–2K tokens): `DONE | DONE_WITH_CONCERNS | NEEDS_CONTEXT | BLOCKED` · commands + output · urllib/curl TLS probe result · PR number · assumptions · remaining work. Read only this card, SPEC §4 REQ-2..4, §8, §9 and `contracts/native-host.md`.

## Review findings (filled by the lead)

### Round 1 (5c9a8c0) · qa ACCEPT_WITH_NOTES · security 🔐 HUMAN_APPROVAL
- [Medium, security] fix: K55 izin denetimi yalnız sayılı alanlara bakıyordu; `chrome_settings_overrides`,
  `devtools_page`, `content_scripts[].world` vb. sessizce kurulurdu. Düzeltildi: varsayılan ret (`7475652`), sözleşme §9b.
- [Low, security] not: install.sh `updater/.lock` almıyor; popup güncellemesiyle eşzamanlı çalışırsa staging çakışır.
- [Low, security] not: `main` zipfile'ın `RuntimeError`/`NotImplementedError`'ını yakalamıyor; cevapsız çıkış (staging yine temizlenir).
- [Low, security + P2 qa] not: `install.sh --from` copytree symlink'i izliyor ve kaynak modlarını koruyor (yerel girdi).
- [P2, qa] not: önce dosya `a` sonra `a/b` girdisi `bad_zip` yerine `io` döner (staging dışına yazım yok).

### Round 2 (7475652) · qa ACCEPT_WITH_NOTES · security 🔐 HUMAN_APPROVAL
- Round 1 Medium kapandı (iki reviewer da doğruladı). Round 1 notları açık kalıyor.
- [Low, security + P2 qa] not: `main` ayrıca `ValueError` (bozuk redirect portu) ve `TypeError` (string olmayan `digest`) yakalamıyor; cevapsız çıkış, `current/` değişmez.
- [Low, security] not: `_string_set` liste olmayan ya da string olmayan izin öğelerini boş sayıyor; sömürülebilir genişleme bulunmadı.
- [Low, security] not: install.sh boş `--root ""`/`--profile ""` değerlerini reddetmiyor (`--uninstall` ile `rm -rf "/updater"`, boş profil günlük Chrome'a düşer).

