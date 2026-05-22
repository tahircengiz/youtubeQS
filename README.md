# youtubeQS — YouTube Quality Score Extension

YouTube videolarını herkese açık metriklerle (view, like, yorum, kanal istatistikleri, tazelik) puanlayan Chromium tabanlı tarayıcı eklentisi. Thumbnail'ların üzerinde renk kodlu bir skor badge'i, kanal hover kartı, watch page detay paneli, clickbait analizi ve SponsorBlock entegrasyonu içerir.

## Özellikler

- 🎯 **0–100 arası skor** — herkese açık metriklerle hesaplanır
- 🟢🟡🟠🔴 **Renk kodlu badge** — thumbnail'lar üzerinde anında okunabilir
- 🖱️ **Hover tooltip** — detaylı metrik açılımı (engagement, like ratio, vs.)
- 📺 **Watch page** desteği — video başlığının yanında büyük skor
- 📋 **Sidebar** desteği — önerilen videolarda da skor
- ⚖️ **Ağırlık ayarları** — 5 faktörün önemi kullanıcı tarafından ayarlanabilir
- 👎 **Return YouTube Dislike** (opsiyonel) — tahmini like/dislike oranı
- 🔥 **Most Replayed** entegrasyonu — YouTube'un audience retention heatmap'inden hesaplanan "replay value" sinyali
- 🏷️ **DeArrow** entegrasyonu — community-voted alternatif başlık varsa clickbait penalty boost'u
- 💾 **Akıllı cache** — TTL'li + LRU, YouTube quota'sını korur
- 📊 **Quota tracker** — günlük 10K limit izlenir, aşılırsa cache-only moda geçer
- 🚫 **Edge case'ler** — Shorts, canlı yayın, yeni videolar otomatik handle edilir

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

## Kurulum (development)

1. Chrome'da `chrome://extensions` aç
2. Sağ üstte **Developer mode** açık olsun
3. **Load unpacked** → bu klasörü seç
4. Eklenti listede görünmeli. Toolbar'da ikona tıklayıp ya da **Options** linkinden ayarları aç
5. **YouTube Data API v3 anahtarını** gir (aşağıdaki rehberi izle)
6. youtube.com'a git → ana sayfa thumbnail'larında badge'ler görünmeli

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
2. **API Key** alanına yapıştırın → **Kaydet**
3. youtube.com'u açın veya yenileyin → badge'ler birkaç saniye içinde görünmeli

### Güvenlik notları

- Anahtar `chrome.storage.sync`'te saklanır — Chrome hesabınızla şifreli olarak senkronlanır
- Anahtar **sadece YouTube Data API v3'e kısıtlıysa** sızsa bile zararsızdır (sadece public istatistik okur, ücretlendirme yoktur)
- Quota aşılırsa Google API çağrısı 403 dönecektir; eklenti otomatik olarak ertesi güne kadar cache-only moda geçecek (Aşama 4)

### Sorun giderme

| Belirti | Sebep | Çözüm |
|---|---|---|
| Badge'ler hiç görünmüyor | API key girilmemiş veya geçersiz | Options → key'i kontrol et → kaydet |
| Tüm badge'ler "—" | Quota dolmuş veya API kısıtlaması yanlış | Cloud Console → Credentials → key kısıtlamalarını "None" yap |
| 403 hataları | API kısıtlaması yanlış | API restrictions'ı sadece "YouTube Data API v3" yap |
| DevTools'ta `API key not valid` | Key kopyalanırken bozulmuş | Yeniden kopyala, başında/sonunda boşluk olmasın |

## Proje yapısı

```
prj_YoutubeExtention/
├── manifest.json
├── src/
│   ├── background/
│   │   ├── service-worker.js   # Mesaj router
│   │   ├── api-client.js       # YouTube Data API v3
│   │   ├── dislike-client.js   # Return YT Dislike API
│   │   ├── cache.js            # TTL + LRU cache
│   │   ├── quota-tracker.js    # Günlük quota
│   │   └── score-calculator.js # Skor algoritması
│   ├── content/
│   │   ├── content-script.js   # DOM scanner + badge renderer
│   │   └── badge.css           # Badge stilleri
│   ├── options/
│   │   ├── options.html        # Ayarlar paneli
│   │   ├── options.js          # Form handling + validasyon
│   │   └── options.css
│   ├── popup/
│   │   ├── popup.html          # Toolbar icon popup
│   │   └── popup.js
│   └── shared/
│       ├── constants.js        # Varsayılan ayarlar, TTL'ler
│       └── storage.js          # chrome.storage.sync wrapper
└── icons/                      # 16/48/128 px PNG
```

## Tasarım notları

- **Manifest V3** + **Vanilla JS** — bundler yok, build adımı yok
- Content script self-contained (statik import yok, MV3 kısıtı); konfigürasyonu service worker'dan mesajla alır
- Service worker ve options/popup ES module kullanır
- API key kullanıcının kendi anahtarı; eklenti içine gömülmez (Google ToS)

## Skor algoritması

6 faktörden oluşan ağırlıklı kompozit skor. Her faktör log-normalize edilip 0-100 aralığına çekilir, ağırlıklı ortalama alınır, sonra penalti çıkarılır.

| Faktör | Hesaplama | Varsayılan Ağırlık |
|---|---|---|
| **Engagement** | likes / views | 27% |
| **Like Sentiment** *(opsiyonel)* | likes / (likes + dislikes) — RYD API'den | 22.5% |
| **Discussion** | comments / views | 9% |
| **Channel Performance** | video views / kanal ortalama views | 13.5% |
| **Channel Trust** | abone sayısı × kanal yaşı (log) | 18% |
| **Most Replayed** *(varsa)* | audience retention heatmap'inin std-dev × log(1+peak) kompoziti | 10% |

Bir faktör için veri yoksa (örn. RYD kapalıysa, video Most Replayed eşiğine ulaşmamışsa), o faktör atlanır ve diğer faktörlerin ağırlıkları otomatik yeniden normalize edilir.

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

1. **Kurulum**: `chrome://extensions` → Developer mode → Load unpacked → bu klasör
2. **API key**: Options → key gir → Kaydet → "✓ Geçerli API key" görünmeli
3. **Ana sayfa**: youtube.com → thumbnail'larda renkli skor badge'leri 1-2 sn'de görünmeli
4. **Arama**: rastgele terim ara → sonuçlarda badge'ler
5. **Watch page**: bir video aç → başlık altında büyük "Skor X" badge'i
6. **Sidebar**: önerilen videolarda da badge'ler
7. **Hover**: thumbnail'a bekleyince detaylı tooltip
8. **Cache testi**: aynı sayfayı yenile → DevTools Network'te API çağrısı olmamalı
9. **Edge case'ler**:
   - Shorts → badge görünmemeli
   - Canlı yayın → "🔴 LIVE" görünmeli
   - <24 saatlik video → "🆕" görünmeli
10. **Ağırlık testi**: Options → bir slider'ı 100 yap → kaydet → sayfayı yenile → skorlar değişmeli
11. **RYD toggle**: Options → "Return YouTube Dislike" aç → kaydet → tooltip'te "Like oranı" satırı çıkmalı

## Tasarım notları

- **Manifest V3** + **Vanilla JS** — bundler yok, build adımı yok
- Content script self-contained (statik import yok, MV3 kısıtı); konfigürasyonu service worker'dan mesajla alır
- Service worker ve options/popup ES module kullanır
- API key kullanıcının kendi anahtarı; eklenti içine gömülmez (Google ToS)
- Cache: `chrome.storage.local` üzerinde TTL'li, 10K max entry LRU eviction
- Video stats: 6s TTL, channel: 24s TTL, dislike: 12s TTL, heatmap: 30 gün TTL (sadece türetilmiş istatistikler — `{hasHeatmap, stdDev, peakCount, score}`, ham bucket array'i değil), dearrow: 24s TTL
- Most Replayed extractor `web_accessible_resources` üzerinden page-world'e enjekte edilir → izole world content script'in `window.ytInitialData`'ya erişim sorununu çözer, ek izin gerekmez

## Detaylı plan dokümanı

`/Users/tacengiz/.claude/plans/immutable-stirring-cosmos.md`
