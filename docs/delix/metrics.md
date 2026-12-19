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
