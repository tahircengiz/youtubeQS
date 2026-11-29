import { describe, test } from "node:test";
import assert from "node:assert/strict";

import { analyzeClickbait, clickbaitPenalty } from "../../extension/src/background/clickbait-detector.js";

function run(title, tags) {
  return analyzeClickbait({ title, tags });
}

function codes(result) {
  return result.flags.map((f) => f.code);
}

describe("analyzeClickbait: neutral input", () => {
  test("plain title scores 0", () => {
    const r = run("How to replace a bicycle chain");
    assert.deepEqual(r, { score: 0, tier: "low", flags: [] });
  });

  test("plain neutral Turkish titles with 'olay' or standalone 'asla' score 0", () => {
    assert.deepEqual(run("Tarihteki Büyük Olay: 1923"), { score: 0, tier: "low", flags: [] });
    assert.deepEqual(run("Asla Vazgeçme - Belgesel"), { score: 0, tier: "low", flags: [] });
    // Negative imperative "Asla izleme" still matches.
    assert.deepEqual(codes(run("Asla izleme bu videoyu")), ["PHRASE_NEGATIF_IMPERATIF"]);
  });

  test("missing video or title is safe", () => {
    assert.deepEqual(analyzeClickbait(null), { score: 0, tier: "low", flags: [] });
    assert.deepEqual(analyzeClickbait({}), { score: 0, tier: "low", flags: [] });
  });
});

describe("analyzeClickbait: English phrases", () => {
  test("curiosity gap + tease", () => {
    const r = run("You won't believe what happened next");
    assert.deepEqual(codes(r), ["PHRASE_CURIOSITY_GAP", "PHRASE_TEASE"]);
    assert.equal(r.score, 22 + 18);
    assert.equal(r.tier, "medium");
  });

  test("curly apostrophe also matches", () => {
    assert.equal(run("You won’t believe this").score, 22);
  });

  test("conspiracy phrasing", () => {
    const r = run("Doctors hate this one trick");
    assert.equal(r.score, 25);
    assert.equal(r.tier, "medium");
    assert.match(r.flags[0].note, /komplo söylem/);
  });

  test("hype word", () => {
    assert.equal(run("An insane drive through the Alps").score, 15);
  });

  // `\b` after "blow" never matched before "ing" or "n".
  for (const title of ["A mind-blowing trick", "Mind blowing physics", "mindblowing", "I was mind blown"]) {
    test(`mind-blow family: "${title}"`, () => {
      const r = run(title);
      assert.deepEqual(codes(r), ["PHRASE_ABARTI"]);
      assert.equal(r.score, 15);
    });
  }
});

describe("analyzeClickbait: Turkish phrases", () => {
  const cases = [
    ["inanmayacaksınız ama doğru", 22, "curiosity-gap"],
    ["aklınız duracak bir yöntem", 20, "şok söylemi"],
    ["Bunu biliyor muydunuz", 12, "tease"],
    ["Gerçek ortaya çıktı", 22, "sır/gerçek tease"],
    ["Sakın izleme gece yarısı", 15, "negatif imperatif"],
    ["efsane bir maç özeti", 10, "abartı"],
    ["Kimsenin söylemediği yöntem", 22, "komplo söylem"],
    ["Bunu izle ve karar ver", 15, "imperatif"],
  ];
  for (const [title, expected, label] of cases) {
    test(`${label}: "${title}"`, () => {
      const r = run(title);
      assert.equal(r.score, expected);
      assert.equal(r.flags.length, 1);
      assert.ok(r.flags[0].note.includes(label), r.flags[0].note);
    });
  }
});

// `\b` only knows ASCII word characters, and "İ" does not case-fold to "i",
// so these used to score 0.
describe("analyzeClickbait: Turkish letters at word edges", () => {
  const cases = [
    ["Şok eden görüntüler", 20, "şok söylemi"],
    ["şaşkına döndüren karar", 20, "şok söylemi"],
    ["Müthiş bir gün", 10, "abartı"],
    ["İnanılmaz bir gün", 10, "abartı"],
    ["Kimse anlatmamış", 22, "komplo söylem"],
    ["Sakladıkları belgeler", 22, "komplo söylem"],
    ["İnanmayacaksınız ama doğru", 22, "curiosity-gap"],
    ["Bunu İzle ve karar ver", 15, "imperatif"],
  ];
  for (const [title, expected, label] of cases) {
    test(`${label}: "${title}"`, () => {
      const r = run(title);
      assert.equal(r.score, expected);
      assert.equal(r.flags.length, 1);
      assert.ok(r.flags[0].note.includes(label), r.flags[0].note);
    });
  }

  test("Turkish all-caps with İ", () => {
    // 22 phrase + 22 caps
    assert.equal(run("İNANMAYACAKSINIZ").score, 44);
    assert.deepEqual(codes(run("[GİZLİ] belgeler")), ["BRACKETED_TEASE"]);
  });

  test("a keyword inside a longer word still does not match", () => {
    assert.equal(run("olaylar ve gelişmeler").score, 0);
    assert.equal(run("efsaneler kitabı").score, 0);
  });
});

// Turkish letters used to turn into "_" (PHRASE__OK_S_YLEMI).
describe("analyzeClickbait: phrase flag codes", () => {
  const cases = [
    ["Şok eden görüntüler", "PHRASE_SOK_SOYLEMI"],
    ["Gerçek ortaya çıktı", "PHRASE_SIR_GERCEK_TEASE"],
    ["Kimse anlatmamış", "PHRASE_KOMPLO_SOYLEM"],
    ["Sakın izleme gece yarısı", "PHRASE_NEGATIF_IMPERATIF"],
    ["efsane bir maç özeti", "PHRASE_ABARTI"],
    ["Bunu biliyor muydunuz", "PHRASE_TEASE"],
    ["inanmayacaksınız ama doğru", "PHRASE_CURIOSITY_GAP"],
    ["Bunu izle ve karar ver", "PHRASE_IMPERATIF"],
  ];
  for (const [title, code] of cases) {
    test(`"${title}" -> ${code}`, () => {
      assert.deepEqual(codes(run(title)), [code]);
    });
  }

  test("an English and a Turkish phrase with the same label share one code", () => {
    assert.deepEqual(codes(run("Doctors hate this")), codes(run("Kimse anlatmamış")));
  });
});

describe("analyzeClickbait: caps ratio", () => {
  test(">= 70% capitals is heavy (+22)", () => {
    const r = run("THIS IS AN AMAZING VIDEO");
    assert.deepEqual(codes(r), ["ALL_CAPS_HEAVY"]);
    assert.equal(r.score, 22);
  });

  test("45-70% capitals is moderate (+12)", () => {
    // 10 upper of 21 letters = 48%
    const r = run("HUGE UPDATE for my garden");
    assert.deepEqual(codes(r), ["ALL_CAPS_MOD"]);
    assert.equal(r.score, 12);
  });

  test("Turkish capitals count as capitals", () => {
    assert.deepEqual(codes(run("ÇOK GÜZEL ŞEHİR TURU")), ["ALL_CAPS_HEAVY"]);
  });

  test("fewer than 10 letters is ignored", () => {
    assert.deepEqual(codes(run("WOW OMG")), []);
  });
});

describe("analyzeClickbait: punctuation, emoji, list, brackets, length", () => {
  test("?! or repeated !? adds 10", () => {
    assert.deepEqual(codes(run("Is this real?!")), ["EXCESS_PUNCT"]);
    assert.deepEqual(codes(run("Is this real?")), []);
  });

  test("3 emoji adds 8, 4 or more adds 15, 2 adds nothing", () => {
    assert.deepEqual(codes(run("Road trip 🚗🔥")), []);
    const three = run("Road trip 🚗🔥✅");
    assert.deepEqual(codes(three), ["EMOJI_MANY"]);
    assert.equal(three.score, 8);
    const four = run("Road trip 🚗🔥✅🎉");
    assert.deepEqual(codes(four), ["EMOJI_FLOOD"]);
    assert.equal(four.score, 15);
  });

  test("list opener adds 6", () => {
    assert.deepEqual(codes(run("10 things to pack for a hike")), ["LIST_OPENER"]);
    assert.deepEqual(codes(run("Top 5 ways to save on rent")), ["LIST_OPENER"]);
    assert.deepEqual(codes(run("7 yol ile daha iyi uyku")), ["LIST_OPENER"]);
  });

  test("Turkish list opener in singular and plural", () => {
    for (const title of ["10 şey bilmeniz gereken", "10 Şey", "5 neden bu telefonu seçtim", "3 nedenleri belli", "7 şeyler var"]) {
      assert.deepEqual(codes(run(title)), ["LIST_OPENER"], title);
    }
  });

  test("bracketed tease adds 12", () => {
    assert.deepEqual(codes(run("[Son dakika] deprem açıklaması")), ["BRACKETED_TEASE"]);
    // "must watch" is also an imperative phrase, so both fire.
    const both = run("[MUST WATCH] new phone review");
    assert.deepEqual(codes(both), ["PHRASE_IMPERATIF", "BRACKETED_TEASE"]);
    assert.equal(both.score, 10 + 12);
  });

  test("title over 100 characters adds 5", () => {
    assert.deepEqual(codes(run("a".repeat(100))), []);
    assert.deepEqual(codes(run("a".repeat(101))), ["TITLE_LONG"]);
  });
});

describe("analyzeClickbait: tags", () => {
  const title = "Morning yoga routine for beginners";

  test("tag-title relevance below 15% (with >=8 tags) adds 10", () => {
    const r = run(title, ["trump", "election", "ufo", "bitcoin", "crypto", "aliens", "tesla", "stocks"]);
    assert.deepEqual(codes(r), ["TAG_OFFTOPIC"]);
    assert.equal(r.score, 10);
  });

  test("relevance 15-30% (with >=8 tags) adds 5", () => {
    // 2 of 8 tags share a word with the title (25%)
    const r = run(title, ["yoga", "morning", "ufo", "bitcoin", "crypto", "aliens", "tesla", "stocks"]);
    assert.deepEqual(codes(r), ["TAG_LOW_RELEVANCE"]);
    assert.equal(r.score, 5);
  });

  test("related tags add nothing", () => {
    const r = run(title, ["yoga", "morning yoga", "beginners yoga", "stretching", "routine", "wellness", "fitness", "health"]);
    assert.deepEqual(codes(r), []);
  });

  test("fewer than 8 tags skips the relevance check", () => {
    assert.deepEqual(codes(run(title, ["trump", "ufo", "bitcoin", "crypto", "news", "general"])), []);
  });

  test("20 tags adds 5, 30 tags adds 10", () => {
    const tags = (n) => Array.from({ length: n }, (_, i) => `yoga ${i}`);
    assert.deepEqual(codes(run(title, tags(19))), []);
    assert.deepEqual(codes(run(title, tags(20))), ["TAG_MANY"]);
    assert.deepEqual(codes(run(title, tags(30))), ["TAG_SPAM"]);
  });
});

describe("analyzeClickbait: tiers and cap", () => {
  test("25 is medium, 24 and below is low", () => {
    assert.equal(run("Doctors hate this").tier, "medium");
    assert.equal(run("You won't believe this").tier, "low");
  });

  test("50 is high", () => {
    const r = run("You won't believe what happened next!!");
    assert.equal(r.score, 22 + 18 + 10);
    assert.equal(r.tier, "high");
  });

  test("score is capped at 100", () => {
    const r = run("DOCTORS HATE THIS: YOU WON'T BELIEVE THE TRUTH ABOUT IT, SHOCKING!!! 🔥🔥🔥🔥");
    // 25 + 22 + 15 + 22 caps + 10 punct + 15 emoji = 109
    assert.equal(r.score, 100);
    assert.equal(r.tier, "high");
  });
});

describe("clickbaitPenalty", () => {
  test("matches the score-calculator penalty table", () => {
    assert.equal(clickbaitPenalty({ tier: "high" }), 15);
    assert.equal(clickbaitPenalty({ tier: "medium" }), 7);
    assert.equal(clickbaitPenalty({ tier: "low" }), 0);
    assert.equal(clickbaitPenalty(null), 0);
  });
});
