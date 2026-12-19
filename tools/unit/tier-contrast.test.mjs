import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// WCAG 2.x AA for normal-size text (tier pills are 12 px bold, below "large text").
const MIN_RATIO = 4.5;
const TIERS = ["green", "yellow", "orange", "red", "gray"];
const SOURCES = [
  { file: "extension/src/stats/stats.css", selector: "score-pill" },
  { file: "extension/src/options/options.css", selector: "report-score" },
];

function luminance(hex) {
  let h = hex.slice(1);
  if (h.length === 3) h = [...h].map((c) => c + c).join("");
  const [r, g, b] = [0, 2, 4].map((i) => {
    const c = parseInt(h.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a, b) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

function prop(body, name) {
  const m = body.match(new RegExp(`(?:^|[;{\\s])${name}\\s*:\\s*(#[0-9a-fA-F]{3,6})\\b`));
  return m ? m[1] : null;
}

// Returns { tier: { bg, fg } } for one pill selector in one stylesheet.
function readPalette(file, selector) {
  const css = readFileSync(new URL(`../../${file}`, import.meta.url), "utf8");
  const base = css.match(new RegExp(`\\.${selector}\\s*\\{([^}]*)\\}`));
  assert.ok(base, `${file}: base .${selector} rule not found`);
  const baseFg = prop(base[1], "color");
  const out = {};
  const re = new RegExp(`\\.${selector}\\[data-tier="(\\w+)"\\]\\s*\\{([^}]*)\\}`, "g");
  for (const [, tier, body] of css.matchAll(re)) {
    out[tier] = { bg: prop(body, "background"), fg: prop(body, "color") || baseFg };
  }
  return out;
}

describe("tier score pills meet WCAG AA text contrast", () => {
  for (const { file, selector } of SOURCES) {
    test(`${file} .${selector}`, () => {
      const palette = readPalette(file, selector);
      assert.deepEqual(Object.keys(palette).sort(), [...TIERS].sort());
      for (const tier of TIERS) {
        const { bg, fg } = palette[tier];
        assert.ok(bg && fg, `${tier}: background or text color missing`);
        const ratio = contrast(fg, bg);
        assert.ok(ratio >= MIN_RATIO, `${tier}: ${fg} on ${bg} is ${ratio.toFixed(2)}:1, needs ${MIN_RATIO}:1`);
      }
    });
  }

  test("options copy matches the stats palette", () => {
    assert.deepEqual(readPalette(SOURCES[1].file, SOURCES[1].selector), readPalette(SOURCES[0].file, SOURCES[0].selector));
  });
});
