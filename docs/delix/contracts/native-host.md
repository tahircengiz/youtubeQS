# Sözleşme — native host `com.youtubeqs.updater`

Chrome native messaging: stdin/stdout, her mesaj 4 bayt little-endian uzunluk + UTF-8 JSON. Host bir istek okur, bir
cevap yazar, çıkar. SW `check`'i `sendNativeMessage`, `update`'i `connectNative` portuyla gönderir (K45); host için
fark yoktur. Cevap ≤ 1 MB. Cevabı yazarken stdout kapalıysa (`BrokenPipeError`, SIGPIPE yok sayılır) host başladığı
swap'ı yine bitirir, yalnız log'a yazar. Host başlarken SIGTERM ve SIGHUP'ı da yok sayar: Chrome portu kapatıp host'a
sinyal gönderse bile başlamış swap yarıda kalmaz. Chrome kaller origin'i `argv[1]` olarak verir.

## İstekler

| İstek | Anlam |
|---|---|
| `{"cmd":"check"}` | son release'i sor, dosyaya dokunma (kurtarma hariç) |
| `{"cmd":"update"}` | son release daha yeniyse doğrula ve kur |

`cmd` dışındaki alanlar yok sayılır. Başka `cmd` ya da bozuk JSON → `{"ok":false,"error":"bad_request"}`.

## Cevaplar

- `check` başarı: `{"ok":true,"installed":"0.8.0","latest":"0.9.0","newer":true}`
  (`installed` = `extension/current/manifest.json` `version`, K50)
- `update` başarı: `{"ok":true,"from":"0.8.0","to":"0.9.0"}`
- Hata: `{"ok":false,"error":"<kod>","detail":"<kısa İngilizce açıklama>"}`

| Kod | Ne zaman |
|---|---|
| `bad_request` | bilinmeyen `cmd`, çerçeveleme hatası |
| `not_installed` | `extension/current/manifest.json` yok ya da okunamıyor |
| `network` | GitHub'a ulaşılamadı, HTTP ≠ 200, zaman aşımı (15 sn) |
| `bad_release` | `tag_name` `^v\d+\.\d+\.\d+$` değil, asset yok/adı uymuyor, `digest` yok |
| `not_newer` | `update` ama `latest` ≤ `installed` |
| `too_large` | asset > 10 MB ya da açılmış toplam > 50 MB |
| `bad_redirect` | indirme yönlendirmesi izinli host dışında |
| `digest_mismatch` | sha256 ≠ `digest` |
| `bad_zip` | zip açılamıyor, mutlak yol, `..`, symlink girdisi, kökte `manifest.json` yok |
| `version_mismatch` | zip `manifest.json` `version` ≠ etiket, ya da `name` ≠ `youtubeQS` |
| `permission_change` | yeni manifest izin/erişim kümesini genişletiyor ya da güvenlik alanını değiştiriyor (K55) |
| `forbidden_origin` | `argv[1]` ≠ `chrome-extension://<izinli-ID>/` (K56); ağa çıkılmaz |
| `busy` | kilit tutuluyor |
| `io` | dosya sistemi hatası (swap öncesi; `current/` değişmez) |
| `internal` | beklenmeyen istisna (host hatası); `detail` yalnız istisna türü, mesaj metni yok |

Her hata log'a `error <kod> cmd=<check|update|->` satırı yazar (`io` ve `internal`'da sonuna istisna türü eklenir).
Bilinmeyen `cmd` log'a `-` olarak geçer; istek içeriği, URL ve cevap gövdesi log'a yazılmaz.

## Doğrulama (sırayla, `update`)

1. Kilit: `updater/.lock` üzerinde `fcntl.flock(LOCK_EX|LOCK_NB)` (`O_NOFOLLOW` ile açılır; symlink ise `io`); alınamazsa `busy` (`check` için de aynı: kilit
   yoksa kurtarma yok, dosyaya dokunma yok, `busy`). K54.
2. Kurtarma (yalnız kilit elindeyken, `check` dahil): `current/` yok ve `previous/` var → `previous/` → `current/`.
3. `GET https://api.github.com/repos/tahircengiz/youtubeQS/releases/latest` (TLS doğrulamalı, `Accept: application/vnd.github+json`,
   zaman aşımı 15 sn, yönlendirme izlenmez); cevap akışla okunur ve 1 MB'ı aşınca kesilir (`network`).
4. `tag_name` kalıbı; `latest` > `installed` (sayısal üçlü karşılaştırma).
5. Asset: adı tam `youtubeQS-<tag>.zip`, `size` ≤ 10 MB, `digest` `sha256:<64 hex>`; `browser_download_url` tam olarak
   `https://github.com/tahircengiz/youtubeQS/releases/download/<tag>/<ad>` olmalı, değilse `bad_release`.
6. İndirme: yalnız Python `urllib` (curl yedeği yok). Yönlendirme otomatik izlenmez; her `Location` bağlanmadan önce
   denetlenir: host ∈ {`github.com`, `objects.githubusercontent.com`, `release-assets.githubusercontent.com`}, yalnız
   `https`, port 443; en çok 5 adım (fazlası ya da izinsiz host `bad_redirect`). Gövde akışla okunur ve `size` alanına
   güvenilmeden 10 MB'ı aşınca kesilir (`too_large`).
7. sha256 = `digest`.
8. Zip denetimi (açmadan önce tüm girdiler): girdi sayısı ≤ 2.000; ad NFC'ye normalize edilir; mutlak yol, `..`, boş
   bileşen, ters bölü, NUL/kontrol karakteri yok; `external_attr` dosya türü yalnız düzenli dosya ya da dizin (S_IFLNK ve
   diğer özel türler red); NFC + casefold sonrası çift ad yok (APFS); kökte `manifest.json` var. Herhangi biri → `bad_zip`.
9. `staging/` sil, yeniden oluştur; `extractall`/`unzip` kullanmadan girdi girdi aç: hedefin `realpath`'i
   `realpath(staging)` altında olmalı, symlink izlenmez (`O_NOFOLLOW`); dosyalar 0644, dizinler 0755 (`external_attr`
   modu yok sayılır); kopyalarken gerçekte açılan bayt toplamı 50 MB'ı aşarsa kes → `too_large`.
   Sonra `staging/manifest.json` `version` = etiket (`v` olmadan), `name` = `youtubeQS`.
9b. İzin denetimi (K55): `staging/` ve `current/` manifest'lerinde `permissions`, `optional_permissions`,
   `host_permissions`, `optional_host_permissions`, tüm `content_scripts[].matches` birleşimi küme olarak karşılaştırılır:
   yeni kümede eskide olmayan değer varsa `permission_change` (string olmayan öğe ya da liste olmayan alan değeri de
   etiketli kanonik JSON olarak kümeye girer, yani artış sayılır ve aynı metinli bir string öğeyle eşleşmez). Varsayılan ret: serbest liste (`manifest_version`, `name`,
   `short_name`, `version`, `version_name`, `description`, `icons`, `action`, `background`, `options_page`,
   `options_ui`, `default_locale`, `minimum_chrome_version`, `author`, `homepage_url`), yukarıdaki küme alanları ve
   `content_scripts` dışındaki her üst düzey alan derin eşit değilse `permission_change` (ör. `externally_connectable`,
   `web_accessible_resources`, `content_security_policy`, `key`, `chrome_settings_overrides`, `devtools_page`).
   `content_scripts` girdileri `js`/`css` çıkarılınca eski girdilerin alt kümesi olmalı (`world`, `all_frames`,
   kaldırılan `exclude_matches` yakalanır). İzin azalması serbesttir (T004 review round 1).
10. Swap: `previous/` sil → `current/` → `previous/` → `staging/` → `current/`; ardından üst dizin `fsync`.
11. Log satırı, cevap.

## Host manifest (`com.youtubeqs.updater.json`)

```json
{
  "name": "com.youtubeqs.updater",
  "description": "youtubeQS updater",
  "path": "/Users/<user>/Library/Application Support/youtubeQS/updater/host.py",
  "type": "stdio",
  "allowed_origins": ["chrome-extension://<yeni-ID>/"]
}
```
`install.sh` yeni ID'yi kurulum yolundan hesaplar (Chrome unpacked: `sha256(mutlak yol)` ilk 32 hex, `0-f` → `a-p`)
ve basar; lead Chrome'daki ID ile karşılaştırır. Algoritma 2026-12-19'da doğrulandı: checkout yolu
`/Users/tacengiz/Documents/projects/youtubeQS/extension` (sondaki `/` yok) → `odhgnbkgpcaklmfofffgnlnmckkgndel`.

Kurulum kökü ve izinli origin kurulumda `updater/config.json`'a yazılır (`{"install_root": "...",
"allowed_origin": "chrome-extension://<ID>/"}`); host bunu `Path(__file__).resolve().parent` içinden okur, ortam ya da
argv'den değil (K58). Dosya yoksa ya da bozuksa host `not_installed` döner. Shebang `#!/usr/bin/python3 -I` (K56).

## Test enjeksiyonu (K47)

`host.py` sabitleri modül düzeyinde (`API_URL`, `ALLOWED_HOSTS`; kök ve origin `config.json`'dan); testler modülü import edip bunları
yerel fixture sunucusuna yönlendirir. Ortam değişkeni ya da komut satırı ile değiştirilemez.
