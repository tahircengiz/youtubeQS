# design — Tek tıkla güncelleme

[SPEC](SPEC.md) için bileşenler ve akış. Sözleşmeler: [native-host](contracts/native-host.md), [backup-format](contracts/backup-format.md).

## Bileşenler

| Bileşen | Dosya | Sorumluluk |
|---|---|---|
| Popup sürüm satırı | `extension/src/popup/popup.{html,js}` | `UPDATE_CHECK` sor, durumu göster, "Güncelle" → `UPDATE_INSTALL` |
| Güncelleme mantığı (saf) | `extension/src/shared/updater.js` | `compareVersions`, `isFresh(checkedAt, now)`, `stateFromHost(resp)`, `errorText(code)` |
| SW işleyicisi | `extension/src/background/service-worker.js` (+ `updater.js` import) | önbellek, `sendNativeMessage`, `chrome.runtime.reload()` |
| Native host | `tools/updater/host.py` | protokol, doğrulama, swap, kurtarma, kilit |
| Kurulum | `tools/updater/install.sh`, `tools/updater/com.youtubeqs.updater.json.in` | dizinleri kur, host manifest yaz, ID hesapla/bas, `--uninstall` |
| Python testleri | `tools/unit/updater/test_host.py`, `test_install.py` + `tools/unit/updater-host.test.mjs` | `host._open` yamalı, gerçek GitHub yok (`test_paths` içinde) |
| Tam yedek | `extension/src/options/backup.js` (saf) + `options.js` bağlama | v2 oluştur/ayrıştır, v1 uyumu |

## Akış

```mermaid
sequenceDiagram
  participant P as Popup
  participant SW as Service worker
  participant H as host.py
  participant G as GitHub
  P->>SW: UPDATE_CHECK
  SW->>SW: yqs_update_check taze mi (6 sa)?
  SW->>H: {cmd:"check"}
  H->>G: GET /repos/tahircengiz/youtubeQS/releases/latest
  H-->>SW: {ok, installed, latest, newer}
  SW-->>P: UpdateState
  P->>SW: UPDATE_INSTALL
  SW->>H: connectNative + {cmd:"update"}
  H->>G: asset indir (izinli host'lar)
  H->>H: digest + zip + sürüm doğrula, staging, swap
  H-->>SW: {ok:true, from, to}
  SW->>SW: yqs_update_check sil, chrome.runtime.reload()
```

## Dizin düzeni (K43)

```
~/Library/Application Support/youtubeQS/
  extension/current/    Chrome'un "Load unpacked" ile yüklediği dizin (gerçek dizin)
  extension/previous/   bir önceki sürüm (elle geri dönüş)
  extension/staging/    geçici; her update başında silinir
  updater/host.py
  updater/.lock
  updater/config.json   kök ve izinli origin (install.sh yazar)
  updater/updater.log   K60
~/Library/Application Support/Google/Chrome/NativeMessagingHosts/com.youtubeqs.updater.json
```

## Kısa ADR'ler

- **Neden native host (A)?** Unpacked eklenti dosya yazamaz; B geliştirme checkout'unu bozar; C policy (R2) ister.
- **Neden SW + `connectNative`?** Popup kapanınca sayfa ölür. Chrome 105+ açık bir native port'u SW için keep-alive
  sayar; bekleyen tek seferlik `sendNativeMessage` için bu belgelenmemiştir, bu yüzden `update` port ile gider (K45).
  Host stdout kapansa da swap'ı bitirir.
- **Neden symlink yok?** Chrome yolu çözerek ID türetir; `current` symlink olursa her sürümde ID değişir (K43).
- **Neden ID sabitleme yok?** Kurulum yolu sabit; `key` geliştirme ve kurulu eklentinin birlikte yüklenmesini engeller (K42).
