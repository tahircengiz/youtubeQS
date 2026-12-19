# delix metrikleri

## Spec: "Skor yanlış" işaretleme (2026-12-19)

| Kart | Rol | Tier | Tur (fix) | Implementer maliyeti | Süre | Turn | PR | Merge |
|---|---|---|---|---|---|---|---|---|
| T001 | backend | 2 | 0 | $1,30 | 3 dk 0 sn | 22 | #32 | `82f47f2` |
| T002 | frontend | 2 | 0 | $2,18 | 5 dk 38 sn | 38 | #33 | `ed4a151` |
| T003 | ui-ux | 2 | 0 | $2,21 | 5 dk 14 sn | 53 | #34 | `85e4963` |
| **Toplam** | | | **0** | **$5,69** | **13 dk 52 sn** | 113 | | |

- Maliyet ve süre: `run_card.py` `result:` satırları (`cost_usd`, `duration_ms`, `turns`). Yalnız implementer `-p` oturumları.
- Lead oturumu ve subagent'lar (scout, architect ×3, qa ×3, security ×3): maliyet ölçülmedi.
- Cache isabeti: ölçülmedi.
- Gate sayısı: 4 (gate 1 spec onayı ×1, gate 2 merge ×3); 🔐 yok.
- Kullanıcı girdisi: 10 seçmeli soru cevabı (iş seçimi 1, grill 4, gate 1 1, dalga 2 başlatma 1, merge 3) ve
  4 yazılı mesaj (öneri kabulü, trust + push + dalga 1, eklenti yeniden yükleme, options elle kontrolü).
  Gate dışı müdahale: 14 − 4 = 10, kart başına 3,3 (hedef ≤ 5). Kaynak: oturum transcript'i, sayım betikle.
- Tek oturum karşılaştırma tabanı: yok (ölçülmedi).

## Spec: Tek tıkla güncelleme (2026-12-19)

| Kart | Rol | Tier | Tur (fix) | Implementer maliyeti | Süre | PR | Merge |
|---|---|---|---|---|---|---|---|
| T004 | devops | 3 🔐 | 1 | ölçülmedi | ölçülmedi | #43 | `8da1bb3` |
| T005 | frontend | 3 🔐 | 0 | ölçülmedi | ölçülmedi | #44 | `1adf2fb` |
| T006 | frontend | 2 | 0 | ölçülmedi | ölçülmedi | #45 | `6b8ad29` |
| **Toplam** | | | **1** | ölçülmedi | ölçülmedi | | |

- Kartlar kullanıcı isteğiyle lead oturumunda uygulandı ("T004 ve T005'i sen bu oturumda yap", "T006'yı da");
  `run_card.py` kullanılmadı, kart başına maliyet ve süre ayrışmıyor: ölçülmedi.
- Lead oturumu: transcript ilk/son zaman damgası 14:29Z–15:35Z (gate 2 kayıt push'una kadar), 1 compaction.
  Maliyet ve cache isabeti: ölçülmedi.
- Subagent'lar: architect (spec review, job B, drift), security (spec), qa ×4, security ×4 (round 1 ×3, round 2 ×1).
- Fix turu: T004 round 1'de 1 Medium güvenlik bulgusu (K55 izin denetimi sayılı alanlarla sınırlı), varsayılan retle düzeltildi.
- Gate sayısı: 6 (gate 1 ×1, 🔐 ×2: kurulum yeri ve merge güvenlik onayı, gate 2 merge ×3).
- Kullanıcı girdisi: 10 `AskUserQuestion` çağrısında 18 cevap (grill 4, spec add 3, imza 1, kurulum yeri 1,
  gate 1 1, push 4, güvenlik 1, merge 3; push+PR tek soru) ve ilk istek dışında 2 yazılı mesaj ("T004 ve T005'i sen
  bu oturumda yap", "T006'yı da"). Gate dışı müdahale: 20 − 6 = 14, kart başına 4,7 (hedef ≤ 5). Kaynak: oturum
  transcript'i, sayım betikle.
- Tek oturum karşılaştırma tabanı: yok (ölçülmedi).
