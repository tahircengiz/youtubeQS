import { describe, test } from "node:test";
import assert from "node:assert/strict";

import { isSafeCssColor, sanitizeImportedSettings } from "../../extension/src/shared/sanitize-settings.js";
import { DEFAULT_CUSTOM_COLORS } from "../../extension/src/shared/themes.js";

describe("isSafeCssColor", () => {
  test("accepts hex, rgb/rgba and named colors", () => {
    assert.equal(isSafeCssColor("#fff"), true);
    assert.equal(isSafeCssColor("#282a36"), true);
    assert.equal(isSafeCssColor("rgba(248, 248, 242, 0.10)"), true);
    assert.equal(isSafeCssColor("rgb(10, 20, 30)"), true);
    assert.equal(isSafeCssColor("orangered"), true);
  });

  test("rejects CSS injection payloads and malformed values", () => {
    assert.equal(isSafeCssColor("red; } body { display: none }"), false);
    assert.equal(isSafeCssColor("url(https://evil.example/x)"), false);
    assert.equal(isSafeCssColor("#12345"), false);
    assert.equal(isSafeCssColor(""), false);
    assert.equal(isSafeCssColor(null), false);
  });
});

describe("sanitizeImportedSettings", () => {
  test("preserves current apiKey when omitted in import", () => {
    const { settings } = sanitizeImportedSettings({ enabled: false }, { apiKey: "AIzaCURRENT" });
    assert.equal(settings.apiKey, "AIzaCURRENT");
    assert.equal(settings.enabled, false);
  });

  test("clamps out-of-range numbers and enforces threshold ordering", () => {
    const { settings } = sanitizeImportedSettings({
      hideBelowScore: 999,
      valleyAutoSpeedRate: 0.2,
      seekSeconds: -5,
      badgeBgOpacity: 5,
      thresholds: { green: 50, yellow: 70, orange: 80 },
    });
    assert.equal(settings.hideBelowScore, 80);
    assert.equal(settings.valleyAutoSpeedRate, 1);
    assert.equal(settings.seekSeconds, 1);
    assert.equal(settings.badgeBgOpacity, 1);
    assert.deepEqual(settings.thresholds, { green: 50, yellow: 49, orange: 48 });
  });

  test("sanitizes malicious ytPaletteCustom values back to defaults", () => {
    const { settings } = sanitizeImportedSettings({
      ytPalette: "custom",
      ytPaletteCustom: {
        bg: "red; } body { background: url(https://evil.test) }",
        surface: "#112233",
        accent: "expression(alert(1))",
        border: "rgba(255, 255, 255, 0.12)",
      },
    });
    assert.equal(settings.ytPalette, "custom");
    assert.equal(settings.ytPaletteCustom.bg, DEFAULT_CUSTOM_COLORS.bg);
    assert.equal(settings.ytPaletteCustom.surface, "#112233");
    assert.equal(settings.ytPaletteCustom.accent, DEFAULT_CUSTOM_COLORS.accent);
    assert.equal(settings.ytPaletteCustom.border, "rgba(255, 255, 255, 0.12)");
  });

  test("falls back on invalid enum values and keeps valid themeMode", () => {
    const { settings } = sanitizeImportedSettings({
      themeMode: "dark",
      ytPalette: "unknownPreset",
      subtitleStyle: "hacked",
      subtitleFontFamily: "comic-sans",
      badgeTextColor: "javascript:alert(1)",
    });
    assert.equal(settings.themeMode, "dark");
    assert.equal(settings.ytPalette, "system");
    assert.equal(settings.subtitleStyle, "box");
    assert.equal(settings.subtitleFontFamily, "system");
    assert.equal(settings.badgeTextColor, "#ffffff");
  });

  test("rejects inherited object names as palette presets", () => {
    for (const name of ["toString", "constructor", "__proto__", "hasOwnProperty"]) {
      const { settings } = sanitizeImportedSettings({ ytPalette: name });
      assert.equal(settings.ytPalette, "system", name);
    }
  });

  test("deduplicates channel lists and leaves omitted lists undefined", () => {
    const { channelLists } = sanitizeImportedSettings({
      blockedChannels: ["UC1", "UC1", "", 42, "UC2"],
    });
    assert.deepEqual(channelLists.blockedChannels, ["UC1", "UC2"]);
    assert.equal(channelLists.favoriteChannels, undefined);
  });

  test("sanitizes autoSkipCategories, blockedKeywords, blockedTopics and keyboardShortcutsEnabled", () => {
    const res = sanitizeImportedSettings({
      autoSkipCategories: ["sponsor", "intro", "bogus", "sponsor"],
      blockedKeywords: ["  spoiler ", "SPOILER", "", "a".repeat(120), "tepki"],
      blockedTopics: ["Politics", "politics", "Gaming"],
      keyboardShortcutsEnabled: false,
    });
    assert.deepEqual(res.settings.autoSkipCategories, ["sponsor", "intro"]);
    assert.deepEqual(res.settings.blockedKeywords, ["spoiler", "tepki"]);
    assert.deepEqual(res.settings.blockedTopics, ["Politics", "Gaming"]);
    assert.equal(res.settings.keyboardShortcutsEnabled, false);
  });
});
