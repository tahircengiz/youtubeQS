# SPEC — Tek tıkla güncelleme (native messaging updater)

> Size: **L** · Tier: **3** · Date: 2026-12-19 · Status: **approved (gate 1, 2026-12-19)**
> Ekler: [design.md](design.md) · [contracts/native-host.md](contracts/native-host.md) · [contracts/backup-format.md](contracts/backup-format.md)
> Kaynak: grill K39–K42 (kullanıcı, 2026-12-19), K43–K52 (lead varsayımı). Proje K numaraları K38'in devamıdır.
> Önceki spec (skor itirazları, kapalı): [archive/2026-12-19-score-reports-SPEC.md](archive/2026-12-19-score-reports-SPEC.md)

## 1. Goal and context

Kullanıcı popup'ta "Güncelle"ye tıklayınca eklenti GitHub'daki son release'i (`youtubeQS-vX.Y.Z.zip`) doğrulanmış
biçimde kendi kurulum dizinine alır ve kendini yeniden yükler; zip indirme, açma, `chrome://extensions`'ta yenileme yok.
Unpacked eklenti kendi dosyalarını yazamaz; işi sabit tek bir operasyon yapan yerel bir **native messaging host** yapar
(yol A). Eklenti bunun için geliştirme checkout'undan ayrı, sabit bir kurulum dizininden yüklenir; bu ID değiştirir, bu
yüzden tek seferlik veri taşıma (tam JSON yedeği) da kapsamdadır.

## 2. Scope / out of scope

**Kapsam:** native host (Python, stdlib) + kurulum betiği; manifest'e `nativeMessaging`; service worker'da güncelleme
akışı; popup'ta sürüm satırı ve "Güncelle"; options'ta tam yedek dışa/içe aktarma (v2); Mac'e kurulum, göç ve uçtan uca
deneme (lead, geçici Chrome profilinde; K58).

**Out of scope:**
- Host'un kendini güncellemesi (host değişince kurulum betiği yeniden çalıştırılır).
- Popup'tan geri alma (rollback) düğmesi; `previous/` dizini yalnız elle geri dönüş içindir.
- Pre-release / draft / belirli sürüme (downgrade) kurulum; yalnız `releases/latest`.
- İmzalı checksum (minisign/sigstore); güven GitHub TLS + asset `digest` + sürüm eşleşmesidir (K46).
- Paketli CRX + `update_url` + Chrome policy (yol C), git pull (yol B), manifest `key` ile ID sabitleme (K42).
- Windows/Linux host'u; options sayfasında güncelleme düğmesi; arka planda otomatik kurulum.
- Release sürecinin kendisi (v0.9.0 etiketi ve release ayrı iş).

## 3. Users and flows

- **İlk kurulum (bir kez, elle):** eski eklentide options → "Dışa aktar" (tam yedek) · `tools/updater/install.sh` · Chrome'da
  "Load unpacked" → kurulum dizini · yeni eklentide options → "İçe aktar" · eski (geliştirme) eklentisini kapat.
- **Güncelleme (her sürüm):** popup açılır → "v0.9.1 hazır · Güncelle" → tıkla → birkaç saniye "Kuruluyor…" → eklenti
  yeniden yüklenir; popup kapanır, bir sonraki açılışta yeni sürüm görünür.
- **Geliştirme:** checkout eski ID'siyle ayrı yüklenebilir; host'a izni olmadığı için popup "Güncelleyici bu kurulum
  için değil" der (REQ-1 `host_forbidden`).

## 4. Requirements

### Requirement: REQ-1 Sürüm denetimi
The system SHALL popup açıldığında, son başarılı denetim 6 saatten eskiyse host'a `check` göndermek, sonucu
`storage.local` içinde `yqs_update_check` anahtarında saklamak ve popup'ta kurulu/son sürümü göstermek.

#### Scenario: Yeni sürüm var
- WHEN kurulu 0.8.0, GitHub `latest` v0.9.0
- THEN popup "Sürüm 0.8.0 · v0.9.0 hazır" ve etkin "Güncelle" düğmesi gösterir

#### Scenario: Güncel
- WHEN kurulu sürüm = `latest`
- THEN popup "Sürüm 0.8.0 · Güncel" gösterir, düğme yoktur

#### Scenario: Önbellek
- WHEN son başarılı denetim 2 saat önce yapıldı
- THEN host çağrılmaz, saklanan sonuç gösterilir

#### Scenario: Sürüm uyuşmazlığı (K59)
- WHEN saklanan sonuç taze ama `installed` ≠ `chrome.runtime.getManifest().version` (ör. `install.sh --from` ile elle kuruldu)
- THEN önbellek bayat sayılır ve host'a yeniden `check` gönderilir

#### Scenario: Host yok
- WHEN native çağrı Chrome'un "Specified native messaging host not found." hatasıyla düşer
- THEN SW `{ok:false, error:"host_missing"}` döner; popup "Güncelleyici kurulu değil (README › Tek tıkla güncelleme)"
  gösterir, düğme yoktur, hata önbelleğe yazılmaz

#### Scenario: Host izinsiz (geliştirme checkout'u)
- WHEN native çağrı "Access to the specified native messaging host is forbidden." hatasıyla düşer
- THEN SW `host_forbidden` döner; popup "Güncelleyici bu kurulum için değil" gösterir, düğme yoktur, önbelleğe yazılmaz

#### Scenario: Diğer denetim hatası
- WHEN host `{ok:false, error:"network"}` döner
- THEN popup "Sürüm 0.8.0 · Denetlenemedi: GitHub'a ulaşılamadı (network)" gösterir; hata önbelleğe yazılmaz

#### Scenario: Yetkisiz gönderen
- WHEN `UPDATE_CHECK` ya da `UPDATE_INSTALL`, URL'si eklenti kökünde olmayan bir gönderenden (content script:
  `sender.url` = youtube.com sayfası) gelir
- THEN SW host'u çağırmaz ve `{ok:false, error:"forbidden_sender"}` döner

### Requirement: REQ-2 Güncelleme ve yeniden yükleme
The system SHALL "Güncelle"ye tıklanınca isteği service worker'a iletmek; service worker host'a `update`'i
`chrome.runtime.connectNative` portu üzerinden gönderip (tek istek, tek cevap, sonra `disconnect`) `ok: true` cevabında
`yqs_update_check`'i silip `chrome.runtime.reload()` çağırmak. Host, stdout kapansa bile başladığı swap'ı bitirir.

#### Scenario: Başarılı
- WHEN kurulu 0.7.99, `latest` v0.8.0 ve kullanıcı "Güncelle"ye tıklar
- THEN kurulum dizinindeki `manifest.json` sürümü 0.8.0 olur ve eklenti yeniden yüklenir; elle adım yoktur

#### Scenario: Popup kapansa da biter
- WHEN kullanıcı "Güncelle"den hemen sonra popup'ı kapatır
- THEN açık `connectNative` portu SW'yi canlı tutar (Chrome 105+), güncelleme tamamlanır ve eklenti yeniden yüklenir
  (E2E'de denenir)

#### Scenario: Hata
- WHEN host `ok: false` döner (ör. `digest_mismatch`)
- THEN eklenti yeniden yüklenmez, popup hata kodunu Türkçe metinle gösterir, kurulu dosyalar değişmez

### Requirement: REQ-3 Host doğrulaması
The system SHALL host'ta yalnız sabit depo `tahircengiz/youtubeQS`'un `releases/latest` kaydını kabul etmek ve kurmadan
önce [contracts/native-host.md](contracts/native-host.md) §Doğrulama adımlarının hepsini geçirmek.

#### Scenario: Digest uyuşmazlığı
- WHEN indirilen zip'in sha256'sı asset `digest` alanıyla eşleşmez
- THEN host `digest_mismatch` döner, `current/` dokunulmadan kalır

#### Scenario: Zip-slip
- WHEN zip içinde `../x`, mutlak yol, ters bölü, NUL/kontrol karakteri, symlink ya da başka özel girdi, NFC + casefold
  sonrası çift ad ya da 2.000'den fazla girdi vardır
- THEN host `bad_zip` döner, hiçbir dosya `staging/` dışına ve `current/` altına yazılmaz

#### Scenario: Zip bombası
- WHEN girdilerin gerçekte açılan baytı (bildirilen `file_size` değil) 50 MB'ı aşar
- THEN host açmayı keser, `too_large` döner, `current/` değişmez

#### Scenario: Sürüm eşleşmesi
- WHEN etiket v0.9.0 ama zip'teki `manifest.json` sürümü 0.8.9
- THEN host `version_mismatch` döner

#### Scenario: İzin artışı
- WHEN yeni sürümün manifest'i `permissions`, `optional_permissions`, `host_permissions`, `optional_host_permissions`
  ya da `content_scripts[].matches` kümesine kurulu sürümde olmayan bir değer ekler, ya da `externally_connectable`,
  `web_accessible_resources`, `content_security_policy`, `key` alanlarından birini değiştirir
- THEN host `permission_change` döner, `current/` değişmez; popup "Bu sürüm yeni izin istiyor; kurulum betiğiyle kur
  (permission_change)" gösterir; `install.sh --from` izin farkını basar ve onay sorar (K55)

#### Scenario: Yanlış origin
- WHEN host `argv[1]` olarak izinli origin dışında bir değerle başlatılır
- THEN host `forbidden_origin` döner, ağa çıkmaz (K56)

#### Scenario: Yeni değil
- WHEN `latest` kurulu sürümden yeni değil
- THEN `update` `not_newer` döner, dosya değişmez

### Requirement: REQ-4 Atomik değişim ve kurtarma
The system SHALL yeni sürümü `staging/` altına açıp doğruladıktan sonra `current/` → `previous/`, `staging/` →
`current/` adlandırmasıyla değiştirmek; her komut önce kilidi almayı denemek ve yalnız kilit elindeyken, `current/` yok
ve `previous/` varsa onu geri almak.

#### Scenario: Yarıda kesilme
- WHEN host iki rename arasında öldürülür (`current/` yok, `previous/` var)
- THEN bir sonraki `check` ya da `update` önce `previous/` → `current/` yapar ve normal devam eder

#### Scenario: Eşzamanlı istek
- WHEN ikinci bir `update` ilk sürerken gelir
- THEN ikinci `busy` döner

#### Scenario: Swap sırasında denetim
- WHEN `update` iki rename arasındayken (`current/` yok) bir `check` gelir
- THEN `check` kilidi alamaz, kurtarma yapmaz, dosyalara dokunmaz ve `busy` döner; `update` swap'ı bozulmadan bitirir

### Requirement: REQ-5 Tam yedek (v2)
The system SHALL options "Yedekleme & Restore" dışa aktarımına ayarlar, kanal listeleri, skor itirazları ve kazanılan
süre istatistiğini [contracts/backup-format.md](contracts/backup-format.md) v2 biçiminde yazmak; içe aktarımda v1 ve v2'yi
kabul etmek.

#### Scenario: Dışa → içe
- WHEN eski kurulumda dışa aktarılan v2 dosya yeni (boş) kurulumda içe aktarılır
- THEN `getSettings()`, `getChannelLists()`, `yqs_score_reports` (zaman damgaları dahil), `yqs_time_saved` eski
  kurulumla aynı değerleri verir (süre istatistiğinde `byMonth` en çok 24 ay)

#### Scenario: v1 dosya
- WHEN v0.8.0'ın ürettiği v1 dosya içe aktarılır
- THEN bugünkü davranış korunur (yalnız fark: uygulamadan önce `confirm()`): ayarlar ve `settings` içindeki kanal
  listeleri yüklenir; itirazlar ve süre istatistiği değişmez

#### Scenario: Kötü niyetli dosya
- WHEN dosya 20 MB'tan büyüktür ya da `channelLists` içinde `__proto__` / bilinmeyen anahtar vardır
- THEN 20 MB üstü okunmadan reddedilir; bilinmeyen anahtarlar yok sayılır, `Object.prototype` değişmez

#### Scenario: API key
- WHEN "API anahtarını dahil et" işaretsiz dışa aktarılır
- THEN dosyada `apiKey` yoktur ve içe aktarım mevcut anahtarı silmez
- AND dosyada mevcut anahtardan farklı bir `apiKey` varsa `confirm()` metni bunu ayrıca söyler

## 5. Architecture

Ayrıntı ve akış çizimi: [design.md](design.md). Özet: popup → (runtime message) → service worker → (native messaging:
`check` için `sendNativeMessage`, `update` için `connectNative`) → `com.youtubeqs.updater` (Python) → GitHub API (HTTPS)
→ `staging/` → swap → SW `chrome.runtime.reload()`. Native çağrıyı popup değil SW yapar (K45), böylece popup kapansa da
iş biter.
Design system: popup'ın mevcut CSS değişkenleri (`extension/src/popup/popup.html` `--accent` vb.) ve
`extension/src/shared/themes.js`; yeni bileşen yok, sürüm satırı mevcut `.status` satır desenini kullanır.

## 6. Interface contracts

| Arayüz | Yer | Sözleşme |
|---|---|---|
| Native host protokolü | `com.youtubeqs.updater` | [contracts/native-host.md](contracts/native-host.md) |
| Popup → SW | `chrome.runtime.sendMessage` | `{type: MESSAGES.UPDATE_CHECK}` → `{ok:true, ...UpdateState}` ya da `{ok:false, error}`; `{type: MESSAGES.UPDATE_INSTALL}` → `{ok:false, error}` (başarıda cevap yerine reload) |
| `error` kodları | SW | host kodları ([native-host](contracts/native-host.md)) + `host_missing`, `host_forbidden`, `forbidden_sender`; Chrome'un eşlenmeyen native messaging hatası (ör. host çöktü) `native_error`; host cevabı `{ok:false, error:<string>}` ya da beklenen başarı biçiminde değilse `bad_response`; SW'nin kendi beklenmeyen hatası `internal` |
| Gönderen kuralı | SW | yalnız `sender.id === chrome.runtime.id` ve `sender.url` `chrome.runtime.getURL("")` ile başlıyorsa (K57) |
| `UpdateState` | `storage.local.yqs_update_check` | `{checkedAt: ms, installed: "x.y.z", latest: "x.y.z", newer: bool}`; yalnız `ok:true` saklanır |
| Yedek dosyası | options dışa/içe aktarma | [contracts/backup-format.md](contracts/backup-format.md) |

## 7. Data model and migration

- Yeni anahtar: `storage.local.yqs_update_check` (önbellek; yedeğe girmez).
- ID göçü (tek seferlik, elle): eski ID `odhgnbkgpcaklmfofffgnlnmckkgndel` (checkout yolu) → yeni ID (kurulum dizini
  yolundan türev; `install.sh` hesaplar ve basar, lead Chrome'da doğrular). Veri taşıma = REQ-5 tam yedek.
- Eski kurulumun verisi silinmez; geliştirme eklentisi olarak kalır (kapatılır, kaldırılmaz).

## 8. Security and privacy

**Varlıklar:** Mac kullanıcı hesabında kod çalıştırma (host + eklenti kodu), eklenti verisi (API key dahil).
**Saldırgan / yüzey:**
1. Kötü niyetli web sayfası / ele geçirilmiş youtube.com renderer'ı → content script `connectNative` çağıramaz; SW'ye
   `UPDATE_*` mesajı atabilir, bu yüzden SW gönderen kuralını uygular (yalnız eklenti sayfaları, §6, K57).
   `allowed_origins` yalnız yeni ID (K44). SW her başlangıçta (ve `runtime.onStartup`'ta) `storage.local`'ı
   `TRUSTED_CONTEXTS` yapar: content script `storage.local`'a doğrudan okuyup yazamaz (ör. `yqs_update_check`); itiraz,
   süre istatistiği ve önbellek yazımları yalnız SW mesajlarıyla, temizlenmiş girdiyle ve sabit anahtarlara olur.
   Watch paneli kaydı SW'den `SCORE_REPORT_GET` ile okur. Kısıt SW uykuya geçince sürer (Chrome 159'da ölçüldü); tarayıcı yeniden başlarken SW
   çalışana kadar geçen kısa pencere doğrulanmadı.
2. Ele geçirilmiş eklenti sayfası (XSS) → host parametre almaz (`cmd` dışında alan yok sayılır); yapabileceği en kötü şey
   sabit depodaki son release'i kurmaktır.
3. GitHub hesabı/release ele geçirilmesi → kötü zip kurulabilir (tedarik zinciri). Önlem: yalnız sahibin release'i,
   TLS, `digest`, sürüm eşleşmesi; imza kapsam dışı (K46, risk §12).
4. Ağda araya girme → TLS doğrulaması kapatılamaz; indirme yönlendirmesi yalnız `github.com`,
   `objects.githubusercontent.com`, `release-assets.githubusercontent.com` (K47).
5. Kötü zip → zip-slip, symlink, çift ad, girdi sayısı, gerçek açılan bayt sınırı; elle, girdi girdi açma
   (`extractall` yok), `realpath` ile `staging/` içinde kalma denetimi, dosyalar 0644 / dizinler 0755 (REQ-3,
   [native-host](contracts/native-host.md) §Doğrulama 8).
6. Kötü yedek dosyası (içe aktarma) → boyut sınırı, anahtar allowlist'i (`Object.hasOwn`), mevcut normalizer'lar,
   `textContent` ile gösterim (REQ-5, [backup-format](contracts/backup-format.md)).
**Korumalı yollar 🔐:** `extension/manifest.json` (`nativeMessaging` izni). `delix.json` ve `.github/workflows/**`
değişmez: Python testleri bir Node test sarmalayıcısıyla mevcut `test_command`'a girer (K49).
**🔐 Global güvenlik onay kapısı:** kullanıcı (2026-12-19) host'u yalnız geçici test profiline kurmayı seçti (K58);
günlük Chrome'a kalıcı kurulum bu spec'te yok ve ayrıca onay ister. Onay
`prj_HomeLab/docs/runbooks/guvenlik-onay-kapisi.md` tablosuna yazılır.
**Gizlilik:** host yalnız GitHub API'ye anonim istek atar; kullanıcı verisi göndermez. Log
`<kök>/updater/updater.log` (K60; yalnız zaman, komut, sürümler, hata kodu; cevap gövdesi ve imzalı URL yok;
1 MB'ta döner, bir eski dosya tutulur; K56).
**Host sertleştirme (K56):** shebang `#!/usr/bin/python3 -I` (PYTHONPATH ve user site yok sayılır); `argv[1]` izinli
origin değilse red; `install.sh` kurulum kökünü 0700, `host.py`'yi 0755, host manifest'ini 0644 yapar ve bunlardan biri
ya da `NativeMessagingHosts` dizini grup/herkes tarafından yazılabilirse kurmayı reddeder. Mod bitlerine ek olarak macOS'ta
geçerli kullanıcı dışındaki birine yazma türü bir hak veren `allow` ACL girdisi ve sahibi geçerli kullanıcı olmayan yol
da reddedilir (`deny` girdileri serbest). Host manifest yolu symlink ise yazılmaz; yeni oluşturulan `NativeMessagingHosts`
dizini umask'tan bağımsız 0755 olur.

## 9. Operations

- **Kurulum:** `tools/updater/install.sh [--from <dir|zip>] [--root <dir>] [--profile <chrome-user-data-dir>]`
  (varsayılan: GitHub latest, kök `~/Library/Application Support/youtubeQS`, host manifest Chrome'un kullanıcı
  `NativeMessagingHosts` dizini). `--profile` verilirse host manifest `<profile>/NativeMessagingHosts/`'a yazılır (Chrome
  kullanıcı düzeyi native host dizini = user data dir altında; 2026-12-19 probuyla doğrulandı). Günlük Chrome'a kalıcı
  kurulum ayrı iş ve `/mac-change` (R1) + güvenlik onayı ister.
- **Kaldırma:** `tools/updater/install.sh --uninstall [--root] [--profile]` host manifest'ini ve `updater/` dizinini
  güncelleme kilidi altında siler (popup güncellemesi sürüyorsa `busy` ile reddeder); `extension/` dizinine ve eklenti
  verisine dokunmaz. Yalnız kendi yazdığı dizini siler: `config.json` bu kökü gösteriyorsa ya da dizinde yalnız `.lock`
  kalmışsa (erken başarısız olmuş ilk kurulum); `updater` symlink ise reddeder. Boş `--root`, `--profile` ve `--from` reddedilir.
- **Geri alma (sürüm):** `previous/` → `current/` elle rename + `chrome://extensions` yenile (README'de tek satır).
- **İzleme:** log dosyası; popup hata metni.

## 10. Acceptance criteria (DoD) and test strategy

- Unit (Node `node --test`): sürüm karşılaştırma, önbellek tazeliği, host cevabı ve iki Chrome hata metni → durum
  eşlemesi, gönderen kuralı, yedek v2 oluşturma/ayrıştırma (v1 uyumu, apiKey, `__proto__`, zaman damgası korunumu).
- Unit (Python `unittest`, Node sarmalayıcıyla): doğrulama adımları (digest, zip-slip, symlink, boyut, sürüm
  eşleşmesi, yönlendirme host'u, çift ad, girdi sayısı, gerçek bayt sınırı), swap + kurtarma, kilit, swap sırasında
  `check`, stdout kapalıyken swap'ın bitmesi, protokol çerçeveleme; ağ yerel fixture ile, gerçek GitHub yok.
- E2E (lead, K58; hedef sürüm GitHub'daki gerçek son release, 2026-12-19'da v0.8.0, zip kökünde `manifest.json` ve
  asset `digest` doğrulandı): scratchpad'de geçici Chrome profili (`--user-data-dir`, `--enable-unsafe-extension-debugging`,
  CDP `Extensions.loadUnpacked`); `install.sh --from <dal build'i, sürüm 0.7.99> --root <scratch> --profile <scratch>` →
  popup "v0.8.0 hazır" → Güncelle → popup kapatılır → `chrome://extensions` 0.8.0 gösterir; popup ve
  `chrome://extensions` ekran görüntüleri (K41). Test sonrası profil ve kök silinir; günlük Chrome'a dokunulmaz.
- Göç provası (geçici profilde): checkout eklentisi yüklenip örnek veri girilir, dışa aktarılır → kurulu eklentiye içe
  aktarılır → ayarlar, kanal listesi sayısı, itiraz sayısı aynı.
- `test_command` yeşil, gitleaks temiz, PR'lar açık.

## 11. Wave plan draft

- Dalga 1 (paralel, sözleşmeler sabit, dosyalar ayrık): **T004** `tools/updater/**` + `tools/unit/updater-host.test.mjs`
  (devops, Tier 3) · **T005** `extension/manifest.json`, `service-worker.js`, `shared/constants.js`, `shared/updater.js`,
  `popup/*` + kendi testi (frontend, Tier 3; host yokken popup ve smoke testi hata vermez) · **T006**
  `options/backup.js`, `options/options.js`, gerekirse `options.html` + kendi testi (frontend, Tier 2; `constants.js`'e
  dokunmaz, K53).
- Dalga 2: **T007** (lead, kod değil) geçici profilde E2E ve göç provası, ekran görüntüleri, README bölümü.

## 12. Risks

- [Orta] Release/hesap ele geçirilirse mevcut izinler içinde kötü kod kurulabilir; önlem: kurulum yalnız kullanıcı
  tıklayınca, izin artışı reddi (K55), GitHub 2FA (kullanıcıda), imza ileride.
- [Orta] Chrome unpacked ID'yi gerçek yoldan (symlink çözülmüş) türetir; önlem: `current/` gerçek dizin, symlink yok (K43).
- [Düşük] Xcode Python'unun TLS güven deposu; önlem: implementasyonda doğrula, gerekirse sabit argümanlı `/usr/bin/curl` (K48).
- [Orta] Chrome, Developer mode kapalıyken yeniden yüklenen unpacked eklentiyi devre dışı bırakır (`disable_reasons` 1<<24, E2E'de görüldü); önlem: README'de şart, günlük Chrome'da mod açık (K61).
- [Düşük] Geliştirme ve kurulu eklenti aynı anda açıkken badge'ler ikilenir; önlem: README'de "geliştirme eklentisini kapat".

## 13. Open questions

- (Kapandı, v0.9.2: kodda T004'ten beri vardı, [native-host](contracts/native-host.md) §3/§5/§6 artık yazıyor; curl yedeği hiç eklenmedi) (P2, security review) İndirme sertleştirmesi: API cevabını 1 MB ile sınırlamak; asset'i akışla, `size` alanına
  güvenmeden 10 MB'ta kesmek; `browser_download_url`'i `https://github.com/tahircengiz/youtubeQS/releases/download/<tag>/<ad>`
  kalıbına sabitlemek; yönlendirmeyi bağlanmadan önce özel handler ile en çok 5 adım denetlemek; curl yedeğinde `-L` yerine
  `--proto =https --max-redirs 0` ile elle izlemek; log'a URL'yi query'siz yazmak. T004 implementer'ı ucuz olanları
  benimseyebilir; review bunlar için bloklamaz.

## 14. Decisions

- K39 (kullanıcı, geri alınır): Göç için tam yedek: ayarlar + kanal listeleri + skor itirazları + süre istatistiği; önbellek ve kota hariç.
- K40 (kullanıcı, geri alınır): Denetim popup açılışında, 6 saat önbellekli; düğme yalnız yeni sürüm varsa.
- K41 (kullanıcı, geri alınır): E2E "sonraki sürüm" = sahte düşük yerel sürüm (0.7.99 → gerçek v0.8.0); GitHub'a yayın yok.
- K42 (kullanıcı, geri alınır): Manifest `key` yok; ID kurulum dizini yolundan türer.
- K43 (lead, geri alınır): Varsayılan kurulum kökü `~/Library/Application Support/youtubeQS/` → `extension/current` (Chrome'un yüklediği), `extension/previous`, `extension/staging`, `updater/host.py`; symlink yok. Kök `--root` ile değişebilir (K58).
- K44 (lead, geri alınır): Host adı `com.youtubeqs.updater`; `allowed_origins` yalnız yeni ID; host manifest `~/Library/Application Support/Google/Chrome/NativeMessagingHosts/`.
- K45 (lead, geri alınır): Native çağrıyı service worker yapar; `check` için `sendNativeMessage`, `update` için `connectNative` (port SW'yi canlı tutar, architect review); popup yalnız mesaj atar.
- K46 (lead, geri alınır): Güven modeli TLS + asset `digest` (sha256) + etiket ↔ manifest sürüm eşleşmesi; imza kapsam dışı.
- K47 (lead, geri alınır): Host'ta sabitler: depo, asset adı kalıbı `youtubeQS-v<semver>.zip`, izinli indirme host'ları, zip ≤ 10 MB, açılmış ≤ 50 MB; parametre yok, test için yalnız modül düzeyinde enjekte edilebilir.
- K48 (lead, geri alınır): Host Python 3 stdlib, `/usr/bin/python3` shebang; TLS urllib ile, Xcode Python sistem güven deposunu kullanmıyorsa `/usr/bin/curl` (sabit argüman, `-k` yok).
- K49 (lead, geri alınır): Python testleri `tools/unit/updater-host.test.mjs` sarmalayıcısıyla mevcut `test_command` ve CI'da koşar; korumalı `delix.json`/CI değişmez. Bedel: test çıktısı iki katman (DX biraz düşer, protected path değişikliği yok).
- K50 (lead, geri alınır): `check` kurulu sürümü host'ta `current/manifest.json`'dan okur, eklentinin bildirdiğine güvenmez.
- K51 (lead, geri alınır): Yedek v2 içe aktarımı dosyada olan her bölümü değiştirir (birleştirmez); onay iletişim kutusu sorar.
- K52 (lead, geri alınır): Native hata metinleri popup'ta Türkçe, kod adı parantez içinde (ör. "İndirilen dosya doğrulanamadı (digest_mismatch)").
- K53 (lead, geri alınır): İçe aktarım `storage.local`'a (itirazlar, süre istatistiği) options sayfasından doğrudan yazar; SW kuyruğu atlanır. Bedel: içe aktarma anında SW aynı anahtara yazarsa son yazan kazanır (tek seferlik göçte kabul); kazanç: T006, T005'in dosyalarına dokunmaz.
- K54 (lead, geri alınır): Kilit kurtarmadan önce alınır; `check` kilidi alamazsa salt okur ve `busy` döner (iki review'ın ortak P1'i).
- K55 (kullanıcı, geri alınır): Güncelleyici izin artışı ya da güvenlikle ilgili manifest alanı değişikliği olan sürümü kurmaz (`permission_change`); o sürüm `install.sh --from` ile, izin farkı gösterilip onaylanarak kurulur (security review P1 add).
- K56 (kullanıcı, geri alınır): Host sertleştirmesi: `python3 -I`, `argv[1]` origin denetimi, dosya izinleri ve reddetme kuralı, log içeriği ve dönüşü (security review P2 add).
- K57 (lead, geri alınır): Gönderen kuralı `sender.url` eklenti kökünde olmalı; `!sender.tab` şartı yok (content script'i URL zaten dışlar; popup sekmede açılınca da çalışır, E2E bunu kullanabilir).
- K58 (kullanıcı, geri alınır): Host bu spec'te yalnız geçici test profiline kurulur; günlük Chrome'a ve kalıcı Mac ayarına dokunulmaz. `install.sh` `--root` ve `--profile` alır; host kökü ve izinli origin'i kurulumda `updater/config.json`'a yazılır, host bunu kendi dizininden okur (ortam/argv'den değil). Günlük Chrome kurulumu ayrı karar.
- K59 (kullanıcı, geri alınır): Saklanan `installed` çalışan eklentinin sürümünden farklıysa önbellek bayat sayılır (architect job B P2 add).
- K60 (lead, geri alınır): Host log'u `~/Library/Logs` yerine host'un yanında, `<kök>/updater/updater.log`; test kurulumu kök dışında iz bırakmaz (E2E bulgusu).
- K61 (lead, geri alınır): Tek tıkla güncelleme Chrome'da Developer mode açıkken çalışır; kapalıyken reload sonrası eklenti devre dışı kalır. README'de şart olarak yazılır, kodda önlem yok.
