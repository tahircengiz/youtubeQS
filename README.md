# youtubeQS — YouTube Quality Score Extension

YouTube videolarını herkese açık metriklerle (view, like, yorum, kanal istatistikleri, tazelik) puanlayan Chromium tabanlı tarayıcı eklentisi. Thumbnail'ların üzerinde renk kodlu bir skor badge'i, kanal hover kartı, watch page detay paneli, clickbait analizi ve SponsorBlock entegrasyonu içerir.

## Özellikler

- 🎯 **0–100 arası skor** — herkese açık metriklerle hesaplanır
- 🟢🟡🟠🔴 **Renk kodlu badge** — thumbnail'lar üzerinde anında okunabilir
- 🖱️ **Hover tooltip** — detaylı metrik açılımı (engagement, like ratio, vs.)
- 📺 **Watch page detay paneli** — video başlığının altında açılıp kapanan panel: skor, güven, ağırlıklı faktör çubukları, clickbait analizi, SponsorBlock ve DeArrow özetleri
- 📋 **Sidebar** desteği — önerilen videolarda da skor
- ⚖️ **Ağırlık ayarları** — 7 faktörün önemi kullanıcı tarafından ayarlanabilir
- 👎 **Return YouTube Dislike** (opsiyonel, varsayılan kapalı) — tahmini like/dislike oranı
- 🔥 **Most Replayed** entegrasyonu — YouTube'un audience retention heatmap'inden hesaplanan "replay value" sinyali
- 🏷️ **DeArrow** entegrasyonu — community-voted alternatif başlık varsa clickbait penalty boost'u
- 📝 **Description quality** faktörü — auto-chapter sayısı, link spam, CTA yoğunluğu, sponsor dili sinyalleri
- 📊 **Kanal Most Replayed ortalaması** — channel hover kartında o kanalın cache'lenmiş videolarındaki ortalama replay value (≥3 örnek)
- 💾 **Akıllı cache** — TTL'li + LRU, YouTube quota'sını korur
- 📊 **Quota tracker** — günlük 10K limit izlenir, aşılırsa cache-only moda geçer
- 🚫 **Edge case'ler** — Shorts, canlı yayın, yeni videolar otomatik handle edilir

### v0.4.0 ile gelenler

- **Sekmeli ayarlar** — Genel, Skor, Player, Görünüm ve Tema sekmeleri
- **Temalar ve YouTube paletleri** — eklenti arayüzü için light/dark/auto; YouTube'a uygulanabilen 13 hazır palet (Dracula, Nord, Tokyo Night, Catppuccin, Gruvbox, Solarized, Rose Pine, Monokai, Midnight, Sepia), accent rengi ve özel palet
- **Heatmap chapters** — Most Replayed tepe noktalarından bölüm listesi; açıklamada zaten chapter varsa gösterilmez
- **Valley auto-speed** (varsayılan kapalı) — Most Replayed'de düşük ilgi gören bölümlerde otomatik hızlanma (varsayılan 1.25×)
- **Gerçek izleme süresi** — SponsorBlock'un atlanabilir bölümleri düşülmüş süre
- **SponsorBlock timeline ve auto-skip** — segmentler player çubuğunda renkli gösterilir; isteğe bağlı otomatik atlama yalnız sponsor ve self-promo bölümlerinde (varsayılan kapalı)
- **Özel altyazı katmanı** (varsayılan kapalı) — font, renk, arka plan, kenar efekti, konum ve genişlik ayarlı
- **Seek butonları** — player'da ±N saniye butonları (1–30 sn, varsayılan 5)
- **Feed top-3 vurgusu** — sayfadaki en yüksek skorlu 3 video (skor ≥70) vurgulanır
- **İzlenmiş videoları gizle veya soluklaştır**
- **Kanal engelle / favori** — kanal hover kartından; engellenen kanalın videoları gizlenir
- **DeArrow thumbnail'ları** (varsayılan kapalı) — community-voted keyframe ile thumbnail değişimi
- **Badge görünümü** — arka plan opaklığı, yazı rengi ve yazı boyutu
- **İstatistik panosu** — skor ve güven dağılımı, en sık penaltı sebepleri, faktör eksiklik raporu, en yüksek ve en düşük skorlu kanallar, cache ve quota (Options sayfasındaki "İstatistik" linki)
- **JSON yedekleme** — ayarları dışa/içe aktarma; API key yalnız istenirse dosyaya girer

### v0.5.0 ile gelenler

- **"Nerede gösterilsin?" ayarları çalışıyor** — badge'ler bulunulan sayfanın ayarına uyar: `/` ve `/feed/*` → "Ana sayfa", `/results` → "Arama sonuçları", `/@…`, `/channel/…`, `/c/…`, `/user/…` → "Kanal sayfası", `/watch` sayfasındaki thumbnail'lar → "Önerilen (sidebar)". Ayarı olmayan sayfalarda badge'ler kalır. Bir ayar kapatılınca o sayfadaki mevcut badge'ler de kaldırılır. "İzleme sayfası" kapalıyken detay paneli gizlenir; oynatıcı araçlarını (SponsorBlock timeline, auto-skip, valley auto-speed) besleyen skor isteği sürer.
- **Kanal listeleri ayrı sync anahtarlarında** — engellenen ve favori kanallar artık `yqs_settings` kaydının içinde değil; numaralı parçalarda (`yqs_blocked_0`, `yqs_blocked_1`, … ve `yqs_favorites_*`) ve bir sayaç anahtarında (`yqs_blocked_n`, `yqs_favorites_n`) tutulur. Parçalar ve sayaç tek `set()` çağrısıyla yazılır. Böylece Chrome'un 8.192 baytlık item sınırı yüzünden yaklaşık 240 kanaldan sonra tüm ayar kayıtlarının başarısız olması sorunu kalktı. v0.4.0 düzeninde kalan listeler okurken birleştirilir; eklenti güncellemesinde, ilk ayar kaydında ya da ilk liste değişikliğinde yeni düzene taşınır.
- **Options'ta kanal yönetimi** — Genel sekmesindeki "Kanallar" kartında engelli ve favori listeleri sayılarıyla görünür; ada ya da kanal ID'sine göre aranır, her satırdaki "Kaldır" ile listeden çıkarılır. Adı bilinmeyen kanal "Bilinmeyen kanal" ve kısaltılmış ID ile gösterilir.

### v0.7.0 ile gelenler

- **Puanlama ve API sağlamlaştırma** — gizli beğeni / kapalı yorumlarda haksız `0` puan ve bot cezası kaldırıldı (`null` korunur), tüm dış isteklere `AbortSignal.timeout` eklendi, `403 quotaExceeded` durumunda otomatik cache-only moda geçilir, SponsorBlock çakışan segmentler birleştirilir, JSON içe aktarmada tüm alanlar ve CSS renkleri doğrulanır, hata rozetlerinde üstel bekleme uygulanır.
- **Tür bazlı LRU cache & gizlilik odaklı sorgular** — cache `yqs_cache_<kind>` anahtarlarına ayrıldı (`unlimitedStorage` + eski `yqs_cache`'ten kayıpsız geçiş + gerçek LRU eviction); SponsorBlock ve DeArrow sorguları tam video ID yerine 4 karakterlik SHA-256 hash-prefix ile gider.
- **Modüler content script & performans** — ortak yardımcılar (`content-utils.js`, `palette.js`, `subtitle-style.js`) paylaşımlı hale getirildi; Top-3 vurgusu `IntersectionObserver` kullanır; `heatmap-extractor.js` ve `player-bridge.js` MV3 `world: "MAIN"` ile yüklenir (0 `Unsafe attempt to load URL` hatası); Popup ve İstatistik Panosu koyu temaya uyumlu.
- **SponsorBlock kategori seçimi + "Geri Al" toast + zaman tasarrufu sayacı** — 8 kategori tek tek seçilebilir, her atlamada 4,5 sn'lik **Geri Al** bildirimi çıkar; SponsorBlock atlamaları ve Valley auto-speed'den kazanılan süre lokal olarak sayılıp Popup ve İstatistik Panosu'nda gösterilir.
- **Hazır skorlama profilleri, başlık/konu kara listesi ve klavye kısayolları** — 4 tek tık ağırlık profili (*Dengeli*, *Eğitim & Derin*, *Indie / Keşif*, *Anti-Clickbait*), Türkçe `İ/I/ı/i` duyarlı anahtar kelime + YouTube konu filtresi ve `Alt+S / Alt+V / Alt+K / Alt+Q` kısayolları.
- **Keşif ve akış araçları** — opsiyonel **DeArrow başlık değiştirme** (feed + watch `<h1>`, hover'da orijinal başlık), Arama & Kanal sayfalarında **hızlı sıralama & filtre çubuğu**, `/playlist` sayfalarında **Playlist kalite özeti** ve `/watch` ile kanal başlıklarında **kanal kalite kartı**.

### v0.8.0 ile gelenler

- **Skor itirazları ("Skor yanlış" işaretleme)** — izleme panelinde skor yanlış görünen videoyu "Skor yüksek" ya da "Skor düşük" diye işaretle, istersen kısa bir not ekle (≤ 200 karakter); "Geri al" kaydı siler. Kayıt o anki skoru ve faktör dökümünü yalnız bu cihazda (`chrome.storage.local`, en çok 500 video) saklar. Options > Skor sekmesindeki "Skor itirazları" kartı kayıtları listeler, tek tek siler ve `youtubeQS-score-reports-<tarih>.json` olarak indirir; dosyada API anahtarı ya da ayar yoktur.

### v0.9.0 ile gelenler

- **Tek tıkla güncelleme (macOS, isteğe bağlı)** — popup'taki "Sürüm" satırı GitHub'daki son release'i gösterir (6 saat önbellekli); yeni sürüm varsa **Güncelle** düğmesi eklentiyi zip indirmeden ve `chrome://extensions`'a gitmeden günceller. Arkada küçük bir yerel yardımcı (native messaging host) indirdiği zip'i doğrular, ayrı bir kurulum dizinine açar, eklenti de kendini yeniden yükler. Kurulumu ve güvenlik modeli aşağıdaki "Tek tıkla güncelleme" bölümünde. Eklentiye `nativeMessaging` izni eklendi; yardımcı kurulmadıysa satır yalnız bilgi verir.
- **Tam yedek** — Options > Yedekleme & Restore artık ayarların yanında kanal listelerini, skor itirazlarını ve zaman tasarrufu istatistiğini de tek dosyaya yazar (biçim v2). İçe aktarma dosyadaki bölümleri yerine koyar, bozuk bölümü atlayıp adını söyler, API anahtarı değişecekse onaydan önce uyarır. Eski (v1) ayar dosyaları okunmaya devam eder.

## Geliştirme durumu

| Aşama | İçerik | Durum |
|---|---|---|
| 1 | Manifest V3, klasör yapısı, options sayfası | ✅ |
| 2 | YouTube Data API v3 entegrasyonu, batching, cache | ✅ |
| 3 | Kompozit skor algoritması + renk kodlu badge | ✅ |
| 4 | Watch page + sidebar entegrasyonu | ✅ |
| 5 | Return YouTube Dislike + gelişmiş ayarlar | ✅ |
| 6 | İkonlar, edge case'ler, README (v0.1.0) | ✅ |
| 7 | Most Replayed (audience retention) faktörü | ✅ |
| 8 | DeArrow community başlık sinyali (clickbait booster) | ✅ |
| 9 | Description quality faktörü (chapters, link spam, CTA) | ✅ |
| 10 | Channel hover kartında Most Replayed ortalaması | ✅ |
| 11 | v0.4.0: sekmeli ayarlar, temalar, player araçları, istatistik panosu | ✅ |
| 12 | v0.5.x: sayfa bazlı gösterim, parçalı kanal listeleri, otomatik kayıt, master switch, DeArrow thumb geri yükleme | ✅ |
| 13 | v0.7.0: sağlamlaştırma, tür bazlı LRU cache, hash-prefix gizlilik, SponsorBlock undo + zaman sayacı, profiller, filtreler, kısayollar, sıralama barı, playlist & kanal özeti | ✅ |
| 14 | v0.8.0: skor itirazları (panelden işaretleme, options listesi, JSON dışa aktarma) | ✅ |
| 15 | v0.9.0: tek tıkla güncelleme (native messaging host), tam yedek ve geri yükleme | ✅ |

## Kurulum (development)

1. Chrome'da `chrome://extensions` aç
2. Sağ üstte **Developer mode** açık olsun
3. **Load unpacked** → bu repo'nun içindeki **`extension/`** klasörünü seç (root değil — root'ta dev tooling de var, Chrome onları hata olarak rapor eder)
4. Eklenti listede görünmeli. Toolbar'da ikona tıklayıp ya da **Options** linkinden ayarları aç
5. **YouTube Data API v3 anahtarını** gir (aşağıdaki rehberi izle)
6. youtube.com'a git → ana sayfa thumbnail'larında badge'ler görünmeli

## Tek tıkla güncelleme (isteğe bağlı, macOS)

Popup'taki **Sürüm** satırı GitHub'daki son release'i gösterir. Yeni sürüm varsa **Güncelle** düğmesi çıkar: eklenti
zip'i doğrulayıp kendi kurulum dizinine açar ve kendini yeniden yükler. Bunun için eklentinin geliştirme checkout'undan
değil, ayrı bir kurulum dizininden yüklenmesi ve küçük bir yerel yardımcının (native messaging host) kurulması gerekir.

1. Mevcut eklentide **Ayarlar › Yedekleme & Restore › Dışa aktar** (ayarlar, kanal listeleri, skor itirazları ve
   istatistik tek dosyada).
2. `tools/updater/install.sh` çalıştır. Son release'i doğrulayıp `~/Library/Application Support/youtubeQS/extension/current`
   dizinine kurar, yardımcıyı ve Chrome host manifest'ini yazar, eklenti ID'sini basar.
3. `chrome://extensions` › **Developer mode açık** › **Load unpacked** › basılan `extension/current` dizini.
   Developer mode kapalıyken Chrome, güncelleme sonrası yeniden yüklenen eklentiyi devre dışı bırakır.
4. Yeni eklentide **İçe aktar** ile 1. adımdaki dosyayı yükle; eski (geliştirme) eklentisini kapat, yoksa badge'ler
   iki kez görünür.

Güvenlik: yardımcı yalnız bu eklentinin ID'sinden çağrılır ve yalnız `tahircengiz/youtubeQS`'un son release'ini kurar
(TLS, GitHub sha256 özeti, etiket ↔ manifest sürümü, zip denetimi). Daha fazla izin isteyen bir sürümü kurmaz; o sürüm
`install.sh` ile, izin farkı gösterilip onaylanarak kurulur. Geri dönüş: `extension/previous` dizinini `extension/current`
yapıp eklentiyi yenile. Kaldırma: `tools/updater/install.sh --uninstall` (eklenti dosyaları ve veriler kalır).
Log: `~/Library/Application Support/youtubeQS/updater/updater.log`.

## YouTube Data API v3 anahtarı nasıl alınır?

Eklenti, video istatistiklerini çekmek için **kendi Google API anahtarınızı** kullanır. Anahtar eklentinin içine gömülmez (Google ToS gereği) — her kullanıcı kendi anahtarını alır. Ücretsizdir; günde 10.000 quota birimi verir (batch'leme + cache ile bu ~500.000 video lookup'a denk gelir).

### Adım 1 — Google Cloud projesi oluştur

1. [console.cloud.google.com](https://console.cloud.google.com/) — Google hesabınızla giriş yapın
2. Üst çubuktaki proje seçici → **New Project**
3. İsim: `YT Quality Score` (veya istediğiniz bir isim) → **Create**
4. Birkaç saniye bekleyin, sonra projeyi seçili duruma getirin

### Adım 2 — YouTube Data API v3'ü etkinleştir

1. Sol menü → **APIs & Services** → **Library**
2. Arama kutusuna `YouTube Data API v3` yazın → ilk sonuca tıklayın
3. **Enable** butonuna basın

### Adım 3 — API key oluştur

1. Sol menü → **APIs & Services** → **Credentials**
2. Üstte **+ Create Credentials** → **API key**
3. Açılan dialog'daki anahtarı kopyalayın (`AIza...` ile başlar)
4. (Önerilen) **Edit API key** → kısıtlamalar:
   - **Application restrictions**: `None` (Chrome extension'lar HTTP referrer göndermez)
   - **API restrictions**: **Restrict key** → sadece `YouTube Data API v3` seçili olsun
   - **Save**

### Adım 4 — Anahtarı eklentiye gir

1. Chrome toolbar'ında eklenti ikonuna tıklayın → **Ayarları aç**
2. **API Key** alanına yapıştırın; alandan çıkınca otomatik kaydedilir (alttaki çubukta "Kaydedildi")
3. youtube.com'u açın veya yenileyin → badge'ler birkaç saniye içinde görünmeli

### Güvenlik notları

- Anahtar `chrome.storage.sync`'te saklanır — Chrome hesabınızla şifreli olarak senkronlanır
- Anahtar **sadece YouTube Data API v3'e kısıtlıysa** sızsa bile zararsızdır (sadece public istatistik okur, ücretlendirme yoktur)
- Quota aşılırsa Google API çağrısı 403 dönecektir; eklenti otomatik olarak ertesi güne kadar cache-only moda geçecek (Aşama 4)

### Sorun giderme

| Belirti | Sebep | Çözüm |
|---|---|---|
| Badge'ler hiç görünmüyor | API key girilmemiş veya geçersiz | Options → key'i kontrol et (otomatik kaydedilir) |
| Tüm badge'ler "—" | Quota dolmuş veya API kısıtlaması yanlış | Cloud Console → Credentials → key kısıtlamalarını "None" yap |
| 403 hataları | API kısıtlaması yanlış | API restrictions'ı sadece "YouTube Data API v3" yap |
| DevTools'ta `API key not valid` | Key kopyalanırken bozulmuş | Yeniden kopyala, başında/sonunda boşluk olmasın |

## Proje yapısı

```
youtubeQS/
├── README.md
├── .gitignore
├── .github/workflows/ci.yml    # Sözdizimi kontrolü + Node unit testleri
├── extension/                  # ← Chrome "Load unpacked" target
│   ├── manifest.json
│   ├── icons/                  # 16/48/128 px PNG
│   └── src/
│       ├── background/
│       │   ├── service-worker.js   # Mesaj router
│       │   ├── api-client.js       # YouTube Data API v3
│       │   ├── dislike-client.js   # Return YT Dislike API
│       │   ├── sponsorblock-client.js
│       │   ├── dearrow-client.js
│       │   ├── heatmap-analyzer.js # Most Replayed → score + peak timestamps
│       │   ├── clickbait-detector.js
│       │   ├── description-quality.js
│       │   ├── cache.js            # TTL + LRU cache
│       │   ├── quota-tracker.js    # Günlük quota
│       │   └── score-calculator.js # Skor algoritması
│       ├── content/
│       │   ├── caption-rollup.js   # Otomatik altyazıda gösterilecek satırlar
│       │   ├── content-script.js   # DOM scanner + badge + watch panel + auto-skip
│       │   ├── heatmap-extractor.js
│       │   ├── player-bridge.js    # Page world: YouTube player hız API'si
│       │   └── badge.css
│       ├── options/                # Ayarlar paneli
│       ├── popup/                  # Toolbar icon popup
│       ├── stats/                  # İstatistik dashboard
│       └── shared/                 # constants, storage, themes, channel-lists
├── tools/                      # Dev tooling (commit'lenir)
│   ├── unit/                   # Node unit testleri (node:test, bağımlılık yok)
│   └── smoke/                  # Browser-based smoke tests
│       ├── README.md
│       ├── server.ps1
│       ├── smoke-test.html
│       └── content-script-harness.html
└── .claude/                    # Claude Code config
    ├── launch.json             # /preview start smoke launcher
    └── settings.local.json     # (gitignore — kişisel)
```

## Skor algoritması

7 faktörden oluşan ağırlıklı kompozit skor. Her faktör log-normalize edilip 0-100 aralığına çekilir, ağırlıklı ortalama alınır, sonra penalti çıkarılır.

| Faktör | Hesaplama | Varsayılan Ağırlık |
|---|---|---|
| **Engagement** | likes / views | 25% |
| **Like Sentiment** *(opsiyonel, varsayılan kapalı)* | likes / (likes + dislikes) — RYD API'den | 21% |
| **Discussion** | comments / views | 8% |
| **Channel Performance** | video views / kanal ortalama views | 12% |
| **Channel Trust** | abone sayısı × kanal yaşı (log) | 17% |
| **Most Replayed** *(varsa)* | audience retention heatmap'inin std-dev × log(1+peak) kompoziti | 9% |
| **Description Quality** | uzunluk + chapter sayısı − link spam − CTA spam | 8% |

Bir faktör için veri yoksa (örn. RYD kapalıysa, video Most Replayed eşiğine ulaşmamışsa), o faktör atlanır ve diğer faktörlerin ağırlıkları otomatik yeniden normalize edilir. RYD varsayılan kapalı olduğu için varsayılan kurulumda skor en fazla 6 faktör üzerinden hesaplanır.

### Description Quality faktörü

Video açıklamasından (`snippet.description`) türetilen kalite sinyalleri. Açıklama metni 5 KB'ye kadar olabildiğinden cache'te **ham metin saklanmaz** — sadece türetilmiş istatistikler (`length`, `chapterCount`, `urlCount`, `hashtagCount`, `sponsorMentions`, `ctaMentions`) saklanır.

Sinyaller:
- **Uzunluk** — ~150-2000 karakter aralığı en yüksek skor; çok kısa (<30) düşük effort, çok uzun (>5000) link dump sinyali
- **Auto-chapter sayısı** — `0:00 Intro`, `1:23 Konu` formatlı timestamp satırları sayılır (min 2 → chapter list kabul edilir). Yapılandırılmış authoring güçlü pozitif sinyal.
- **URL sayısı** — 0-3 normal, 8+ link spam penalty'si
- **Hashtag sayısı** — ≥8 hashtag → SEO spam göstergesi
- **CTA + sponsor dili** — "use code", "subscribe", "abone ol", "indirim kodu" vb. ifadeler her biri için küçük penalty

Skor formülü: `(lengthScore × 0.45) + (chapterScore × 0.55) - linkPenalty - hashtagPenalty - ctaPenalty`, [0,100]'e clamp.

API çağrısı zaten `part=snippet` istiyor → ek quota yok, ek network yok. Description'ı olmayan veya boş olan videolarda faktör otomatik atlanır.

### DeArrow community başlık sinyali

[DeArrow](https://dearrow.ajay.app) — SponsorBlock yazarının community-driven alternatif başlık + thumbnail servisi. Eklenti `GET https://sponsor.ajay.app/api/branding?videoID=<id>` ile videoyu sorgular ve **community kilitli ya da pozitif oylu bir alternatif başlık varsa** orijinal başlığın yanıltıcı olduğunun güçlü bir dış sinyali olarak değerlendirir.

Skora etkisi (mevcut heuristic clickbait penalty'sinin **üzerine eklenir**):
- 🔒 Locked alternative → `−8` penalty (community kararını kilitlemiş)
- ≥5 oy alan unlocked alternative → `−5` penalty
- 1-4 oy → `−2` penalty
- Pozitif oy yok / alternative yok → etkisi yok

Watch panel'de varsa 🏷️ DeArrow kutusu önerilen başlığı + oy sayısını gösterir. Servis ücretsiz, auth yok, CORS uygun. Cache TTL 24 saat. SponsorBlock ile aynı host (`sponsor.ajay.app`), ekstra host permission gerekmez.

### Most Replayed (audience retention) faktörü

Watch sayfası açıldığında eklenti, sayfanın kendi yüklediği `window.ytInitialData` içinden `frameworkUpdates...markersList[MARKER_TYPE_HEATMAP]` markörlerini okur — **ek network çağrısı yok**, ek API quota'sı tüketmez, ek auth gerekmez. 100 bucket'lık `intensityScoreNormalized` dizisi `[0,1]` aralığındadır ve video içinde 1.0'a self-normalize'dir, dolayısıyla cross-video karşılaştırma için **std-dev** (spikiness) ve **peak count** (0.7 eşiği üstü hotspot sayısı) türetilir, `score = piecewiseLinear(stdDev × log(1 + peakCount))` ile 0-100'e mappenir.

**Önemli kısıtlar:**
- Sadece watch sayfasında veri var. Anasayfa/arama thumbnail'larında bulunmaz → ilk izlemeden önce o video için `replayValue` faktörü atlanır.
- Watch sayfasında okunduktan sonra videoId bazında **30 gün cache**'lenir. Aynı video sonra başka bir feed'de thumbnail olarak çıkarsa cache'ten kullanılır → yavaş yavaş zenginleşen veri tabanı.
- YouTube tarafında Most Replayed yaklaşık ≥50K view + ~10 dk+ süre + birkaç gün yaş şartlarını sağlayan videolarda görünür. Shorts/canlı yayın/yeni videolarda yoktur — bu durumda faktör otomatik devre dışı kalır, skor distort olmaz.
- Heatmap varlığı ayrıca confidence skoruna +5 boost verir (YouTube'un videoyu öne çıkardığının zayıf sinyali).

**Renk eşikleri** (kullanıcı ayarlanabilir):
- 🟢 80–100 — Kaliteli
- 🟡 50–79 — Ortalama
- 🟠 30–49 — Düşük engagement
- 🔴 0–29 — Şüpheli

**Skor hesaplanmayan durumlar:**
- 🆕 Yeni video (<24 saat) — metrikler henüz oluşmamış
- 🔴 Canlı yayın / Premiere — devam ediyor
- Az view (<100) — istatistiksel olarak güvenilmez
- YouTube Shorts — farklı engagement profili (V2'de eklenebilir)

## Test akışı

1. **Kurulum**: `chrome://extensions` → Developer mode → Load unpacked → `extension/` klasörünü seç
2. **API key**: Options → key gir, alandan çık → "✓ Geçerli API key" görünmeli
3. **Ana sayfa**: youtube.com → thumbnail'larda renkli skor badge'leri 1-2 sn'de görünmeli
4. **Arama**: rastgele terim ara → sonuçlarda badge'ler
5. **Watch page**: bir video aç → başlığın altında youtubeQS detay paneli (skor, güven, faktör çubukları); "Detayları aç/kapa" butonuyla daraltılır
6. **Sidebar**: önerilen videolarda da badge'ler
7. **Hover**: thumbnail'a bekleyince detaylı tooltip
8. **Cache testi**: aynı sayfayı yenile → DevTools Network'te API çağrısı olmamalı
9. **Edge case'ler**:
   - Shorts → badge görünmemeli
   - Canlı yayın → "🔴 LIVE" görünmeli
   - <24 saatlik video → "🆕" görünmeli
10. **Ağırlık testi**: Options → bir slider'ı 100 yap → bırakınca kaydedilir → sayfayı yenile → skorlar değişmeli
11. **RYD toggle**: Options → "Return YouTube Dislike" aç (anında kaydedilir) → tooltip'te "Like oranı" satırı çıkmalı

## Otomatik testler

Saf modüller (skor hesaplayıcı, clickbait dedektörü, description quality, heatmap analyzer, SponsorBlock/DeArrow hash-prefix istemcileri, tür bazlı LRU cache, zaman tasarrufu sayacı, ayar sanitizasyonu, içerik filtreleri ve playlist özeti) için Node unit testleri `tools/unit/` altında. Yalnız `node:test` ve `node:assert` kullanılır; `package.json` ve npm bağımlılığı yok. Node 22 olan bir sistemde repo kökünden:

```bash
node --test 'tools/unit/*.test.mjs'
node tools/smoke/run-smoke.mjs
```

Tırnaklar gerekli: Node 22 glob'u kendisi açar, `tools/unit/` gibi çıplak bir klasör yolunu kabul etmez.

GitHub Actions (`.github/workflows/ci.yml`) her pull request'te ve `main`'e her push'ta tüm `.js` / `.mjs` dosyalarına `node --check`, `extension/manifest.json` geçerlilik kontrolü, **246** Node unit testi ve headless Chrome üzerinde **380** tarayıcı smoke testini (`tools/smoke/run-smoke.mjs`) koşar. Elle tarayıcıda açmak için: `node tools/smoke/server.mjs` (ayrıntılar: [tools/smoke/README.md](tools/smoke/README.md)).

## Tasarım notları

- **Manifest V3** + **Vanilla JS** — bundler yok, build adımı yok
- Content script bundler'sız klasik modüllerle ayrılır (`caption-rollup.js`, `content-utils.js`, `palette.js`, `subtitle-style.js`, `content-script.js`)
- Service worker ve options/popup/stats ES module kullanır
- API key kullanıcının kendi anahtarı; eklenti içine gömülmez (Google ToS)
- Cache: `chrome.storage.local` üzerinde `unlimitedStorage` ile tür bazlı anahtarlar (`yqs_cache_<kind>`), TTL + gerçek LRU (`lastAccessed`) eviction (10K max entry)
- Video stats: 6s TTL, channel: 24s TTL, dislike: 12s TTL, heatmap: 30 gün TTL (sadece türetilmiş istatistikler — `{hasHeatmap, stdDev, peakCount, score}`, ham bucket array'i değil), dearrow: 24s TTL
- SponsorBlock ve DeArrow sorguları gizlilik için 4 karakterlik SHA-256 hash-prefix endpoint'lerini kullanır
- Most Replayed extractor ve player bridge MV3 `world: "MAIN"` content script olarak çalışır → `web_accessible_resources` gerekmez, `postMessage` yalnızca `window.location.origin` ile sınırlıdır

