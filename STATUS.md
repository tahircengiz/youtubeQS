# youtubeQS durum

**Son güncelleme:** 2026-11-29 · **Sürüm:** v0.5.0 (`0804ad0`) · [Release](https://github.com/tahircengiz/youtubeQS/releases/tag/v0.5.0)

## Hedef

v0.4.0 sonrasında öncelikli üç iş (sayfa bazlı gösterim toggle'ları, kanal listelerinin depolaması, CI ve unit testler),
ardından v0.5.0 sürümü ve options sayfasının cilası.

## Adımlar

- ✔ Sayfa bazlı gösterim toggle'ları (`showOn*`) çalışıyor: [#3](https://github.com/tahircengiz/youtubeQS/pull/3) (`01c25c3`)
- ✔ Kanal listeleri ayar item'ından ayrı, parçalı sync anahtarlarına taşındı; 8 KB item sınırı artık ayar kaydını bozmuyor: [#3](https://github.com/tahircengiz/youtubeQS/pull/3)
- ✔ CI (`.github/workflows/ci.yml`: `node --check` + Node unit testleri): [#4](https://github.com/tahircengiz/youtubeQS/pull/4) (`7b88a5c`)
- ✔ Türkçe clickbait eşleşme düzeltmesi (`\b` ASCII sınırı, `İ` case-folding): [#4](https://github.com/tahircengiz/youtubeQS/pull/4)
- ✔ README v0.4.0 ve v0.5.0 özellikleriyle güncellendi: [#4](https://github.com/tahircengiz/youtubeQS/pull/4), [#6](https://github.com/tahircengiz/youtubeQS/pull/6)
- ✔ Options "Kanallar" kartı (liste, arama, kaldırma, canlı güncelleme), Chrome'da elle doğrulandı: [#5](https://github.com/tahircengiz/youtubeQS/pull/5) (`97b731c`)
- ✔ v0.5.0: manifest [#6](https://github.com/tahircengiz/youtubeQS/pull/6) (`0804ad0`), etiket `v0.5.0`, GitHub release yayında
- ✔ Options sayfası kontrast düzeltmeleri (WCAG AA) ve smoke README'ye TEST 27c satırı: [#7](https://github.com/tahircengiz/youtubeQS/pull/7) (`c0b982c`)
- ✔ `chrome://extensions` Errors incelemesi (2026-11-29): service worker hatası yok. İki kayıt var, ikisi de `content-script.js` başlangıcındaki sayfa betiği enjeksiyonundan (`heatmap-extractor.js` satır 54, `player-bridge.js`): "Unsafe attempt to load URL chrome-extension://…". Manifest doğru, normal 7 sayfa yüklemesinde tekrar etmedi; en olası neden eklenti yeniden yüklenirken açılan YouTube sayfası (doğrulanmadı). Öneri: "Clear all", eklentiyi yeniden yüklemeden tekrar ederse `onerror` ile tek yeniden deneme eklemek
- ◻ #3 davranışlarının gerçek YouTube'da sayfa türü bazında denenmesi (ana sayfa, arama, kanal, izleme, playlist)
- ◻ İsteğe bağlı: release'e `extension/` zip eki

**Testler:** `node --test 'tools/unit/*.test.mjs'` 150/150 · `tools/smoke/smoke-test.html` 337/337 (tarayıcıda) · CI yeşil.

## Kararlar

- K1: Toggle'ı olmayan sayfalar açık kalır. `/feed/*` ana sayfa toggle'ını, `/watch` sayfasındaki küçük resimler sidebar
  toggle'ını izler. "İzleme sayfası" kapalıyken yalnız panel gizlenir; player araçları çalışmaya devam eder.
- K2: Kanal listeleri sync'te `yqs_blocked_*` / `yqs_favorites_*` parçalarında durur. Content script listelere service
  worker mesajlarıyla erişir (`GET_CHANNEL_LISTS`, `UPDATE_CHANNEL_LIST`). Eski düzen kayıpsız taşınır.
- K3: npm bağımlılığı yok. Tarayıcı smoke testi CI'a bağlanmadı.
- K4: Kanallar kartında kanal adı önce `yqs_channel_index`'ten, sonra cache'teki `channel:<id>` kaydından okunur.
  Kaldırmalar sırayla yazılır (okuma-değiştirme-yazma yarışı).
- K5: Başarı mesajları nötr metin ve yeşil SVG ikonla gösterilir; yeşil metin açık zeminde düşük kontrastlı.
- K6: PR'lar squash merge edilir, commit mesajları İngilizce; release notları Türkçe.

## Açık riskler

- [Orta] v0.5.0'dan v0.4.0'a dönülürse kanal listeleri görünmez. Önlem: dönmeden önce options'tan JSON dışa aktar.
- [Düşük] Clickbait düzeltmesinin beklenen etkisi: Türkçe clickbait başlıkları artık 7 ya da 15 puan kaybedebilir.
- [Düşük] Sürüm bir bütün olarak Chrome'da elle denenmedi; Kanallar kartı denendi.

## Takip (henüz dokunulmadı)

- Clickbait: `LIST_PATTERN` "10 şey" ve "5 neden" kalıplarını yakalamıyor. EN `mind[\s-]*blow\b` "mind-blowing"i
  yakalamıyor. Türkçe etiketlerden üretilen flag kodları bozuk (`PHRASE__OK_S_YLEMI`).
- description-quality: "İndirim kodu" (büyük İ) sponsor sayımına girmiyor.
- Options: `subtitle-preview-stage` sıkışık padding ve bir iç içe kart (tasarım denetimi bulgusu, karar bekliyor).
- README'de "Tasarım notları" başlığı iki kez geçiyor.
- Fikirler (öncelik sırasıyla): cache'i 10 MB sınırına karşı korumak (`unlimitedStorage`, türe göre ayrı anahtar);
  SponsorBlock ve DeArrow için hash-prefix sorgusu; popup yenileme; başlık ve anahtar kelime filtresi; klavye
  kısayolları; "skor yanlış" işaretleme; IntersectionObserver; Shorts desteği; lokalizasyon (en/tr).
