# Sözleşme — yedek dosyası v2

Options "Yedekleme & Restore". Dosya adı `youtubeQS-backup-<ISO zaman>.json`.

```json
{
  "_format": "youtubeQS-settings",
  "_version": 2,
  "_exportedAt": "2026-12-19T15:00:00.000Z",
  "settings": { "...": "stripChannelLists(getSettings()); 'API anahtarını dahil et' işaretsizse apiKey yok" },
  "channelLists": { "<liste adı>": ["UC…"] },
  "scoreReports": { "v": 1, "items": [] },
  "timeSaved": { "...": "storage.local.yqs_time_saved" }
}
```

- `_format` v1 ile aynı kalır; `_version` 2. Kanal listeleri yalnız `channelLists`'te durur (v2 `settings` içinde
  liste yok); adları `CHANNEL_LIST_PREFIXES` anahtarlarıdır (`getChannelLists()` / `saveChannelLists()` biçimi).
- Dahil değil: `yqs_cache*`, `yqs_quota`, `yqs_channel_index`, `yqs_update_check`.

## İçe aktarma

| Dosya | Davranış |
|---|---|
| `_format` farklı | hata "Geçersiz dosya" |
| `_version` > 2 ya da sayı değil | hata "Desteklenmeyen versiyon" |
| v1 | bugünkü davranış: `settings` ve içindeki kanal listeleri yüklenir; itiraz ve istatistik değişmez |
| v2 | var olan her bölüm değiştirilir (K51); olmayan bölüme dokunulmaz; `settings` içinde liste gelirse yok sayılır |
| > 20 MB | `file.text()` çağrılmadan reddedilir |

- `settings` içinde `apiKey` yoksa mevcut anahtar korunur.
- Bölüm doğrulayıcıları; geçersiz bölüm atlanır ve durum satırında söylenir, diğerleri yüklenir:
  - `settings`: mevcut `sanitize-settings` yolu.
  - `channelLists`: yalnız `CHANNEL_LIST_PREFIXES` anahtarları, `Object.hasOwn` ile okunur (`__proto__` ve bilinmeyen
    anahtar yok sayılır); kimlikler mevcut kanal kimliği kalıbından geçer. Bölümde olmayan ya da dizi olmayan liste
    adı `[]` olur (bölüm bütün olarak değiştirir, K51). İçe aktarılan nesneler spread ya da `for…in`
    ile birleştirilmez.
  - `scoreReports`: yeni geri yükleme doğrulayıcısı (`sanitizeReport` değil; o zaman damgalarını ve `extVersion`'ı
    yeniden yazar): öğe şeması, `VIDEO_ID_RE`, not uzunluğu, `DETAILS_MAX_BYTES`, ISO tarih denetimi, `REPORT_CAP` (500);
    `createdAt`/`updatedAt`/`extVersion` korunur.
  - `timeSaved`: `normalizeTimeSaved`, ardından `byMonth` en yeni 24 ay.
- Yazma yolu: options sayfası `storage.sync` (ayarlar, listeler) ve `storage.local` (`yqs_score_reports`,
  `yqs_time_saved`) anahtarlarına doğrudan yazar (K53).
- İçe aktarılan her metin `textContent` ile gösterilir.
- Uygulamadan önce `confirm()`: "Bu dosya mevcut ayarların, kanal listelerinin, itirazların ve istatistiğin yerine
  geçecek." Dosyada mevcut anahtardan farklı bir `apiKey` varsa metne "API anahtarı da değişecek." eklenir.
