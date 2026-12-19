# SPEC — "Skor yanlış" işaretleme (skor itirazları)

> Size: **M** · Tier: 2 · Date: 2026-12-19 · Status: **approved (gate 1, 2026-12-19)** · **closed (2026-12-19)**: T001 #32, T002 #33, T003 #34
> Source: grill kararları K18–K21 (kullanıcı), K22–K28 (lead varsayımı ve architect düzeltmeleri), K29 (kullanıcı, gate 1). Proje K numaraları STATUS.md'deki K17'nin devamıdır.

## 1. Goal
Kullanıcı, izleme sayfasındaki panelden skorunu yanlış bulduğu videoyu "skor yüksek" ya da "skor düşük" diye
işaretler; o anki skor ve faktör dökümü yerelde saklanır. İşaretler options sayfasında listelenir, silinir ve JSON
olarak indirilir. Başarı: sonraki skor kalibrasyonu (#30 gibi) tahmin yerine bu JSON'daki gerçek örneklerle yapılabilir.

## 2. Out of scope
- Küçük resim badge'inden ya da tooltip'inden işaretleme (K18).
- İçe aktarma (import), "tümünü sil", arama/filtre, sıralama seçenekleri.
- Kayıtları sync'e, ayar yedeğine ya da herhangi bir dış servise göndermek.
- İşaretlere göre skoru otomatik düzeltmek; istatistik sayfasında gösterim.
- Shorts ve skoru olmayan videolar.

## 3. Requirements (testable)

### Requirement: REQ-1 Panelden işaretleme
The system SHALL izleme paneli bir skor (sayı) gösterdiğinde panelde "Skor yüksek" ve "Skor düşük" düğmelerini göstermek;
birine tıklanınca o anki skor anlık görüntüsüyle bir kayıt oluşturmak.
#### Scenario: İşaretleme
- WHEN skoru 72 olan videonun panelinde "Skor yüksek"e tıklanır
- THEN `yqs_score_reports` içinde o videoId için `direction: "too_high"`, `score: 72` ve faktör dökümünü taşıyan tek kayıt olur
- AND panel "İşaretlendi: skor yüksek · Geri al" durumuna geçer ve not alanı açılır
#### Scenario: Skor yok
- WHEN panel "Skor hesaplanamadı" gösterir (skor null, hata ya da unscorable)
- THEN işaretleme düğmeleri görünmez
#### Scenario: SPA geçişi
- WHEN A videosu işaretliyken SPA ile B videosuna geçilir, sonra A'ya dönülür
- THEN B'nin panelinde iki düğme, A'nın panelinde "İşaretlendi" görünür; panelin `videoId`'sine uymayan geç gelen kayıt okuması atılır
- AND kayıt durumu panel çizimine girdi olarak verilir (`buildWatchPanelHTML(data, report)`), skor cevabı sonradan gelse de işaretli durumu silmez

### Requirement: REQ-2 İsteğe bağlı not
The system SHALL işaretten sonra tek satırlık, en fazla 200 karakterlik not alanı sunmak; not boş bırakılabilir, Enter ya
da "Kaydet" ile mevcut kayda yazılır. Not, aynı videoId ve aynı yönle `SCORE_REPORT_SAVE` olarak gönderilir; bu
durumda yalnız `note` ve `updatedAt` değişir, `createdAt` ve ilk anlık görüntü korunur.
#### Scenario: Not ekleme
- WHEN işaretli videoda nota "intro 4 dk boş" yazılıp Enter'a basılır
- THEN kaydın `note` alanı bu metin olur, `createdAt` değişmez, `updatedAt` güncellenir
#### Scenario: Uzun not
- WHEN 250 karakterlik not gönderilir
- THEN kayda `note.trim().slice(0, 200)` yazılır

### Requirement: REQ-3 Kalıcılık, geri alma, tekrar işaret
The system SHALL video başına en fazla bir kayıt tutmak; işaretli video yeniden açıldığında paneli işaretli durumda
göstermek; "Geri al" kaydı silmek.
#### Scenario: Yenileme sonrası
- WHEN işaretli video sayfası yenilenir
- THEN panel yine "İşaretlendi: …" durumunu ve kayıtlı notu gösterir
#### Scenario: Geri al
- WHEN "Geri al"a tıklanır
- THEN kayıt silinir ve panel iki düğmeli duruma döner
#### Scenario: Üzerine yazma
- WHEN aynı video için farklı yönde kayıt kaydedilir (ör. geri alınıp "Skor düşük" seçilir ya da başka sekmeden)
- THEN listede o videoId için tek kayıt vardır; son yönü, yeni anlık görüntüyü ve yeni `createdAt`'i taşır

### Requirement: REQ-4 Kayıt sınırı
The system SHALL en çok 500 kayıt tutmak; 501. kayıt eklenince `createdAt`'i en eski olan kaydı düşürmek (not
düzenlemek kaydı korumaya almaz).
#### Scenario: Sınır
- WHEN 500 kayıt varken yeni bir video işaretlenir
- THEN kayıt sayısı 500 kalır, yeni kayıt vardır, en eski kayıt yoktur

### Requirement: REQ-5 Options listesi ve silme
The system SHALL options "Skor" sekmesinde "Skor itirazları" kartında kayıtları `createdAt` azalan sırada listelemek: başlık
(izleme linki), kanal, skor (tier rengiyle), yön, not, tarih ve kaldır düğmesi; kayıt yoksa boş durum metni.
#### Scenario: Silme
- WHEN bir satırın kaldır düğmesine tıklanır
- THEN kayıt depodan silinir ve satır listeden kalkar
#### Scenario: Canlı güncelleme
- WHEN options açıkken bir YouTube sekmesinde video işaretlenir
- THEN liste yenilemeden yeni satırı gösterir (K12 deseni: `chrome.storage.onChanged`)

### Requirement: REQ-6 JSON dışa aktarma
The system SHALL karttaki "JSON indir" düğmesiyle tüm kayıtları `youtubeQS-score-reports-<ts>.json` dosyası olarak
indirmek; kayıt yokken düğme pasif olmak.
#### Scenario: İndirme
- WHEN 3 kayıt varken "JSON indir"e tıklanır
- THEN dosya `{ _exportedAt, extVersion, count: 3, reports: [...] }` biçimindedir ve API anahtarı ya da ayar içermez

### Requirement: REQ-7 Doğrulama ve tek yazıcı
The system SHALL depoya yalnız service worker'dan yazmak; gelen kaydı `sanitizeReport` ile doğrulamak ve geçersizini
reddetmek.
#### Scenario: Geçersiz girdi
- WHEN videoId 11 karakterlik `[A-Za-z0-9_-]` değildir ya da direction `too_high`/`too_low` değildir
- THEN SW `{ ok: false, error: "INVALID_REPORT" }` döner ve depo değişmez
#### Scenario: Eşzamanlı yazma
- WHEN iki sekme aynı anda farklı videoları işaretler
- THEN iki kayıt da depoda olur (yazmalar sıraya alınır, kayıp güncelleme yok)

## 4. Interface contracts
| Kind | Name | Signature / shape | Consumer |
|---|---|---|---|
| module (yeni, saf) | `extension/src/shared/score-reports.js` | `REPORT_CAP = 500`, `NOTE_MAX = 200`, `DETAILS_MAX_BYTES = 16384`; `sanitizeReport(input, { now, extVersion }) -> Report \| null`; `upsertReport(items, report, cap = REPORT_CAP) -> Report[]` (yeni dizi, `createdAt` azalan; aynı videoId + aynı yön: `createdAt` ve anlık görüntü korunur, `note`/`updatedAt` güncellenir; farklı yön: tam değiştirme); `removeReport(items, videoId) -> Report[]`; `buildReportRows(items) -> Row[]` (options satır modeli: başlık, link, kanal, skor, tier, yön etiketi, not, tarih metni); `buildExport(items, { now, extVersion }) -> object`; `exportFileName(now) -> string` | store, options, unit test |
| module (yeni) | `extension/src/background/score-reports-store.js` | `saveReport(input, { now, extVersion }) -> Promise<{ ok, report } \| { ok: false, error }>`; `deleteReport(videoId) -> Promise<{ ok } \| { ok: false, error }>`; modül düzeyinde `writeQueue` (desen: `time-saved.js` `recordTimeSaved`) | SW switch yalnız buna yönlendirir; unit test (`chrome.storage.local` mock) |
| storage key | `STORAGE_KEYS.scoreReports = "yqs_score_reports"` (local) | `{ v: 1, items: Report[] }` | yalnız store yazar; content script ve options `chrome.storage.local.get` ile doğrudan okur, options `onChanged` dinler |
| message | `SCORE_REPORT_SAVE` | `{ type, report: { videoId, direction, note, snapshot } }` → `{ ok: true, report }` \| `{ ok: false, error }` | content script |
| message | `SCORE_REPORT_REMOVE` | `{ type, videoId }` → `{ ok: true }` \| `{ ok: false, error }` | content script, options |
| type | `Report` | `{ videoId, title, channelId, channelTitle, direction: "too_high"\|"too_low", note, score, tier, confidence, confidenceTier, details: { factors, usedFactors, missing, effectiveWeights, penalties, clickbait, heatmap, confidenceInfo, durationSec, ageDays, categoryId }, extVersion, createdAt, updatedAt }` (ISO tarih) | hepsi |

`snapshot` = content script'in paneli çizdiği skor girdisi (`score, tier, confidence, confidenceTier, title, channelId,
channelTitle, details`); `sanitizeReport` yalnız yukarıdaki alanları alır. `details` düz JSON olarak kopyalanır ve
yalnız listedeki üst düzey anahtarlar kalır (`sponsorSummary`, `dearrow` atılır); iç sayılar dokunulmadan kalır
(`durationSec: 3600` korunur). Serileştirilmiş `details` 16 KB'ı aşarsa kayıt `INVALID_REPORT` olur. Yalnız `score` ve
`confidence` 0–100'e sıkıştırılır; metinler kısaltılır (başlık ≤ 300, kanal adı ve kanal ID'si ≤ 120). Sayısal olmayan
`score` reddedilir, sayısal olmayan `confidence` `null`, bilinmeyen `tier` `"gray"` olur (K30).

Design system: [options.css `:root` token'ları](../../extension/src/options/options.css) ve options.html'deki SVG sprite
(`yqs-i-*`); panelde mevcut `yqs-wp-*` sınıfları ve [badge.css](../../extension/src/content/badge.css). Yeni ikon SVG, emoji değil.

## 5. Data and migration
Yeni local anahtar `yqs_score_reports`; migration yok. `unlimitedStorage` izni zaten var, manifest değişmez. Geri alma:
özelliği kaldıran sürümde anahtar okunmaz; veri silinmez, gerekirse elle silinir.

## 6. Security note
- Korumalı yol yok (`manifest.json`, CI workflow'u, sır dokunulmuyor) · Tier 2.
- Not ve başlık kullanıcı/API metnidir: panelde ve options'ta `escapeHtml` ya da `textContent` ile basılır (eklenti sayfasında XSS yok).
- SW mesajları yalnız eklentinin kendisinden kabul edilir (`sender.id === chrome.runtime.id`), girdi `sanitizeReport`'tan geçer.
- Dış sisteme yazma yok. Tek yerel anahtar, tek yazıcı (SW), yazmalar promise kuyruğuyla sıralı; `storage.set` hatasında
  `{ ok: false, error: "STORAGE_FAILED" }` döner, panel hata metni gösterir ve işaretsiz kalır (K25).
- Dışa aktarma yalnız kayıtları içerir; API anahtarı ve ayarlar yok.

## 7. Acceptance criteria (DoD)
- [x] Saf mantık (REQ-2/3/4/6/7 ve REQ-5 satır modeli): `tools/unit/score-reports.test.mjs`; en az: not trim+slice,
  `createdAt` korunur, farklı yön tam değiştirir, 501. kayıt en eski `createdAt`'i düşürür, `durationSec: 3600` korunur,
  `sponsorSummary`/`dearrow` atılır, 16 KB üstü `details` reddedilir, geçersiz videoId/direction reddedilir, export biçimi.
- [x] Store (REQ-7): `tools/unit/score-reports-store.test.mjs`, `chrome.storage.local` mock'uyla: iki paralel kayıt ikisi de
  kalır; `set` reddi `STORAGE_FAILED` döner ve depo değişmez; geçersiz girdi `INVALID_REPORT` döner ve depo değişmez.
- [x] Panel (REQ-1/3): mevcut TEST 28 harness'ında (`tools/smoke/content-script-harness.html`) senaryolar: skorlu panelde iki
  düğme, skorsuzda yok; işaretle sonra "İşaretlendi"; A işaretli, B'ye SPA geçişinde iki düğme, A'ya dönüşte "İşaretlendi".
- [x] Options DOM bağlantısı (REQ-5/6: kaldır, canlı güncelleme, pasif düğme) için smoke harness'ı kurulmaz; aşağıdaki elle
  doğrulamada denenir. Verification command: `node --test 'tools/unit/*.test.mjs' && node tools/smoke/run-smoke.mjs` → 0 failed
- [x] Gerçek YouTube'da yüklü eklentide (eklenti yenilendikten sonra): bir video işaretlenir, not eklenir, sayfa yenilenir
  (durum korunur), options'ta görünür, JSON indirilir, silinir; ekran görüntüsüyle
- [x] Tier 2: `qa` ACCEPT ve `security` CLEAN
- [x] PR gövdesinde "## How I tested"

## 8. Open questions
- Yok.

## 9. Decisions
- K18 (kullanıcı, geri alınır): İşaretleme yalnız izleme panelinde; badge tıklanamaz ve kart linkinin içinde.
- K19 (kullanıcı, geri alınır): Kullanıcıdan yön + isteğe bağlı ≤ 200 karakter not alınır; kayıt tıklamada oluşur, not sonradan eklenir.
- K20 (kullanıcı, geri alınır): Liste options "Skor" sekmesinde yeni kartta; Kanallar kartının liste/kaldır düzeni ve ayar dışa aktarmanın dosya indirme kodu yeniden kullanılır.
- K21 (kullanıcı, geri alınır): `chrome.storage.local`, video başına 1 kayıt (üzerine yazar), en çok 500, en eski düşer.
- K22 (lead, geri alınır): Depoya tek yazıcı service worker; content script ve options mesajla yazar. Saf mantık `shared/score-reports.js`'te, unit test edilebilir (AX/DX).
- K23 (lead, geri alınır): Anlık görüntü content script'ten gelir (kullanıcının gördüğü skor), SW yeniden hesaplamaz; SW yalnız doğrular ve kırpar.
- K24 (lead, geri alınır): İşaretli durumda yön değiştirmek için önce "Geri al"; ayrı "yönü değiştir" düğmesi yok (daha az UI durumu).
- K25 (lead, geri alınır): Yazma hatasında iyimser UI yok; panel SW cevabını bekler.
- K26 (lead, geri alınır): Kayda `extVersion` ve `effectiveWeights` girer; farklı sürümlerin ve ağırlıkların kayıtları kalibrasyonda ayrılabilir.
- K27 (lead, geri alınır): Depo erişimi store modülünde (`score-reports-store.js`, `writeQueue`); SW switch ince kalır, yazma yolu unit test edilir (architect bulgusu 3).
- K28 (lead, geri alınır): Options için yeni smoke harness'ı yok; satır modeli ve export saf fonksiyonla unit test edilir, DOM bağlantısı elle doğrulanır (architect bulgusu 4; Kanallar kartının `channel-rows.js` deseni).
- K29 (kullanıcı, geri alınır): Okuma mesajı yok (`SCORE_REPORT_GET`, `SCORE_REPORTS_LIST` çıkarıldı); okuyucular depoyu doğrudan okur, SW yalnız SAVE/REMOVE işler. Tek yazıcı kuralı (K22) korunur (architect P2).
- K30 (lead, dispatch, geri alınır): Architect job B'nin 5 P2 `fix` bulgusu kartlarda çözüldü: sayısal olmayan `snapshot.score` reddedilir (`INVALID_REPORT`); yabancı `sender.id` `{ ok: false, error: "INVALID_REPORT" }` alır; 120 karakter sınırı `channelTitle` ve `channelId` için; panel daraltılınca işaret satırı görünür kalır; options tier rengi `stats.css:259-263` paletinden birebir kopyalanır.
- K31 (lead, dispatch, geri alınır): T003'ün yüklü eklentide elle denetimi implementer'dan merge sonrası lead adımına taşındı (arka plan `-p` oturumunda yüklü eklenti yok); 2026-12-19'da gerçek Chrome'da yapıldı.
- K32 (lead, review, geri alınır): T002 security Low kabul edildi, düzeltilmedi: panel düğme olayları `e.isTrusted` bakmıyor ve `videoId`'yi `panel.dataset`'ten okuyor; YouTube sayfa betiği yerel kayıt oluşturup silebilir. Etki yalnız yerel, SW girdiyi doğruluyor, mevcut panel düğmeleri de aynı desende.
- K33 (lead, review, geri alınır): T003 qa P2 kabul edildi, düzeltilmedi: options sayacı ve dışa aktarma düğmesi `items.length`, satırlar `buildReportRows` (falsy kayıtları atar) kullanıyor; SW yalnız temizlenmiş kayıt yazdığı için uyumsuzluk erişilemez.
