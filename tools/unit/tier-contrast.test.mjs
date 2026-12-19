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

// ---- content/badge.css: score badges drawn on YouTube pages ----
// Backgrounds are flat colors or two-stop linear gradients; every point of the
// gradient must keep AA against the text, so it is sampled end to end (Chrome
// interpolates in sRGB). Checked at the default look: full background opacity,
// default text color (var() fallback), high confidence, no hover.
const BADGE_CSS = "extension/src/content/badge.css";
const BADGE_TIERS = ["green", "yellow", "orange", "red"];
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\#]/g, "\\$&");
const BADGES = [
  { base: ".yqs-badge", bgPseudo: "::before" },
  { base: ".yqs-pl-avg" },
  { base: ".yqs-pl-top-score" },
  { base: ".yqs-channel-header-pill" },
  { base: ".yqs-cc-video-score" },
  { base: ".yqs-tt-score", inheritsFrom: "#yqs-tooltip" },
  { base: ".yqs-wp-score" },
];

// Merged declarations of every rule whose selector is exactly `selector`.
function ruleBody(css, selector) {
  const re = new RegExp(`(?:^|[}\\s,])${esc(selector)}\\s*\\{([^}]*)\\}`, "g");
  return [...css.matchAll(re)].map((m) => m[1]).join(";");
}

function lastMatch(body, re) {
  const all = [...body.matchAll(re)];
  return all.length ? all[all.length - 1] : null;
}

// Text color: a plain hex, or a var() whose fallback is the default.
function textColor(body) {
  const m = lastMatch(body, /(?:^|[;{\s])color\s*:\s*(?:var\(--[\w-]+\s*,\s*(#[0-9a-fA-F]{3,6})\s*\)|(#[0-9a-fA-F]{3,6}))/g);
  return m ? m[1] || m[2] : null;
}

function backgroundStops(body) {
  const m = lastMatch(body, /(?:^|[;{\s])background\s*:\s*([^;]+)/g);
  return m ? [...m[1].matchAll(/#[0-9a-fA-F]{6}\b/g)].map((x) => x[0]) : [];
}

const hexToRgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const rgbToHex = (rgb) => "#" + rgb.map((v) => Math.round(v).toString(16).padStart(2, "0")).join("");

// Lowest contrast of `fg` over all sampled points of the stop list.
function worstContrast(fg, stops) {
  let worst = { ratio: Infinity, at: null };
  for (let s = 0; s < stops.length - 1; s++) {
    const [a, b] = [hexToRgb(stops[s]), hexToRgb(stops[s + 1])];
    for (let i = 0; i <= 20; i++) {
      const bg = rgbToHex(a.map((v, k) => v + ((b[k] - v) * i) / 20));
      const ratio = contrast(fg, bg);
      if (ratio < worst.ratio) worst = { ratio, at: bg };
    }
  }
  if (stops.length === 1) worst = { ratio: contrast(fg, stops[0]), at: stops[0] };
  return worst;
}

describe("badge.css tier badges meet WCAG AA text contrast", () => {
  const css = readFileSync(new URL(`../../${BADGE_CSS}`, import.meta.url), "utf8");
  for (const { base, bgPseudo = "", inheritsFrom } of BADGES) {
    test(base, () => {
      const baseFg = textColor(ruleBody(css, base)) || (inheritsFrom && textColor(ruleBody(css, inheritsFrom)));
      for (const tier of BADGE_TIERS) {
        const sel = `${base}[data-score-tier="${tier}"]`;
        const fg = textColor(ruleBody(css, sel)) || baseFg;
        const stops = backgroundStops(ruleBody(css, sel + bgPseudo));
        assert.ok(fg, `${sel}: text color not found`);
        assert.ok(stops.length, `${sel}${bgPseudo}: background not found`);
        const { ratio, at } = worstContrast(fg, stops);
        assert.ok(ratio >= MIN_RATIO, `${sel}: ${fg} on ${at} is ${ratio.toFixed(2)}:1, needs ${MIN_RATIO}:1`);
      }
    });
  }
});
