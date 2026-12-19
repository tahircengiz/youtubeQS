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

// ---- content/badge.css: page-surface text follows YouTube's theme ----
// YouTube dropped the --yt-spec-* tokens (none defined on youtube.com as of
// 2026-12-19); a var() on them falls back, and `inherit` resolved to black on
// the dark theme. Surfaces drawn on the page itself must read the
// --yt-sys-color-baseline--* tokens. Values below were read from youtube.com
// (ytd-app computed style, signed out) in both themes on 2026-12-19;
// text-disabled and outline from the html element the same day.
const YT_SYS = {
  light: { "text-primary": "#0f0f0f", "text-secondary": "#606060", "text-disabled": "#909090", "base-background": "#ffffff", "additive-background": [0, 0, 0, 0.05], outline: [0, 0, 0, 0.1] },
  dark: { "text-primary": "#f1f1f1", "text-secondary": "#aaaaaa", "text-disabled": "#717171", "base-background": "#0f0f0f", "additive-background": [255, 255, 255, 0.1], outline: [255, 255, 255, 0.2] },
};
const SYS_PREFIX = "--yt-sys-color-baseline--";

function sysToken(value) {
  const m = value && value.match(/var\(\s*--yt-sys-color-baseline--([\w-]+)/);
  return m ? m[1] : null;
}

function declValue(body, name) {
  const m = lastMatch(body, new RegExp(`(?:^|[;{\\s])${name}\\s*:\\s*([^;]+)`, "g"));
  return m ? m[1].trim() : null;
}

const over = (rgba, hex) => {
  const [r, g, b, a] = rgba;
  return rgbToHex(hexToRgb(hex).map((v, i) => [r, g, b][i] * a + v * (1 - a)));
};

describe("badge.css page-surface text uses YouTube's current theme tokens", () => {
  const css = readFileSync(new URL(`../../${BADGE_CSS}`, import.meta.url), "utf8");

  test("no --yt-spec-* tokens left", () => {
    const left = [...css.matchAll(/--yt-spec-[\w-]+/g)].map((m) => m[0]);
    assert.deepEqual(left, [], `dead YouTube tokens: ${[...new Set(left)].join(", ")}`);
  });

  for (const theme of ["light", "dark"]) {
    test(`feed bar and playlist summary reach AA on the ${theme} theme`, () => {
      const sys = YT_SYS[theme];
      for (const surface of [".yqs-feed-bar", ".yqs-playlist-summary"]) {
        const body = ruleBody(css, surface);
        const fgTok = sysToken(declValue(body, "color"));
        const bgTok = sysToken(declValue(body, "background"));
        assert.ok(fgTok && sys[fgTok], `${surface}: color must read a known ${SYS_PREFIX}* token`);
        assert.ok(bgTok && sys[bgTok], `${surface}: background must read a known ${SYS_PREFIX}* token`);
        const bg = over(sys[bgTok], sys["base-background"]);
        const fg = sys[fgTok];
        // Children: chips draw on the bar, brand/count dim the bar color with opacity.
        const checks = [[surface, fg]];
        if (surface === ".yqs-feed-bar") {
          const chipTok = sysToken(declValue(ruleBody(css, ".yqs-fb-chip"), "color"));
          assert.ok(chipTok && sys[chipTok], ".yqs-fb-chip: color must read a known token");
          checks.push([".yqs-fb-chip", sys[chipTok]]);
          for (const dim of [".yqs-fb-brand", ".yqs-fb-count"]) {
            const op = Number(declValue(ruleBody(css, dim), "opacity") ?? 1);
            checks.push([dim, rgbToHex(hexToRgb(fg).map((v, i) => v * op + hexToRgb(bg)[i] * (1 - op)))]);
          }
        }
        for (const [sel, color] of checks) {
          const ratio = contrast(color, bg);
          assert.ok(ratio >= MIN_RATIO, `${theme} ${sel}: ${color} on ${bg} is ${ratio.toFixed(2)}:1, needs ${MIN_RATIO}:1`);
        }
      }
    });
  }
});

// ---- content/badge.css: watch panel parts drawn straight on the page ----
// The panel sits on YouTube's page background. Fixed white text or white-alpha
// edges vanish on the light theme, so these read the theme tokens too.
const color = (value, sys) => {
  const tok = sysToken(value);
  if (tok) return sys[tok];
  const rgba = value && value.match(/rgba?\(([^)]+)\)/);
  if (rgba) { const [r, g, b, a = 1] = rgba[1].split(",").map(Number); return [r, g, b, a]; }
  const hex = value && value.match(/#[0-9a-fA-F]{3,6}\b/);
  return hex ? hex[0] : null;
};
const flatten = (c, under) => (Array.isArray(c) ? over(c, under) : c.length === 4 ? "#" + [...c.slice(1)].map((x) => x + x).join("") : c);

describe("badge.css watch panel parts follow YouTube's theme", () => {
  const css = readFileSync(new URL(`../../${BADGE_CSS}`, import.meta.url), "utf8");
  // Background of the panel itself, on the page (dark keeps its own fill rule).
  const panelBg = (sys) => flatten(color(declValue(ruleBody(css, ".yqs-watch-panel"), "background"), sys), sys["base-background"]);

  for (const theme of ["light", "dark"]) {
    const sys = YT_SYS[theme];
    test(`small panel texts reach AA on the ${theme} theme`, () => {
      // [text rule, rules whose backgrounds lie between the panel and the text]
      for (const [sel, layers] of [
        [".yqs-wp-sub-size", [".yqs-wp-subtitle"]],
        [".yqs-wp-valley-suppressed .yqs-wp-valley-label", [".yqs-wp-section[data-tier=\"warn\"]", ".yqs-wp-valley-suppressed"]],
        [".yqs-wp-toggle", [".yqs-wp-toggle"]],
      ]) {
        const fgValue = declValue(ruleBody(css, sel), "color");
        assert.ok(sysToken(fgValue) && sys[sysToken(fgValue)], `${sel}: color must read a known ${SYS_PREFIX}* token, is ${fgValue}`);
        let bg = panelBg(sys);
        for (const layer of layers) {
          const v = declValue(ruleBody(css, layer), "background");
          if (v) bg = flatten(color(v, sys), bg);
        }
        const ratio = contrast(sys[sysToken(fgValue)], bg);
        assert.ok(ratio >= MIN_RATIO, `${theme} ${sel}: ${sys[sysToken(fgValue)]} on ${bg} is ${ratio.toFixed(2)}:1, needs ${MIN_RATIO}:1`);
      }
    });

    test(`toggle and panel edges stay visible on the ${theme} theme`, () => {
      const MIN_EDGE = 1.1;
      const page = sys["base-background"];
      for (const [sel, prop, under] of [
        [".yqs-watch-panel", "border-color", page],
        [".yqs-wp-toggle", "border-color", page],
        [".yqs-wp-toggle", "background", page],
        [".yqs-wp-toggle:hover", "background", page],
        [".yqs-wp-valley-suppressed", "background", page],
        [".yqs-wp-valley-suppressed", "border-top-color", page],
      ]) {
        const body = ruleBody(css, sel);
        const value = declValue(body, prop) ?? (prop === "border-color" ? declValue(body, "border") : null);
        const c = color(value, sys);
        assert.ok(c, `${sel}: ${prop} not found`);
        const ratio = contrast(flatten(c, under), under);
        assert.ok(ratio >= MIN_EDGE, `${theme} ${sel} ${prop}: ${value} is ${ratio.toFixed(2)}:1 against the page, needs ${MIN_EDGE}:1`);
      }
    });
  }
});

// ---- content/badge.css: watch panel accent texts ----
// Accent colors (real watch time, chapter times, subtitle/report buttons,
// section badges, penalty, confidence, speed selects, report error) are
// --yqs-wp-* variables: light shades on .yqs-watch-panel, the original light
// tints under html[dark]. Each text is checked on the backgrounds it sits on
// (hover backgrounds where they are darker or more tinted).
describe("badge.css watch panel accent texts reach AA on both themes", () => {
  const css = readFileSync(new URL(`../../${BADGE_CSS}`, import.meta.url), "utf8");
  const exactRule = (selector) => {
    const m = css.match(new RegExp(`(?:^|\\n)${esc(selector)}\\s*\\{([^}]*)\\}`));
    return m ? m[1] : "";
  };
  const panelVars = (body) => Object.fromEntries([...body.matchAll(/(--yqs-wp-[\w-]+)\s*:\s*([^;]+)/g)].map((m) => [m[1], m[2].trim()]));
  const VARS = { light: panelVars(exactRule(".yqs-watch-panel")), dark: { ...panelVars(exactRule(".yqs-watch-panel")), ...panelVars(exactRule("html[dark] .yqs-watch-panel")) } };
  const resolve = (value, theme) => {
    const v = value && value.match(/var\(\s*(--yqs-wp-[\w-]+)/);
    return v ? VARS[theme][v[1]] : value;
  };
  const bgValue = (sel) => {
    const body = ruleBody(css, sel);
    return declValue(body, "background") ?? declValue(body, "background-color");
  };
  const CHECKS = [
    [".yqs-wp-real-time", ['.yqs-wp-section[data-tier="warn"]']],
    [".yqs-wp-real-time strong", ['.yqs-wp-section[data-tier="warn"]']],
    [".yqs-wp-real-inline", []],
    [".yqs-wp-chapter-time", [".yqs-wp-chapters", ".yqs-wp-chapter:hover"]],
    [".yqs-wp-sub-btn", [".yqs-wp-subtitle", ".yqs-wp-sub-btn:hover"]],
    ['.yqs-wp-section[data-tier="warn"] .yqs-wp-section-badge', ['.yqs-wp-section[data-tier="warn"]', '.yqs-wp-section[data-tier="warn"] .yqs-wp-section-badge']],
    ['.yqs-wp-section[data-tier="danger"] .yqs-wp-section-badge', ['.yqs-wp-section[data-tier="danger"]', '.yqs-wp-section[data-tier="danger"] .yqs-wp-section-badge']],
    [".yqs-wp-penalty", [".yqs-wp-penalty"]],
    ['.yqs-wp-summary-conf[data-tier="high"]', []],
    ['.yqs-wp-summary-conf[data-tier="medium"]', []],
    ['.yqs-wp-summary-conf[data-tier="low"]', []],
    [".yqs-wp-valley-rate", ['.yqs-wp-section[data-tier="warn"]', ".yqs-wp-valley-rate:hover"]],
    [".yqs-wp-valley-arrow", ['.yqs-wp-section[data-tier="warn"]']],
    [".yqs-wp-report-error", [".yqs-wp-report"]],
  ];

  for (const theme of ["light", "dark"]) {
    test(`${theme} theme`, () => {
      const sys = YT_SYS[theme];
      const page = sys["base-background"];
      const panelValue = declValue(ruleBody(css, ".yqs-watch-panel"), "background");
      const failures = [];
      for (const [sel, layers] of CHECKS) {
        const raw = declValue(ruleBody(css, sel), "color");
        const fgColor = color(resolve(raw, theme), sys);
        assert.ok(fgColor, `${sel}: text color not found (${raw})`);
        let bg = flatten(color(panelValue, sys), page);
        for (const layer of layers) {
          const v = resolve(bgValue(layer), theme);
          if (v) bg = flatten(color(v, sys), bg);
        }
        const fg = flatten(fgColor, bg);
        const ratio = contrast(fg, bg);
        if (ratio < MIN_RATIO) failures.push(`${sel}: ${fg} on ${bg} is ${ratio.toFixed(2)}:1`);
      }
      assert.deepEqual(failures, [], `needs ${MIN_RATIO}:1`);
    });
  }
});
