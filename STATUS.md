# youtubeQS durum

**Son güncelleme:** 2026-12-20 · **Sürüm:** v0.9.3 (`5bda351`) · [Release](https://github.com/tahircengiz/youtubeQS/releases/tag/v0.9.3)
· **Önceki:** v0.9.2 (`a370c54`) · [Release](https://github.com/tahircengiz/youtubeQS/releases/tag/v0.9.2); v0.9.3 = v0.9.2 + #52 (options `Object.hasOwn`), #53 (install.sh), #54 (yedek tarihleri), #55 (`storage.local` TRUSTED_CONTEXTS), #56 (manifest)

## Son iş: tek tıkla güncelleme (2026-12-19, kapandı)

Hedef: popup'taki "Güncelle" GitHub'daki son release'i native messaging host ile kurup eklentiyi yeniden yüklesin.
[SPEC](docs/delix/SPEC.md) gate 1 onaylı (K39–K61); kartlar [T004](docs/delix/tasks/T004-native-updater-host.md),
[T005](docs/delix/tasks/T005-sw-popup-update-flow.md), [T006](docs/delix/tasks/T006-backup-v2.md).

- ✔ Spec ve grill (K39–K59), kartlar (`bbe62db`, main'de)
- ✔ T004 native host + install.sh: [#43](https://github.com/tahircengiz/youtubeQS/pull/43) (`5c9a8c0`)
- ✔ T005 SW + popup "Sürüm" satırı, `nativeMessaging` izni: [#44](https://github.com/tahircengiz/youtubeQS/pull/44) (`dbcb1c8`)
- ✔ T006 tam yedek v2 (dışa/içe aktarma): [#45](https://github.com/tahircengiz/youtubeQS/pull/45) (`93f2d05`)
- ✔ Geçici Chrome profilinde E2E: 0.7.99 → v0.8.1 tek tıkla kuruldu; göç provası (export → import) birebir
- ✔ Review: T005/T006 round 1 kabul; T004 round 1 Medium (K55 eksik alanlar) varsayılan retle düzeltildi, round 2 kabul
- ✔ K60/K61 spec'te, README "Tek tıkla güncelleme" bölümü (`90f0f0b`, `4dd8c4c`)
- ✔ Gate 2: #43 `8da1bb3`, #44 `1adf2fb`, #45 `6b8ad29` merge edildi; birleşik main node 357/0, smoke 393/0, Python OK
- ✔ Güvenlik onay kapısı tablosuna geçici test profili satırı: prj_HomeLab [#507](https://github.com/tahircengiz/prj_HomeLab/pull/507) (`374d1d7`)
- ✔ Kapanış (`/delixcrew:close`): metrikler [metrics.md](docs/delix/metrics.md), drift kontrolü (aşağıda), README ilk kurulum notu
- ✔ v0.9.0: [#46](https://github.com/tahircengiz/youtubeQS/pull/46) (`392f7bf`), etiket `v0.9.0`, release Latest (zip sha256 `da206a50…`). Gerçek kanalda doğrulandı: geçici profilde sahte 0.8.99 kuruldu, popup "0.8.99 · v0.9.0 hazır", Güncelle'den ~2 sn sonra diskte 0.9.0, Chrome'da 0.9.0 ve On, popup "0.9.0 · Güncel"
- ✔ v0.9.1: [#49](https://github.com/tahircengiz/youtubeQS/pull/49) (`c1fd227`), etiket `v0.9.1`, release Latest (zip sha256 `0b5ec2d0…`). Release'ten release'e ilk tek tıkla güncelleme: test profilinde 0.9.0 → v0.9.1, popup "0.9.0 · v0.9.1 hazır", ~1,5 sn sonra diskte 0.9.1, Chrome'da 0.9.1 ve On, popup "0.9.1 · Güncel" (denetim önbelleği elle silindi; kullanıcı yeni sürümü en geç 6 saatte görür)
- ✔ Günlük Chrome'a gerçek kurulum (2026-12-19, aşağıdaki "Günlük Chrome geçişi"): kurulu kopya v0.9.0, popup'tan tek tıkla 0.9.1'e güncellendi, popup "0.9.1 · Güncel"

### Günlük Chrome geçişi (2026-12-19, kapandı)

Günlük Mac Chrome artık eklentiyi `~/Library/Application Support/youtubeQS/extension/current`'tan yüklüyor (ID
`lcnegakannadpcnfnifjcedflmbeikoe`); checkout eklentisi (`odhgnbkg…`) kapalı, verisi duruyor.

- ✔ Güvenlik onay kapısı: günlük profile native host kaydı için sohbette ayrı "evet" (K58'in kapsamı yalnız test profiliydi).
  Kayıt prj_HomeLab [#508](https://github.com/tahircengiz/prj_HomeLab/pull/508) (`d89feb1`, güvenlik tablosu + mac-change ledger).
- ✔ `/mac-change` R1, kayıt `~/Backups/mac-changes/20261219-190332-youtubeqs-daily-chrome`: `install.sh` v0.9.0'ı kurdu;
  gerçek rollback denendi (kök ve host manifest silindi, `NativeMessagingHosts` önceki 4 dosya), yeniden kuruldu, aynı ID.
- ✔ Host manifest `~/Library/Application Support/Google/Chrome/NativeMessagingHosts/com.youtubeqs.updater.json`, 0644,
  `allowed_origins` yalnız `chrome-extension://lcnegakannadpcnfnifjcedflmbeikoe/`.
- ✔ Veri: eski eklentiden v2 yedek (58 ayar, kanal listeleri 0+0, 1 itiraz, istatistik), yeni eklentiye içe aktarıldı;
  yeni eklentiden yeniden dışa aktarma ilkine birebir eşit (ayar, liste, itiraz, istatistik).
- ✔ Oturum sürerken v0.9.1 yayınlandı; kullanıcı popup'tan Güncelle'ye bastı: `updater.log` `update from=0.9.0 to=0.9.1`,
  `extension/current` 0.9.1, `previous` 0.9.0, popup "0.9.1 · Güncel" (kullanıcı ekran görüntüsü). Günlük Chrome'da ilk
  gerçek tek tıkla güncelleme.
- 〰️ Checkout eklentisinin kapalı olduğu kullanıcı bildirimine dayanıyor (Chrome profil dizini Bash'e kapalı, macOS izni).
- **Geri alma:** `tools/updater/install.sh --uninstall` (host + manifest) ya da kayıttaki `ROLLBACK.sh` (kökü de siler);
  Chrome'da kurulu eklentiyi kaldır, checkout eklentisini aç. Sürüm geri dönüşü: `extension/previous` → `current`, eklentiyi yenile.
- **Tuzaklar (sürüyor):** Developer mode kapalıysa güncelleme sonrası eklenti devre dışı kalır (K61); checkout eklentisi
  açılırsa badge'ler ikilenir, geliştirme testi geçici profilde yapılır.
- ◻ prj_HomeLab kaydı (güvenlik tablosu + mac-change ledger) [#508](https://github.com/tahircengiz/prj_HomeLab/pull/508)'de açık; merge kullanıcıda.

### Kalan P2'ler ve v0.9.2 (2026-12-20)

- ✔ P2'ler: [#50](https://github.com/tahircengiz/youtubeQS/pull/50) (`cb26a5f`). Host beklenmeyen istisnada `internal` döndürüyor ve log satırına `cmd=` yazıyor; string olmayan izin öğeleri artış sayılıyor (etiketli). SW `native_error`, `bad_response` ve `internal` döndürüyor; `Object.hasOwn(PRESETS)` eklendi; sözleşme ve spec §6/§13 güncellendi. Önce test yazıldı (kırmızı). Birim 366/0, smoke 393/0; qa kabul etti (2 Low aynı PR'da düzeltildi); security CLEAN, gitleaks temiz.
- ✔ v0.9.2: [#51](https://github.com/tahircengiz/youtubeQS/pull/51) (`a370c54`), anotasyonlu etiket, release Latest (zip sha256 `9747407d…`, GitHub `digest` aynı). Zip host'un `check_zip`/`extract_zip`/`permission_diff` denetimlerinden geçti; v0.9.1'e göre izin farkı `[]`.
- ✔ Geçici profilde gerçek kanaldan doğrulandı: 0.9.1 → v0.9.2. Popup "0.9.1 · v0.9.2 hazır", Güncelle'den 1,26 sn sonra diskte 0.9.2, popup "0.9.2 · Güncel" (ekran görüntüsü). Yeni log biçimi görüldü: ilk denemede betik denetim sürerken tıkladı ve `error busy cmd=update` satırı düştü.
- ✔ Günlük Chrome'da popup'tan 0.9.1 → 0.9.2 (2026-12-20, kullanıcı): popup "0.9.2 · Güncel"; kurulu `updater.log` `update from=0.9.1 to=0.9.2` (08:33:29Z), diskte `current` 0.9.2, `previous` 0.9.1.
- ◻ Günlük Mac'teki kurulu host (`~/Library/Application Support/youtubeQS/updater/host.py`) hâlâ v0.9.1 kodunda; popup Güncelle yalnız eklentiyi günceller. Yenilemek için checkout'ta `git pull` ve `tools/updater/install.sh` gerekir (kalıcı Mac değişikliği, `/mac-change`). Eski host 0.9.2 ile uyumlu.

### v0.9.3 (2026-12-20)

- ✔ [#56](https://github.com/tahircengiz/youtubeQS/pull/56) (`5bda351`), anotasyonlu etiket, release Latest (zip sha256 `6301a662…`, GitHub `digest` aynı); zip host denetimlerinden geçti, v0.9.2'ye göre izin farkı `[]`.
- ✔ Geçici profilde gerçek kanaldan doğrulandı: 0.9.2 → v0.9.3. Popup "0.9.2 · v0.9.3 hazır", Güncelle'den 1,5 sn sonra diskte 0.9.3, popup "0.9.3 · Güncel".
- ◻ Günlük Chrome'da popup'tan 0.9.2 → 0.9.3: kullanıcıda.
- ◻ Kurulu host ve install.sh değişiklikleri (#53, `O_NOFOLLOW`) günlük Mac'e ancak checkout'ta `git pull` + `install.sh` ile gelir (`/mac-change`); eski host uyumlu.

Önceki devir planı (tamamlandı):

Hedef: aşağıdaki "Açık iş" listesinden güncelleyiciye dokunan P2'leri kapatmak, v0.9.2'yi yayınlamak ve günlük Chrome'da
ilk release'ten release'e güncellemeyi kullanıcının popup'ından görmek.

1. Kapsam (önerilen sıra; her biri küçük, kartsız tek oturum + qa/security review, K67 gibi):
   - Host: `main` beklenmeyen istisnada cevapsız çıkmasın (`internal` cevabı + log satırına komut adı); `_string_set`
     string olmayan izin öğesini `permission_change` saysın. Test: `tools/unit/updater/`.
   - SW: eşlenmeyen native hata `io` yerine genel hata metni; `bad_response`'u spec §6'ya ekle ya da kodu spec'e uydur.
   - Sözleşme metni: `native-host.md` indirme sertleştirmesi ve SIGTERM/SIGHUP.
   - İsteğe bağlı: `sanitize-settings.js` `Object.hasOwn(PRESETS, …)` (ön-mevcut, tek satır + test).
2. v0.9.2 sürümü: manifest bump PR → squash merge → anotasyonlu etiket → `git archive … :extension` zip →
   `gh release create --draft --verify-tag` → `--latest`. İzin farkı v0.9.1'e göre boş olmalı (yoksa güncelleyici reddeder).
3. Doğrulama: önce geçici profilde 0.9.1 → 0.9.2 (`yqs_update_check` silinerek); sonra kullanıcı günlük Chrome'da
   popup'tan Güncelle'ye basar (Claude günlük profile dokunmaz), `updater.log` satırı ve popup "0.9.2 · Güncel".
- Sınırlar: günlük Chrome ve kalıcı Mac ayarına dokunma (gerekirse `/mac-change`); push/merge/release için seçmeli soru.
- Başlık önerisi: `youtubeqs | v0.9.2 kalan P2'ler`.

Açık iş (kapanış drift kontrolü ve review notları; intake kaydı yok, burada tutuluyor):
- [P1, yapıldı] İlk kurulum: son release (v0.8.1) güncelleyiciyi içermiyor; README'ye v0.9.0'a kadar `install.sh --from extension` notu eklendi. v0.9.0 release'i bunu kapatır.
- [Kapandı] `install.sh` P2'leri: kilit, etiket ↔ sürüm, `--from` paketleme (symlink reddi, 0644/0755), boş argüman reddi, kaldırmada parmak izi, `updater/` 0700, `config.json` denetimi: [#47](https://github.com/tahircengiz/youtubeQS/pull/47) (`7c30b3b`).
- [Kapandı] `install.sh` kalanlar: [#53](https://github.com/tahircengiz/youtubeQS/pull/53) (`4c1b2a1`). `--uninstall` kilit altında, yalnız `.lock` kalmış dizini siliyor, `updater` symlink ise reddediyor; `--from ""` reddediliyor; yazılabilirlik denetimi macOS `allow` ACL'lerini ve sahibi başkası olan yolları görüyor; `NativeMessagingHosts` dizini denetleniyor ve symlink host manifest reddediliyor; host `Lock` `O_NOFOLLOW` kullanıyor. qa kabul etti; security 2. turda kabul etti. Host'taki `O_NOFOLLOW` değişikliği bir sonraki release'e kadar yalnız checkout'ta; kurulu host `install.sh` yeniden çalıştırılınca alır.
- [Kapandı] Host ve SW P2'leri (istisna, log komutu, `_string_set`, `native_error`/`bad_response`): [#50](https://github.com/tahircengiz/youtubeQS/pull/50) (`cb26a5f`).
- [Kapandı] Yedek P2'leri: v1 onay metni, düşen itiraz sayısı, yarıda kalan yazımın bildirimi (`applyBackup`), `extVersion` ≤ 32, sözleşme metni: [#48](https://github.com/tahircengiz/youtubeQS/pull/48) (`ae0fe0a`).
- [Kapandı] Yedek tarih denetimi: [#54](https://github.com/tahircengiz/youtubeQS/pull/54) (`6c4af1d`). `updatedAt < createdAt` olan ya da içe aktarmadan 1 günden ileri tarihli öğe düşürülüp sayılıyor; tarihler zaman olarak karşılaştırılıyor (+YYYYYY açığı qa'da bulundu); sıralama da sayısal. v0.9.3'te.
- [Kapandı] Sözleşme metni (indirme sertleştirmesi, SIGTERM/SIGHUP) ve `sanitize-settings.js` `Object.hasOwn`: [#50](https://github.com/tahircengiz/youtubeQS/pull/50).
- [Kapandı] `options.js` `in PRESETS` → `Object.hasOwn`: [#52](https://github.com/tahircengiz/youtubeQS/pull/52) (`49ec1e8`); headless geçici profilde kayıtlı `toString`/`constructor` artık `system`e dönüyor. v0.9.3'te.
- [Kapandı] `storage.local` content script'lere kapalı (`TRUSTED_CONTEXTS`, SW her başlangıçta ve `onStartup`'ta): [#55](https://github.com/tahircengiz/youtubeQS/pull/55) (`9d4f668`). Watch paneli itirazı `SCORE_REPORT_GET` ile SW'den okuyor. Headless Chrome 159'da ölçüldü: content script local get/set hata veriyor, SW durunca kısıt sürüyor; tarayıcı yeniden başlarkenki kısa pencere doğrulanmadı. v0.9.3'te.
- [Low, security notu #55] Content script `storage.sync`'teki `yqs_settings`'i (API key dahil) okuyup yazabiliyor; kapatmak ayar okuma/yazma/değişiklik bildirimini SW'ye taşımayı ister (büyük iş).
- [Low, ön-mevcut, security notu #55] `HEATMAP_REPORT` `videoId`'yi doğrulamıyor; ele geçirilmiş renderer heatmap önbelleğini kirletebilir.

Açık riskler: [Orta] release/hesap ele geçirilirse mevcut izinler içinde kötü kod kurulabilir (K55 izin artışını
reddeder) · [Orta] Developer mode kapalıysa reload edilen unpacked eklenti devre dışı kalır (K61) · [Düşük] geliştirme
ve kurulu eklenti birlikte açıkken badge'ler ikilenir · [Düşük] ilk kurulum install.sh ile, updater ancak sonraki
sürümden itibaren çalışır.

Kayıt: [STATE.json](docs/delix/STATE.json); worktree'ler `.claude/worktrees/delix-T004|T005|T006|e2e`; E2E ekran
görüntüleri oturum scratchpad'inde (`e2e/shots`).

## Hedef

v0.4.0 sonrasında öncelikli üç iş (sayfa bazlı gösterim toggle'ları, kanal listelerinin depolaması, CI ve unit testler),
ardından v0.5.0 sürümü ve options sayfasının cilası. v0.5.0 sonrası: gerçek YouTube'da bulunan hataları düzeltmek ve
bunları v0.5.1 olarak yayınlamak. v0.5.1 sonrası: options cilası (otomatik kayıt, canlı form), altyazı ve izlenen-video
düzeltmeleri; v0.5.2 olarak yayınlandı. v0.5.2 sonrası: master switch'in content script'te uygulanması ve DeArrow
küçük resimlerinin geri yüklenmesi; v0.5.3. v0.7.1 sonrası: "Skor yanlış" işaretleme (skor itirazları), delix akışıyla
([SPEC](docs/delix/SPEC.md)); v0.8.0 olarak yayınlandı.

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
- ✔ #3 davranışları gerçek YouTube'da sayfa türü bazında denendi (2026-11-29, Mac Chrome); sonuç aşağıdaki
  "Gerçek YouTube denemesi" bölümünde. İki hata bulundu ve [#8](https://github.com/tahircengiz/youtubeQS/pull/8) (`b91a85d`) ile düzeltildi:
  izlenen-video filtresi YouTube'un yeni ilerleme çubuğunu okumuyordu; SPA geçişinde kapalı sayfanın kartlarına badge ve skor isteği gidiyordu
- ✔ Bölümlü video kontrolü (#8 merge'ünden sonra): geçmiş sayfasındaki 249 çubuğun hepsi tek `…WatchedProgressBarSegment`;
  3 bölümlü videoda çubuk ve kaldığı yer uyumlu (28/60/56 % ile 28,6/61/55,6 %). Aramadaki üç parçalı çubuk "önemli an"
  işareti, izleme ilerlemesi değil; seçiciler onu yok sayıyor. Kod değişikliği gerekmedi
- ✔ v0.5.1: manifest [#9](https://github.com/tahircengiz/youtubeQS/pull/9) (`95fa345`), etiket `v0.5.1`, GitHub release yayında (2026-11-29, Latest)
- ✔ Options altyazı önizlemesi tek çerçeveli yüzey oldu; tasarım denetimindeki iç içe kart ve sıkışık padding
  bulguları kapandı: [#15](https://github.com/tahircengiz/youtubeQS/pull/15) (`76d94d1`)
- ✔ Otomatik (ASR) altyazı overlay'de en fazla 2 satırlık sayfa olarak gösteriliyor, satırlar birikmiyor:
  [#17](https://github.com/tahircengiz/youtubeQS/pull/17) (`8f0679c`). Canlı YouTube DOM'unda 0–90 sn: overlay en çok
  356 px'ten 65 px'e indi. Yüklü eklentide (yeniden yüklemeden sonra) ASR videoda DOM 13 satıra çıkarken overlay 35–70 px
  (1–2 satır) kaldı; elle yazılmış altyazıda 16 cue'nun 16'sı eski okuma yoluyla aynı
- ✔ Options otomatik kayıt, Kaydet düğmesi kalktı (K11): [#16](https://github.com/tahircengiz/youtubeQS/pull/16) (`ac4a657`);
  yüklü eklentide kullanıcı denedi
- ✔ Options açıkken başka yüzeyden değişen ayar formda görünüyor (K12): [#18](https://github.com/tahircengiz/youtubeQS/pull/18)
  (`99bf104`); yüklü eklentide kullanıcı denedi (v0.5.2 öncesi Chrome turu)
- ✔ Options Tema sekmesi içe aktarma, "Varsayılana dön" ve dışarıdan değişiklikte yenileniyor (K13):
  [#19](https://github.com/tahircengiz/youtubeQS/pull/19) (`12c415b`); iki options sekmesiyle yüklü eklentide kullanıcı denedi
- ✔ İzleme geçmişi sayfası (`/feed/history`) izlenen-video filtresinden muaf (K14):
  [#20](https://github.com/tahircengiz/youtubeQS/pull/20) (`c97602e`); gerçek YouTube'da ölçüldü (aşağıda)
- ✔ "%90+ izlenmişleri gizle" kapatılınca ya da soluk göstermeye geçilince gizlenen kartlar yenilemesiz geri geliyor
  (K15): [#21](https://github.com/tahircengiz/youtubeQS/pull/21) (`042fe65`); gerçek YouTube'da ölçüldü (aşağıda)
- ✔ v0.5.2: manifest [#22](https://github.com/tahircengiz/youtubeQS/pull/22) (`788cd6d`), etiket `v0.5.2`, GitHub release yayında
  (2026-11-29, Latest)
- ✔ Master switch (`enabled`; popup "Eklenti etkin", options "Eklenti açık") content script'te de uygulanıyor (K16):
  [#23](https://github.com/tahircengiz/youtubeQS/pull/23) (`1070983`). Önce yazılan harness kontrollerinden 6'sı düzeltmeden
  önce başarısızdı. Yüklü eklentide gerçek YouTube'da ölçüldü (2026-11-29, Mac Chrome, eklenti yenilendikten sonra açılan
  izleme sayfası; anahtarı kullanıcı popup'tan çevirdi, sayfaya kurulan 250 ms'lik sayaç kaydetti): kapatınca 6 badge,
  panel, 5 player düğmesi, altyazı overlay'i ve 2 kart sınıfı aynı anda 0'a indi; 8 sn sonra açınca sınıflar, overlay ve
  ileri/geri sar düğmeleri hemen, badge'ler (7), panel ve 5 düğme 250 ms içinde geri geldi, panel 500 ms içinde skorla
  doldu; sayfa yenilenmedi. Kapalıyken konsolda skor isteği yok. Palet bu profilde kapalı olduğu için canlıda denenmedi
  (harness'ta var)
- ✔ DeArrow küçük resimleri (`useDeArrowThumbnails`) kapatılınca YouTube'un resmi yenilemesiz geri geliyor, açılınca
  DeArrow'unki geri geliyor (K17): [#24](https://github.com/tahircengiz/youtubeQS/pull/24) (`1d8243c`). Önce yazılan 8
  harness kontrolünden 3'ü düzeltmeden önce başarısızdı; geri yüklemedeki video kontrolünü kaldıran mutantta 3 kontrol
  düştü ve yeniden kullanılan karta eski videonun resmi kondu. Yüklü eklentide gerçek YouTube'da ölçüldü (2026-11-29,
  Mac Chrome, eklenti yenilendikten sonra açılan `/results` sayfası; anahtarı kullanıcı çevirdi, sayfaya kurulan
  250 ms'lik sayaç kaydetti): popup'tan kapatınca 10 ve 12 DeArrow resminin hepsi aynı örnekte YouTube'un kendi resmine
  döndü, rozetler 0'a indi; açınca görünür 4 kart kapanıştan 2,5 sn sonraki örnekte, kalanlar kaydırınca DeArrow
  oldu (12/12). Hiçbir
  turda resmi başka videoya ait kart yok (DeArrow 0, YouTube 0); `timeOrigin` değişmedi. Options'taki ayar kapatılıp
  açıldı ama sekme o sırada arka planda dondurulmuştu: iki değişiklik dönüşte art arda uygulandı, ara durum kayda
  girmedi, sonunda 12/12 DeArrow doğruydu (ara durum harness'ta ölçülü). Ana sayfadaki 36 videonun hiçbirinde DeArrow
  resmi yoktu
- ✔ v0.5.3: manifest [#25](https://github.com/tahircengiz/youtubeQS/pull/25) (`81782c4`), etiket `v0.5.3`, GitHub release yayında
  (2026-11-29, Latest)
- ✔ Faz 1 + Faz 2 sağlamlaştırma, mimari ve gizlilik paketi: [#26](https://github.com/tahircengiz/youtubeQS/pull/26) (`80fe0d1`).
  Kapalı yorum/gizli beğeni `null` düzeltmesi, API timeout + `403 quotaExceeded` cache-only modu, SponsorBlock aralık
  birleştirme, JSON import doğrulaması, tür bazlı LRU cache (`yqs_cache_<kind>` + `unlimitedStorage`), SponsorBlock &
  DeArrow 4-hex SHA-256 hash-prefix sorguları, content script modülerleştirmesi (`content-utils.js`, `palette.js`,
  `subtitle-style.js`), `IntersectionObserver` ile Top-3, Popup/Stats koyu teması, cross-platform Node smoke çalıştırıcısı
  (`tools/smoke/run-smoke.mjs`) ve CI entegrasyonu. Canlı Chrome doğrulamasında (Chrome DevTools MCP) 2 gerçek hata
  yakalanıp düzeltildi: hata rozetlerinde sonsuz `SCORE_REQUEST` döngüsü (üstel bekleme + `apiKey` değişiminde sıfırlama)
  ve `Unsafe attempt to load URL` kayıtları (`heatmap-extractor.js` ve `player-bridge.js` MV3 `world: "MAIN"` content
  script'e taşındı, K10 kapandı).
- ✔ Faz 3A izleme ve kişiselleştirme paketi: [#27](https://github.com/tahircengiz/youtubeQS/pull/27) (`ca502b9`).
  SponsorBlock 8 kategori seçimi + 4,5 sn "Geri Al" toast + yerel zaman tasarrufu sayacı (`yqs_time_saved`, Popup &
  Stats), 4 tek tık skorlama profili, Türkçe duyarlı başlık & konu kara listesi, klavye kısayolları (`Alt+S/V/K/Q`) ve
  Popup hızlı kontrolleri. Canlı Chrome doğrulaması (Options, `/watch`, Popup, Stats) 0 konsol hatasıyla geçti.
- ✔ Faz 3B keşif ve akış paketi: [#28](https://github.com/tahircengiz/youtubeQS/pull/28) (`b3c7906`).
  DeArrow opsiyonel başlık değiştirme (`useDeArrowTitles`, feed + watch `<h1>`, hover'da orijinal başlık), Arama/Kanal
  hızlı sıralama & filtre çubuğu (`.yqs-feed-bar`), `/playlist` kalite özeti (`.yqs-playlist-summary`) ve `/watch` +
  kanal başlığı (`.ytPageHeaderViewModelHeadlineInfo`) kanal kalite kartı. Canlı Chrome doğrulaması (`/watch`,
  `/results`, `/@veritasium/videos`) 0 eklenti hatasıyla geçti.
- ✔ v0.7.0: manifest + README [#29](https://github.com/tahircengiz/youtubeQS/pull/29) (`359b2da`), etiket `v0.7.0`,
  GitHub release yayında (`youtubeQS-v0.7.0.zip` ekiyle birlikte, 2026-11-29).
- ✔ Puanlama kalibrasyonu ve `clickbait.tier` düzeltmesi: [#30](https://github.com/tahircengiz/youtubeQS/pull/30)
  (`6aff8f3`). `content-utils.js` içinde `clickbait.tier` okuma hatası giderildi; yeni videolarda (`<14g`, `ratio < 1`)
  `channelPerf` ağırlık azaltımı, 1M+ izlenmede hacim ayarlı `engagement`, başlık cezası üst sınırı (`-16`),
  dengelenmiş `DEFAULT_WEIGHTS`, düz heatmap tabanı (`45`), clickbait Türkçe yanlış pozitif temizliği (`asla`/`olay`,
  `>=8` tag) ve chapter'lı açıklamalarda 4 URL toleransı eklendi.
- ✔ v0.7.1: manifest [#31](https://github.com/tahircengiz/youtubeQS/pull/31) (`0bff702`), etiket `v0.7.1`, GitHub
  release yayında (`youtubeQS-v0.7.1.zip` ekiyle birlikte, 2026-11-29, Latest).

**Testler:** `node --test 'tools/unit/*.test.mjs'` 305/305 · `node tools/smoke/run-smoke.mjs` 393/393 (headless Chrome + CI) · CI yeşil.

- ✔ Skor itirazları çekirdeği: saf mantık (`shared/score-reports.js`), tek yazıcı store (`background/score-reports-store.js`),
  SW `SCORE_REPORT_SAVE`/`REMOVE`: [#32](https://github.com/tahircengiz/youtubeQS/pull/32) (`82f47f2`)
- ✔ İzleme panelinde "Skor yüksek / Skor düşük", not, "Geri al": [#33](https://github.com/tahircengiz/youtubeQS/pull/33) (`ed4a151`)
- ✔ Options > Skor "Skor itirazları" kartı (liste, kaldır, JSON indir, canlı güncelleme):
  [#34](https://github.com/tahircengiz/youtubeQS/pull/34) (`85e4963`)
- ✔ Gerçek YouTube denemesi (2026-12-19, Mac Chrome, eklenti yeniden yüklendikten sonra): skor 82'lik videoda işaretleme ve
  not; nota `kfm` yazınca video duraklatılmış, sesli ve tam ekransız kaldı; yenileme sonrası durum ve not korundu; SPA ile
  B videosu işaretsiz açıldı, "skor düşük" kaydedildi, A'ya dönüşte A işaretli; options kartında 2 satır ve silme
  (kullanıcı); indirilen JSON'da 4 anahtar, `count: 2`, `apiKey`/`sponsorSummary` yok; silinen B videosu yeniden açılınca
  işaretsiz. Metrikler: [docs/delix/metrics.md](docs/delix/metrics.md)

- ✔ v0.8.0: manifest ve README [#35](https://github.com/tahircengiz/youtubeQS/pull/35) (`e07ae1e`), etiket `v0.8.0`, GitHub
  release yayında (`youtubeQS-v0.8.0.zip` ekiyle birlikte, 2026-12-19, Latest).

## v0.5.2 öncesi Chrome turu (2026-11-29)

Yüklü eklenti (ana checkout `2db802a`), Mac Chrome. YouTube adımları Claude in Chrome ile ölçüldü, options ve popup
adımlarını kullanıcı yaptı. Kanıt: kart sınıfları (`yqs-card-watched-hidden`, `yqs-card-partial-watched`), sayfaya kurulan
`MutationObserver` kaydı ve `performance.timeOrigin`.

- #18: options açıkken popup'tan "Eklenti etkin" kapatılıp açıldı; Genel sekmesindeki anahtar yenilemesiz uydu (kullanıcı).
- #19: ikinci options sekmesinde palet seçildi; ilk sekmenin Tema kartı değişti (kullanıcı).
- #20: `/feed/history`'de 130 çubuk (86'sı ≥%90, 44'ü %5–90), 32 badge; tam yüklemede ve abonelikler ⇄ geçmiş SPA
  geçişinde geçmiş sayfasında 0 kart işaretli. İşaretli 2 kart gizli `ytd-browse[page-subtype=subscriptions]` içinde.
- #21: abonelikler sayfasında %100 izlenmiş kart viewport'un yanında, 7 soluk kart 4.000–15.000 px uzakta. Gizle aç →
  gizli; gizle kapat → soluk ve `display: block`; soluk kapat → 0 soluk (uzaktakiler dahil); soluk aç → yalnız yakındaki
  kart soluk (uzaktakiler kaydırınca taranır); gizle aç → gizli. `timeOrigin` hiç değişmedi.
- Turda iki yanıltıcı durum çıktı, ikisi de kod hatası değil: (1) eklenti tur ortasında yeniden yüklenince açık sekmedeki
  content script yetim kaldı, ayar değişikliklerine tepki vermedi; sayfada `yqs-stale-reload` ("Sayfayı yenile") vardı,
  86 badge "loading"de kaldı. Release notuna "yeniden yüklemeden sonra YouTube sekmelerini yenile" yazıldı. (2) Chrome
  arka plandaki sekmeyi dondurunca options'tan gelen değişiklikler sekmeye dönüldüğünde toplu ve doğru sırayla uygulanıyor.

## Gerçek YouTube denemesi (2026-11-29)

Kanıt: sayfada `document.querySelectorAll('.yqs-badge')` sayımı, panel sınıfları ve konsoldaki
`[yqs] requesting scores` satırları. "Yenilemesiz" = sayfanın `performance.timeOrigin` değeri değişmeden.

| Sayfa türü | Toggle | Açık | Kapalı |
|---|---|---|---|
| `/` | `showOnHome` | 36 badge, 20+16 video istendi | 0 badge, istek yok; 2 kart soluk |
| `/feed/subscriptions`, `/feed/history` | `showOnHome` | 36 / 6–14 badge | Geçmişte yenilemesiz 0; kaydırmada istek yok, soluk 6→16, gizli 8→21; abonelikler 0, istek yok |
| `/results` | `showOnSearch` | 7–8 badge | Yenilemesiz 8→0; 310 kartta kaydırmada istek yok |
| `/@…/videos` | `showOnChannel` | 30 badge | Yenilemesiz 0, kaydırmada istek yok; `/channel/UC…`, `/c/…`, `/user/…` (yönlendirmesiz) 0 |
| `/watch` sidebar | `showOnSidebar` | 4–5 badge | Yenilemesiz 5→0; 40 kartta istek yok; panel ve player araçları yerinde |
| `/watch` paneli | `showOnWatch` | `display: block`, skor dolu | `yqs-watch-panel yqs-wp-off`, `display: none`, skor dolu; SponsorBlock şeridi, ⏩ +5 sn, hız 1.2× çalışıyor |
| `/playlist` | yok | 4 badge | Dört toggle kapalıyken de 4 badge, 4 istek |

- Yenilemesiz geri açma: sidebar 0→4, panel `none`→`block`, arama 0→8. Kanal ve ana sayfanın geri açılışı canlı
  ölçülmedi (kayıt ölçümden sonra düştü); tam yenilemede kanal 30, ana sayfa 36 badge.
- SPA, düzeltmeden önce: ana sayfa (kapalı) → arama (açık) ve abonelikler (kapalı) → arama geçişinde eski sayfanın
  42 kartına badge kondu ve 42 video istendi. YouTube URL'yi `yt-navigate-start`'tan ~14 ms sonra, sayfayı
  `yt-navigate-finish`'ten sonra (~700 ms) değiştiriyor; 350 ms'lik tarama arada kalıyordu.
- SPA, düzeltmeden sonra: ana sayfa (kapalı) → arama 8 (yalnız arama); kanal (kapalı) → ana sayfa 43 (yalnız ana
  sayfa); ana sayfa → kanal (kapalı) 0; kanal (kapalı) → izleme 4 sidebar; arama (kapalı) → ana sayfa 36; ana sayfa →
  arama (kapalı) 0; arama (kapalı) → izleme 5; izleme → izleme (sidebar kapalı) 0 ve yeni videoda panel dolu; kanal
  (kapalı) → playlist 4; geri tuşu (popstate) → izleme 4.
- İzlenen-video filtresi: YouTube kartlarında artık `.ytThumbnailOverlayProgressBarHostWatchedProgressBarSegment`
  (genişliği izlenen yüzde) var; eski seçicilerle 121 çubuğun hiçbiri eşleşmiyordu, yani "gizle / soluk göster" v0.5.0'da
  hiç çalışmıyordu. Düzeltmeden sonra toggle kapalı sayfada da çalışıyor.
- "Unsafe attempt to load URL" iki eklenti yenilemesi ve ~30 sayfa yüklemesinde test tab'ının konsolunda görülmedi;
  Errors sayfası tekrar okunmadı.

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
- K7: Kart taraması `yt-navigate-start` ile `yt-navigate-finish` arasında bekler; bitişte yeniden tarama planlanır.
  `finish` gelmezse kapı 5 sn sonra kendiliğinden açılır. Sayfa elemanından (`page-subtype`) toggle çıkarmak yerine
  bu seçildi: yol eşlemesi (K1) aynı kalıyor.
- K8: İzlenen yüzde YouTube'un yeni `…WatchedProgressBarSegment` öğesinin inline genişliğinden okunur; eski seçiciler
  başka düzenler için duruyor.
- K9: STATUS.md güncellemeleri doğrudan main'e commit edilir; kod değişiklikleri PR ve squash merge ile girer (K6).
- K10: Errors'taki "Unsafe attempt to load URL" kayıtları için kod değişmedi; Errors temizlenip izleniyor. Eklenti
  yeniden yüklenmeden tekrar ederse `content-script.js` içindeki iki sayfa betiği enjeksiyonuna `onerror` ile gecikmeli
  tek yeniden deneme eklenir (eklenti bağlamının canlı olduğu kontrol edilerek).
- K11: Options sayfasında her ayar kendi `change` olayında otomatik kaydedilir; Kaydet düğmesi yok
  ([#16](https://github.com/tahircengiz/youtubeQS/pull/16)). Yalnız değişen anahtarlar, storage'dan yeni okunan kaydın
  üstüne yazılır; popup ya da player araç çubuğundan yapılan değişiklik ezilmez. 400 ms içindeki değişiklikler tek yazma,
  yazmalar arası en az 600 ms (en fazla 100/dk; sync sınırı 120/dk, 1.800/saat). Sekme gizlenince bekleyen yazma hemen
  gider; kaydedilmemiş ya da başarısız yazma varken sayfa kapatılırsa tarayıcı sorar. Tema düğmesi `themeMode`'u kendisi
  yazar. Seçenekler (kaydedilmemiş göstergesi, yalnız toggle'larda otomatik kayıt) yerine bu seçildi: denemedeki hata
  toggle'ı değiştirip YouTube sekmesine geçmekti ve popup zaten otomatik kaydediyordu. Yüklü eklentide merge'den sonra
  denendi (2026-11-29, kullanıcı bildirdi): toggle, select ve sayı alanı kaydoldu, açık YouTube sekmeleri yenilemeden
  uydu ([sonuç](https://github.com/tahircengiz/youtubeQS/pull/16#issuecomment-7253226714)).
- K12: Options sayfası açıkken başka yüzeyden (popup, player araç çubuğu, başka options sekmesi) değişen ayar formda
  gösterilir ([#18](https://github.com/tahircengiz/youtubeQS/pull/18)). `autosave.staleKeys` yalnız dışarıdan gelen ve
  formun göstermediği değerleri bulur; sayfanın kendi yazması, formda olmayan ayarlar (`subtitlePosition`,
  `watchPanelCollapsed`) ve item'a eklenen varsayılan anahtarlar sayılmaz. Form alan alan değil bütün olarak yeniden
  yüklenir; önce burada bekleyen değişiklik yazılır, yazma başarısızsa kullanıcının değerleri korunur ve form bir sonraki
  kayıttan sonra yenilenir. İçe aktarma ve "Varsayılana dön" aynı yenilemeyi kullanır. Tema sekmesi de yenilenir (K13).
- K13: Tema sekmesi formun geri kalanıyla birlikte yenilenir ([#19](https://github.com/tahircengiz/youtubeQS/pull/19)).
  Kartlar, accent listesi ve dinleyiciler `initThemeTab` ile bir kez kurulur; `loadThemeTab` yalnız değerleri
  (palet, accent, "Seçili paleti YouTube'a uygula", custom renkler) doldurur ve `reloadForm` onu da çağırır. Dinleyiciyi
  kaldırıp yeniden eklemek yerine bu seçildi: diff daha küçük, yenilemeler dinleyici çoğaltmıyor.
- K14: İzlenen-video filtresi ("%90+ izlenmişleri gizle" ve "Kısmen izlenmişleri soluk göster") izleme geçmişi
  sayfasında (`/feed/history`) uygulanmaz ([#20](https://github.com/tahircengiz/youtubeQS/pull/20)).
  `applyWatchedClass` sınıfları temizledikten sonra bu yolda döner; diğer sayfalarda davranış aynı, options ipucu bunu
  söylüyor. Ayrı toggle ya da değişiklik yapmamak yerine kullanıcı bunu seçti: geçmişteki her video izlenmiş, filtre
  orada yalnız sayfayı boşaltıyordu.
- K15: Ayar değişince (`reapplyAllFiltersOnAll`) izlenen-video sınıfını (gizli ya da soluk) taşıyan her kart, görünür
  küçük resim linklerinden önce yeniden değerlendirilir; yüzde kartın kendi ilerleme çubuğundan okunur
  ([#21](https://github.com/tahircengiz/youtubeQS/pull/21)). Gizli kart `display: none` olduğu için linki 0×0 ve
  `isThumbnailLink` onu hep atlıyordu; viewport'tan uzak soluk kartlar da aynı yoldan güncellenir. `scanCards`,
  `isThumbnailLink` ve top-3 değişmedi; skor filtresindeki gibi ayrı bir küme tutmak yerine sınıf seçicisi seçildi:
  sınıf zaten durumu taşıyor, küme ile DOM'un ayrışma riski yok.

- K16: Master switch kapalıyken eklenti YouTube'a dokunmaz ([#23](https://github.com/tahircengiz/youtubeQS/pull/23)):
  tarama, skor isteği ve gelen skor cevabı durur; badge'ler, kart sınıfları (skor filtresi, engelli kanal, izlenmiş
  gizle/soluk), top-3 işaretleri, izleme paneli, player düğmeleri, sponsor zaman çizelgesi (otomatik atlama ve vadi hızıyla;
  hız normale döner), altyazı overlay'i ve YouTube paleti kaldırılır. Açılınca yeniden tarama planlanır, her şey yenilemesiz
  geri gelir; bunun için `reapplyAllFiltersOnAll` artık her ayar değişiminde tarama planlıyor (badge'leri kapalı izleme
  sayfası da). Palet de kapanır, çünkü etiket "master switch" diyor; muaf tutmak `resolvePaletteColors`'ta tek satır.
  Heatmap raporları kapalıyken de iletilir: sayfadan okunur, yalnız cache'e yazılır, açılınca skor eksiksiz olur.
  DeArrow küçük resimleri K17'de. Service worker'daki `{}` cevabı (`service-worker.js:346`) değişmedi.
- K17: DeArrow küçük resimleri rozetle birlikte gelir ve gider ([#24](https://github.com/tahircengiz/youtubeQS/pull/24)):
  rozetlerin kaldırıldığı her yerde (`removeAllBadges`; master switch ve sayfanın badge toggle'ı) ve
  `useDeArrowThumbnails` kapanınca YouTube'un resmi geri konur; ayar açılınca ekrandaki skorlardan, master switch
  açılınca yeniden taramayla gelen skorlardan yeniden uygulanır. YouTube bir kartın `<a>` ve `<img>`'sini başka video
  için kullandığından `img`, değiştirildiği videonun kimliğini (`data-yqs-dearrow-id`) YouTube'un URL'siyle birlikte
  taşır; geri yükleme yalnız `img` hâlâ o videonun DeArrow resmini gösteriyorsa ve link hâlâ o videoyu gösteriyorsa
  yapılır, YouTube bu arada başka `src` verdiyse o kalır. Link artık rozetin videosunu göstermiyorsa ya da `img`'nin
  henüz `src`'si yoksa resim değiştirilmez (YouTube önceden konan `src`'yi zaten eziyor). Link üstündeki "zaten
  değiştirildi" işareti kalktı, yeniden uygulamayı engelliyordu; yüklenemeyen resim aynı video için yeniden denenmez.
  Yalnız master switch ve ayarda geri yüklemek yerine bu seçildi: resim rozetin arkasındaki skordan geliyor.

- K18–K33 (skor itirazları): [docs/delix/SPEC.md §9](docs/delix/SPEC.md) ve dispatch kararları; özet: yalnız izleme
  paneli (K18), yön + isteğe bağlı not (K19), liste options Skor sekmesinde (K20), local, video başına 1 kayıt, en çok 500
  (K21), tek yazıcı SW (K22), okuma mesajı yok (K29).
- K34: Rozet sayı rengi ayarı varsayılan beyazdayken content script `--yqs-badge-text-color`'ı yazmaz
  ([#37](https://github.com/tahircengiz/youtubeQS/pull/37)); `badge.css` tier'a göre varsayılanı seçer (sarıda `#1a1a1a`,
  diğerlerinde beyaz). Özel renk her tier'da geçerli; bilerek saf beyaz seçen de sarıda koyu yazı görür (ayırt
  edilemez). Sarı, beyaz yazıyla AA için hardala inip turuncuya karışacağı için koyu yazı seçildi.
- K35: İçerik CSS'i YouTube renklerini `--yt-sys-color-baseline--*`'den okur: yazı `text-primary`/`text-secondary`,
  dolgu `additive-background`, çizgi ve ayırıcı `outline`; fallback'ler aynı kalır (#38).
- K36: Watch panel skor satırı sağda 96 px boş bırakır; "Daralt/Genişlet" düğmesi `position: absolute` kalır, faktör
  çubukları 96 px kısalır ([#39](https://github.com/tahircengiz/youtubeQS/pull/39)).
- K37: YouTube paleti `--yt-spec-*` yerine `--yt-sys-color-baseline--*` yazar (`:root` + `!important`); YouTube'da artık
  olmayan adlar düştü, seçicili boyama kuralları aynı kaldı. Kullanıcı kaldırmak yerine taşımayı seçti (2026-12-19,
  [#40](https://github.com/tahircengiz/youtubeQS/pull/40)).
- K38: Watch panel vurgu yazı renkleri `--yqs-wp-*` değişkenleri: açık tema tonları `.yqs-watch-panel`'de, eski açık
  tonlar `html[dark]` altında; koyu temada yalnız uyarı rozeti (`#e5b532`) ve rapor hatası (`#ff6b5e`) değişti
  ([#41](https://github.com/tahircengiz/youtubeQS/pull/41)).

## Açık riskler

- [Orta] v0.5.0'dan v0.4.0'a dönülürse kanal listeleri görünmez. Önlem: dönmeden önce options'tan JSON dışa aktar.
- [Düşük] Clickbait düzeltmesinin beklenen etkisi: Türkçe clickbait başlıkları artık 7 ya da 15 puan kaybedebilir.
- [Düşük] Sürüm bir bütün olarak Chrome'da elle denenmedi; Kanallar kartı, #3 toggle'ları ve #16–#21 denendi.
- [Düşük] Filtre düzeltmesiyle "%90+ izlenmişleri gizle" açık olanlarda tamamen izlenmiş videolar ilk kez gerçekten
  gizlenecek; geçmiş sayfası (`/feed/history`) muaf (K14).
- [Düşük] #15'in önizleme değişikliği yalnız `chrome.*` mock'uyla ve ekran görüntüsüyle doğrulandı; yüklü eklentide
  açılmadı.

## Takip (henüz dokunulmadı)

- İleri fikirler: Shorts için opsiyonel ayrı skor eğrisi; çoklu dil desteği (`_locales/tr`, `_locales/en`); "skor yanlış"
  işaretleme; release oluşturulduğunda otomatik zip ekleyen GitHub Actions workflow'u.
- Skor itirazları açık işler (2026-12-19 kapanış, hepsi düşük öncelik):
  - Tier pill kontrastı (stats `.score-pill`, options `.report-score`): PR #36'da düzeltildi (yeşil `#178227` 4,93,
    turuncu `#ad5c00` 4,87, gri `#707070` 4,95; `tools/unit/tier-contrast.test.mjs`); squash merge `c605610` (2026-12-19); yüklü eklentide kullanıcı gördü.
  - `badge.css` tier rozet kontrastı (7 bileşen): [#37](https://github.com/tahircengiz/youtubeQS/pull/37) ile düzeltildi
    (K34); gradyanın en kötü noktası yeşil 5,67, sarı 5,34 (koyu yazı), turuncu 5,45, kırmızı 5,35; test
    `tier-contrast.test.mjs`. Squash merge `e269cc2` (2026-12-19); yüklü eklentide koyu temada görüldü, açık tema
    yalnız headless gerçek YouTube'da. `COLORS` (`shared/constants.js`) hiçbir yerden import edilmiyor (ölü export).
  - Rozet opacity varyantları (#37 kapsamı dışı): `badgeBgOpacity` ayarı ve orta/düşük güvende tüm rozete 0,92/0,78
    opacity yazıyı da soldurur; kontrast thumbnail'a bağlı, sabit oranla ölçülemez. Seçenek: güven solgunluğunu yalnız
    `::before` katmanına taşımak.
  - Filtre çubuğu koyu temada 1,19:1 idi; sebebi YouTube'un `--yt-spec-*` token'larını kaldırması (badge.css 44 kullanım,
    fallback'e düşüyordu). [#38](https://github.com/tahircengiz/youtubeQS/pull/38) hepsini `--yt-sys-color-baseline--*`'e
    taşıdı (K35); ölçüm (headless, gerçek eklenti): feed bar iki temada ≥5,17, watch panel açıkta okunur, koyuda 10,02.
    Squash merge `0132dc2` (2026-12-19); yüklü eklentide koyu temada filtre çubuğu ve tam watch panel görüldü (en düşük
    yazı 6,9:1).
  - Watch panel takipleri (2026-12-19, üçü de squash merge: #39 `d6455c6`, #40 `dae6c08`, #41 `c7de0fc`; main CI yeşil;
    yüklü eklentide henüz görülmedi; ölçüm: gerçek `content-script.js` + tam skor mock'u,
    headless Chrome, YouTube'un yt-sys değerleri):
    - "Daralt" düğmesi Engagement ve Like sentiment değerlerini örtüyordu; #38 öncesi CSS'te (`a4f31ba`) de aynı.
      [#39](https://github.com/tahircengiz/youtubeQS/pull/39) (K36).
    - `.yqs-wp-sub-size` 1,03, müzik satırı etiketi 1,04, toggle ve panel kenarı 1,0 idi (açık tema); #39 yt-sys'e taşıdı:
      6,03 / 5,37, kenarlar 1,25.
    - Palet: `--yt-spec-*` satırları youtube.com'da ~5.300 öğeden 0'ını değiştiriyordu, boyama kuralları ~2.400'ünü.
      #38'den beri panel palete uymuyordu (Dracula + açık tema: AA altı yazı 9'dan 57'ye).
      [#40](https://github.com/tahircengiz/youtubeQS/pull/40) (K37): 57'den 7'ye.
    - 14 vurgu yazısı açık temada 1,2–3,7 idi; [#41](https://github.com/tahircengiz/youtubeQS/pull/41) (K38): en düşük
      açıkta 4,84, koyuda 5,23.
    - Hiçbiri yüklü eklentide tam panelle denenmedi (API key gerekir). Playlist özeti yalnız unit testte.
  - Açık palet + koyu YouTube: panelin açık/koyu seçimi `html[dark]`'a bakıyor, paletin açıklığına değil (#41 sınırı).
  - `.yqs-wp-report` zemini ve kenarı beyaz-alfa (açık temada görünmez). Solarized Light'ın kendi ikincil yazısı kendi
    raised rengi üstünde ~4,0.
  - `themes.js` `buildPaletteCss` ve `YT_VAR_MAP` hiçbir yerden çağrılmıyor (canlı yol `content/palette.js`); #40 ikisini
    eşit tutup testle bağladı.
  - Panel düğmeleri `e.isTrusted` bakmıyor; YouTube sayfa betiği yerel kayıt oluşturup silebilir (security Low, K32).
  - Options sayacı `items.length`, satırlar `rows.length` (bozuk kayıtta uyumsuz; erişilemez, K33); `deleteReport` kayıt
    yokken de yazıyor.
  - Otomatik testte eksik kenarlar: yenileme sonrası notun görünmesi, geç gelen okuma/skor sırası, `score: null` panel.
  - Depo okuması başarısız olursa panel satırı hiç görünmüyor, kullanıcıya hata yok.

