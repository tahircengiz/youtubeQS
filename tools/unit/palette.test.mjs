import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { YT_VAR_MAP } from "../../extension/src/shared/themes.js";
import "../../extension/src/content/palette.js";

const { applyYtPalette, YQS_PALETTE_STYLE_ID } = globalThis.yqsPalette;

// Smallest document applyYtPalette needs: one <style> slot in <head>.
function paletteCss(settings) {
  let style = null;
  globalThis.document = {
    getElementById: (id) => (style && id === YQS_PALETTE_STYLE_ID ? style : null),
    createElement: () => ({ id: "", textContent: "", remove() { style = null; } }),
    head: { appendChild: (el) => { style = el; } },
  };
  try {
    applyYtPalette(settings, true);
    return style ? style.textContent : "";
  } finally {
    delete globalThis.document;
  }
}

const rootVars = (css) => {
  const root = css.match(/:root\s*\{([^}]*)\}/);
  return root ? [...root[1].matchAll(/(--[\w-]+)\s*:/g)].map((m) => m[1]) : [];
};

// YouTube defines --yt-sys-color-baseline--* on html / html[dark] and dropped
// every --yt-spec-* token (youtube.com, 2026-12-19). The palette has to write
// the live tokens, or neither YouTube nor our own panel sees it.
const SYS = "--yt-sys-color-baseline--";
// Defined on youtube.com on 2026-12-19 (the [light], html rule).
const LIVE_TOKENS = new Set([
  "base-background", "raised-background", "menu-background", "surface-container",
  "additive-background", "inverted-background", "outline",
  "text-primary", "text-primary-inverse", "text-secondary", "text-disabled",
  "call-to-action", "call-to-action-inverse",
].map((n) => SYS + n));

describe("YouTube palette writes YouTube's current theme tokens", () => {
  const css = paletteCss({ applyPaletteOnYouTube: true, ytPalette: "dracula" });
  const vars = rootVars(css);

  test("writes no --yt-spec-* token", () => {
    assert.ok(css, "dracula produced no CSS");
    assert.deepEqual(vars.filter((v) => v.startsWith("--yt-spec-")), []);
  });

  test("every YouTube token it writes exists on youtube.com", () => {
    const yt = vars.filter((v) => v.startsWith("--yt-"));
    assert.ok(yt.length > 0, "no YouTube token written");
    assert.deepEqual(yt.filter((v) => !LIVE_TOKENS.has(v)), []);
  });

  test("drives every theme token badge.css reads (page surfaces follow the palette)", () => {
    const badge = readFileSync(new URL("../../extension/src/content/badge.css", import.meta.url), "utf8");
    const read = new Set([...badge.matchAll(/var\((--yt-sys-color-baseline--[\w-]+)/g)].map((m) => m[1]));
    // text-disabled only colors a hover border; YouTube's grey is fine there.
    read.delete(SYS + "text-disabled");
    assert.ok(read.size > 0);
    assert.deepEqual([...read].filter((v) => !vars.includes(v)), []);
  });

  test("content script and options map stay the same", () => {
    const fromOptions = Object.values(YT_VAR_MAP).flat();
    assert.deepEqual([...new Set(vars.filter((v) => v.startsWith("--yt-")))].sort(), [...new Set(fromOptions)].sort());
  });
});
