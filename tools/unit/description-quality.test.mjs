import { describe, test } from "node:test";
import assert from "node:assert/strict";

import {
  analyzeDescription,
  computeDescriptionQualityScore,
} from "../../extension/src/background/description-quality.js";

describe("analyzeDescription", () => {
  test("empty or non-string description has no stats", () => {
    for (const input of ["", null, undefined, 123]) {
      assert.deepEqual(analyzeDescription(input), { hasDescription: false }, String(input));
    }
  });

  test("English description with chapters, links, sponsor and CTA", () => {
    const text = [
      "Full walkthrough of the build.",
      "",
      "0:00 Intro",
      "1:23 Wiring",
      "10:45 Testing",
      "1:02:03 Wrap-up",
      "",
      "Parts: https://example.com/parts and https://example.org/kit",
      "Use code BUILD10 at checkout. This video is sponsored by Acme.",
      "Subscribe and hit the bell!",
      "#diy #electronics #sağlık",
    ].join("\n");
    assert.deepEqual(analyzeDescription(text), {
      hasDescription: true,
      length: text.length,
      urlCount: 2,
      hashtagCount: 3,
      chapterCount: 4,
      sponsorMentions: 2,
      ctaMentions: 2,
    });
  });

  test("Turkish CTA and sponsor phrases", () => {
    const text = "Kanala abone olmayı ve beğenmeyi unutmayın! Takip edin. "
      + "indirim kodu: YAZ20, ortaklık linki aşağıda.";
    const r = analyzeDescription(text);
    // "kanala abone", "beğenmeyi unutmayın", "takip edin"
    assert.equal(r.ctaMentions, 3);
    // "indirim kodu", "ortaklık linki"
    assert.equal(r.sponsorMentions, 2);
  });

  // /i does not fold "İ" to "i", with or without /u, so capitalized and
  // all-caps Turkish sponsor phrases were missed.
  test("Turkish sponsor phrases with İ, capitalized or all caps", () => {
    for (const text of [
      "indirim kodu: YAZ20",
      "İndirim kodu: YAZ20",
      "İNDİRİM KODU: YAZ20",
      "ORTAKLIK LİNKİ aşağıda",
      "DESTEKÇİ olun",
    ]) {
      assert.equal(analyzeDescription(text).sponsorMentions, 1, text);
    }
  });

  test("Turkish CTA phrases with İ, capitalized or all caps", () => {
    for (const text of [
      "takip edin",
      "TAKİP EDİN",
      "BEĞENMEYİ UNUTMAYIN",
      "BEĞENİP PAYLAŞIN",
    ]) {
      assert.equal(analyzeDescription(text).ctaMentions, 1, text);
    }
  });

  test("each pattern counts once, however often it appears", () => {
    const r = analyzeDescription("subscribe subscribe subscribe");
    assert.equal(r.ctaMentions, 1);
  });

  test("a single timestamp line is not a chapter list", () => {
    assert.equal(analyzeDescription("0:00 start\nthanks for watching").chapterCount, 0);
  });

  test("timestamps must start the line", () => {
    assert.equal(analyzeDescription("see 1:23 and\nalso 4:56").chapterCount, 0);
  });
});

describe("computeDescriptionQualityScore", () => {
  // length 400 -> 85, no chapters -> 50: 85 * 0.45 + 50 * 0.55 = 65.75
  const base = Object.freeze({
    hasDescription: true,
    length: 400,
    chapterCount: 0,
    urlCount: 0,
    hashtagCount: 0,
    sponsorMentions: 0,
    ctaMentions: 0,
  });
  const scoreOf = (overrides) => computeDescriptionQualityScore({ ...base, ...overrides }).score;

  test("no description returns null", () => {
    assert.equal(computeDescriptionQualityScore(null), null);
    assert.equal(computeDescriptionQualityScore({ hasDescription: false }), null);
  });

  test("baseline description", () => {
    assert.deepEqual(computeDescriptionQualityScore(base), {
      score: 66,
      length: 400,
      chapterCount: 0,
      urlCount: 0,
      sponsorMentions: 0,
      ctaMentions: 0,
    });
  });

  test("chapters raise the score", () => {
    assert.equal(scoreOf({ chapterCount: 2 }), 74);
    assert.equal(scoreOf({ chapterCount: 8 }), 89);
  });

  test("link spam: free up to 3, then -10 at 8 and -25 at 15", () => {
    assert.equal(scoreOf({ urlCount: 3 }), 66);
    assert.equal(scoreOf({ urlCount: 8 }), 56);
    assert.equal(scoreOf({ urlCount: 15 }), 41);
  });

  test("well-chaptered descriptions (>=4 chapters) get a 4-URL reference allowance", () => {
    // 4 chapters -> chapterScore 80, length 400 -> lengthScore 85 => base round(85*0.45 + 80*0.55) = 82
    assert.equal(scoreOf({ chapterCount: 4, urlCount: 0 }), 82);
    // 7 URLs - 4 allowance = 3 effective URLs -> 0 penalty
    assert.equal(scoreOf({ chapterCount: 4, urlCount: 7 }), 82);
    // 12 URLs - 4 allowance = 8 effective URLs -> -10 penalty
    assert.equal(scoreOf({ chapterCount: 4, urlCount: 12 }), 72);
    // Only 3 chapters -> no allowance, 8 URLs still penalized -10
    assert.equal(scoreOf({ chapterCount: 3, urlCount: 8 }), scoreOf({ chapterCount: 3, urlCount: 0 }) - 10);
  });

  test("8 or more hashtags costs 8", () => {
    assert.equal(scoreOf({ hashtagCount: 7 }), 66);
    assert.equal(scoreOf({ hashtagCount: 8 }), 58);
  });

  test("CTA costs 5 each, capped at 15", () => {
    assert.equal(scoreOf({ ctaMentions: 1 }), 61);
    assert.equal(scoreOf({ ctaMentions: 3 }), 51);
    assert.equal(scoreOf({ ctaMentions: 10 }), 51);
  });

  test("sponsor language is reported but does not change the score", () => {
    const r = computeDescriptionQualityScore({ ...base, sponsorMentions: 5 });
    assert.equal(r.score, 66);
    assert.equal(r.sponsorMentions, 5);
  });

  test("score is clamped at 0", () => {
    assert.equal(scoreOf({ length: 10, urlCount: 30 }), 0);
  });

  test("analyzeDescription output feeds the score directly", () => {
    const text = "x".repeat(400);
    assert.equal(computeDescriptionQualityScore(analyzeDescription(text)).score, 66);
    assert.equal(computeDescriptionQualityScore(analyzeDescription("")), null);
  });
});
