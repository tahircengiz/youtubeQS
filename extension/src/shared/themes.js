// ===== Theme presets + YT CSS-variable mapping =====
//
// Single source of truth for both:
//  - YouTube palette overrides applied by the content script
//  - Live preview swatches shown in options
//
// Each preset is a flat {bg, surface, raised, text, textSecondary, accent,
// border} dict. Hex values are typed by hand from each palette's official
// spec — we do not copy code from GPL'd YouTube userstyles. All preset
// inspirations (Dracula, Nord, Gruvbox, Tokyo Night, Catppuccin, Rose Pine,
// Solarized, Monokai) ship under MIT-compatible licenses and the bare hex
// values are factual, not copyrightable.
//
// CSS named-color accent variants are W3C public-domain identifiers and
// listed here for the dropdown in the Theme tab. Applying an accent on top
// of a preset rebinds only --yt-sys-color-baseline--call-to-action — the rest
// of the palette stays.
//
// YT_VAR_MAP defines which YouTube theme variables each palette slot drives.
// Multiple YT vars can map to the same slot (e.g. surface drives both
// raised-background and menu-background — they share a visual role).

export const PRESETS = {
  system: null,  // sentinel: do not override; let YT use its own palette

  dracula: {
    label: "Dracula",
    isDark: true,
    colors: {
      bg:            "#282a36",
      surface:       "#21222c",
      raised:        "#343746",
      text:          "#f8f8f2",
      textSecondary: "#bfbfbf",
      accent:        "#bd93f9",
      border:        "rgba(248, 248, 242, 0.10)",
    },
  },

  nord: {
    label: "Nord",
    isDark: true,
    colors: {
      bg:            "#2e3440",
      surface:       "#3b4252",
      raised:        "#434c5e",
      text:          "#eceff4",
      textSecondary: "#d8dee9",
      accent:        "#88c0d0",
      border:        "rgba(236, 239, 244, 0.10)",
    },
  },

  tokyoNight: {
    label: "Tokyo Night",
    isDark: true,
    colors: {
      bg:            "#1a1b26",
      surface:       "#16161e",
      raised:        "#24283b",
      text:          "#c0caf5",
      textSecondary: "#a9b1d6",
      accent:        "#7aa2f7",
      border:        "rgba(192, 202, 245, 0.10)",
    },
  },

  catppuccinMocha: {
    label: "Catppuccin Mocha",
    isDark: true,
    colors: {
      bg:            "#1e1e2e",
      surface:       "#181825",
      raised:        "#313244",
      text:          "#cdd6f4",
      textSecondary: "#bac2de",
      accent:        "#cba6f7",
      border:        "rgba(205, 214, 244, 0.10)",
    },
  },

  catppuccinLatte: {
    label: "Catppuccin Latte",
    isDark: false,
    colors: {
      bg:            "#eff1f5",
      surface:       "#e6e9ef",
      raised:        "#dce0e8",
      text:          "#4c4f69",
      textSecondary: "#6c6f85",
      accent:        "#8839ef",
      border:        "rgba(76, 79, 105, 0.12)",
    },
  },

  gruvboxDark: {
    label: "Gruvbox Dark",
    isDark: true,
    colors: {
      bg:            "#282828",
      surface:       "#1d2021",
      raised:        "#3c3836",
      text:          "#ebdbb2",
      textSecondary: "#d5c4a1",
      accent:        "#d79921",
      border:        "rgba(235, 219, 178, 0.10)",
    },
  },

  gruvboxLight: {
    label: "Gruvbox Light",
    isDark: false,
    colors: {
      bg:            "#fbf1c7",
      surface:       "#f2e5bc",
      raised:        "#ebdbb2",
      text:          "#3c3836",
      textSecondary: "#665c54",
      accent:        "#b57614",
      border:        "rgba(60, 56, 54, 0.12)",
    },
  },

  solarizedDark: {
    label: "Solarized Dark",
    isDark: true,
    colors: {
      bg:            "#002b36",
      surface:       "#073642",
      raised:        "#0a4757",
      text:          "#fdf6e3",
      textSecondary: "#93a1a1",
      accent:        "#268bd2",
      border:        "rgba(253, 246, 227, 0.10)",
    },
  },

  solarizedLight: {
    label: "Solarized Light",
    isDark: false,
    colors: {
      bg:            "#fdf6e3",
      surface:       "#eee8d5",
      raised:        "#e4dec3",
      text:          "#073642",
      textSecondary: "#586e75",
      accent:        "#268bd2",
      border:        "rgba(7, 54, 66, 0.12)",
    },
  },

  rosePine: {
    label: "Rose Pine",
    isDark: true,
    colors: {
      bg:            "#191724",
      surface:       "#1f1d2e",
      raised:        "#26233a",
      text:          "#e0def4",
      textSecondary: "#908caa",
      accent:        "#ebbcba",
      border:        "rgba(224, 222, 244, 0.10)",
    },
  },

  monokai: {
    label: "Monokai",
    isDark: true,
    colors: {
      bg:            "#272822",
      surface:       "#1d1e19",
      raised:        "#3e3d32",
      text:          "#f8f8f2",
      textSecondary: "#cfcfc2",
      accent:        "#f92672",
      border:        "rgba(248, 248, 242, 0.10)",
    },
  },

  midnight: {
    label: "Midnight (OLED)",
    isDark: true,
    colors: {
      bg:            "#000000",
      surface:       "#0a0a0a",
      raised:        "#161616",
      text:          "#ffffff",
      textSecondary: "#b0b0b0",
      accent:        "#ff0033",
      border:        "rgba(255, 255, 255, 0.08)",
    },
  },

  sepia: {
    label: "Sepia (Reading)",
    isDark: false,
    colors: {
      bg:            "#f4ecd8",
      surface:       "#ede4cb",
      raised:        "#e3d8b8",
      text:          "#5b4636",
      textSecondary: "#7c6b58",
      accent:        "#9a6a3a",
      border:        "rgba(91, 70, 54, 0.14)",
    },
  },
};

// Order in which presets appear in the Theme tab UI. Keeps "system" first
// so the default lands at the top.
export const PRESET_ORDER = [
  "system",
  "dracula", "nord", "tokyoNight",
  "catppuccinMocha", "catppuccinLatte",
  "gruvboxDark", "gruvboxLight",
  "solarizedDark", "solarizedLight",
  "rosePine", "monokai",
  "midnight", "sepia",
];

// CSS named-color accent override list. Pure W3C named colors so the dropdown
// is self-documenting and doesn't need a swatch grid. "default" means "use the
// preset's own accent".
export const ACCENT_NAMES = [
  "default",
  "Orange Red", "Tomato", "Coral", "Salmon", "Crimson", "Red", "Dark Red",
  "Orange", "Dark Orange", "Gold", "Yellow", "Yellow Green",
  "Lime", "Lime Green", "Lawn Green", "Spring Green", "Sea Green", "Olive",
  "Teal", "Turquoise", "Sky Blue", "Steel Blue", "Royal Blue", "Cornflower Blue",
  "Slate Blue", "Blue Violet", "Purple", "Dark Violet", "Orchid", "Dark Orchid",
  "Magenta", "Hot Pink", "Deep Pink",
  "Sienna", "Saddle Brown", "Tan", "Wheat", "Peru",
  "Silver", "Slate Gray",
];

// YouTube exposes its color tokens as --yt-sys-color-baseline--* on html
// and html[dark] (it dropped every --yt-spec-* token by 2026-12). Setting
// them on :root with !important wins over both rules, and our own panel
// (badge.css) reads the same variables. Elements YouTube marks [dark] or
// [light] themselves (player overlays) keep their own values.
//
// Each slot maps to the YT vars it should drive. Keep this list short
// — we only want to recolor, not redesign. If a future YT redesign
// renames a var, the only fix is updating this map.
export const YT_VAR_MAP = {
  bg: [
    "--yt-sys-color-baseline--base-background",
  ],
  surface: [
    "--yt-sys-color-baseline--raised-background",
    "--yt-sys-color-baseline--menu-background",
    "--yt-sys-color-baseline--surface-container",
  ],
  raised: [
    "--yt-sys-color-baseline--additive-background",
    "--yt-sys-color-baseline--inverted-background",
  ],
  text: [
    "--yt-sys-color-baseline--text-primary",
    "--yt-sys-color-baseline--text-primary-inverse",
  ],
  textSecondary: [
    "--yt-sys-color-baseline--text-secondary",
  ],
  accent: [
    "--yt-sys-color-baseline--call-to-action",
    "--yt-sys-color-baseline--call-to-action-inverse",
  ],
  border: [
    "--yt-sys-color-baseline--outline",
  ],
};

// Build the CSS that the content script injects into <head>. Returns "" for
// system / no-op. Accent override (a CSS color name or "default") rebinds only
// the accent slot — other slots stay from the preset.
export function buildPaletteCss(palette, customColors, accentName) {
  const colors = resolveColors(palette, customColors, accentName);
  if (!colors) return "";

  const lines = [":root {"];
  for (const [slot, value] of Object.entries(colors)) {
    const vars = YT_VAR_MAP[slot];
    if (!vars) continue;
    for (const v of vars) lines.push(`  ${v}: ${value} !important;`);
  }
  // Mirror palette colors as yqs-* tokens so our own watch-panel /
  // hover-card CSS can pick them up directly (alongside the YT vars).
  for (const [slot, value] of Object.entries(colors)) {
    lines.push(`  --yqs-yt-${slot}: ${value};`);
  }
  lines.push("}");
  return lines.join("\n");
}

// Resolve final color slots from palette + customColors + accent override.
// Returns null if no override should be applied (system preset, no custom).
function resolveColors(palette, customColors, accentName) {
  let base = null;
  if (palette === "custom") {
    if (!customColors) return null;
    base = { ...customColors };
  } else {
    const preset = PRESETS[palette];
    if (!preset || !preset.colors) return null;  // covers "system" too
    base = { ...preset.colors };
  }
  if (accentName && accentName !== "default") {
    base.accent = normalizeNamedColor(accentName);
  }
  return base;
}

// CSS named colors are case-insensitive but the spec form is camelcase / no
// spaces (e.g. "OrangeRed"). Browsers accept both, but we normalize for
// consistency and so the output is deterministic.
function normalizeNamedColor(name) {
  return name.replace(/\s+/g, "").toLowerCase();
}

// Default custom-colors seed for when the user first switches to "custom".
// Mirrors Dracula so the first paint looks sensible instead of all-white.
export const DEFAULT_CUSTOM_COLORS = { ...PRESETS.dracula.colors };
