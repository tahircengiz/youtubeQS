// YouTube palette injection module for content-script.js.
// Loaded via manifest before content-script.js and exposed on globalThis.yqsPalette.
(function (root) {
  "use strict";

  const YQS_PALETTE_STYLE_ID = "yqs-yt-palette-override";
  const SAFE_CSS_COLOR_RE = /^(?:#(?:[0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})|rgba?\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}\s*(?:,\s*(?:0|1|0?\.\d+)\s*)?\)|[a-z]{3,20})$/i;

  // Same map as YT_VAR_MAP in shared/themes.js (tools/unit/palette.test.mjs).
  const YT_VAR_MAP_CONTENT = {
    bg:            ["--yt-sys-color-baseline--base-background"],
    surface:       ["--yt-sys-color-baseline--raised-background", "--yt-sys-color-baseline--menu-background", "--yt-sys-color-baseline--surface-container"],
    raised:        ["--yt-sys-color-baseline--additive-background", "--yt-sys-color-baseline--inverted-background"],
    text:          ["--yt-sys-color-baseline--text-primary", "--yt-sys-color-baseline--text-primary-inverse"],
    textSecondary: ["--yt-sys-color-baseline--text-secondary"],
    accent:        ["--yt-sys-color-baseline--call-to-action", "--yt-sys-color-baseline--call-to-action-inverse"],
    border:        ["--yt-sys-color-baseline--outline"],
  };

  const PRESETS_CONTENT = {
    dracula:         { bg:"#282a36", surface:"#21222c", raised:"#343746", text:"#f8f8f2", textSecondary:"#bfbfbf", accent:"#bd93f9", border:"rgba(248,248,242,0.10)" },
    nord:            { bg:"#2e3440", surface:"#3b4252", raised:"#434c5e", text:"#eceff4", textSecondary:"#d8dee9", accent:"#88c0d0", border:"rgba(236,239,244,0.10)" },
    tokyoNight:      { bg:"#1a1b26", surface:"#16161e", raised:"#24283b", text:"#c0caf5", textSecondary:"#a9b1d6", accent:"#7aa2f7", border:"rgba(192,202,245,0.10)" },
    catppuccinMocha: { bg:"#1e1e2e", surface:"#181825", raised:"#313244", text:"#cdd6f4", textSecondary:"#bac2de", accent:"#cba6f7", border:"rgba(205,214,244,0.10)" },
    catppuccinLatte: { bg:"#eff1f5", surface:"#e6e9ef", raised:"#dce0e8", text:"#4c4f69", textSecondary:"#6c6f85", accent:"#8839ef", border:"rgba(76,79,105,0.12)" },
    gruvboxDark:     { bg:"#282828", surface:"#1d2021", raised:"#3c3836", text:"#ebdbb2", textSecondary:"#d5c4a1", accent:"#d79921", border:"rgba(235,219,178,0.10)" },
    gruvboxLight:    { bg:"#fbf1c7", surface:"#f2e5bc", raised:"#ebdbb2", text:"#3c3836", textSecondary:"#665c54", accent:"#b57614", border:"rgba(60,56,54,0.12)" },
    solarizedDark:   { bg:"#002b36", surface:"#073642", raised:"#0a4757", text:"#fdf6e3", textSecondary:"#93a1a1", accent:"#268bd2", border:"rgba(253,246,227,0.10)" },
    solarizedLight:  { bg:"#fdf6e3", surface:"#eee8d5", raised:"#e4dec3", text:"#073642", textSecondary:"#586e75", accent:"#268bd2", border:"rgba(7,54,66,0.12)" },
    rosePine:        { bg:"#191724", surface:"#1f1d2e", raised:"#26233a", text:"#e0def4", textSecondary:"#908caa", accent:"#ebbcba", border:"rgba(224,222,244,0.10)" },
    monokai:         { bg:"#272822", surface:"#1d1e19", raised:"#3e3d32", text:"#f8f8f2", textSecondary:"#cfcfc2", accent:"#f92672", border:"rgba(248,248,242,0.10)" },
    midnight:        { bg:"#000000", surface:"#0a0a0a", raised:"#161616", text:"#ffffff", textSecondary:"#b0b0b0", accent:"#ff0033", border:"rgba(255,255,255,0.08)" },
    sepia:           { bg:"#f4ecd8", surface:"#ede4cb", raised:"#e3d8b8", text:"#5b4636", textSecondary:"#7c6b58", accent:"#9a6a3a", border:"rgba(91,70,54,0.14)" },
  };

  const YT_PAINT_RULES = `
    /* Page canvas */
    html, body, ytd-app, #content.ytd-app, ytd-page-manager,
    ytd-browse, ytd-search, ytd-watch-flexy, ytd-shorts,
    ytd-two-column-browse-results-renderer, ytd-rich-grid-renderer,
    ytd-section-list-renderer, ytd-item-section-renderer,
    ytd-watch-next-secondary-results-renderer,
    #primary.ytd-watch-flexy, #secondary.ytd-watch-flexy,
    #columns.ytd-browse, #contents.ytd-rich-grid-renderer,
    tp-yt-app-drawer #contentContainer, tp-yt-app-drawer #scrim {
      background-color: var(--yqs-yt-bg) !important;
      color: var(--yqs-yt-text) !important;
    }

    /* Header / sidebar / menus / overlay surfaces */
    ytd-masthead, #masthead, #masthead-container, #frosted-glass.ytd-app,
    ytd-mini-guide-renderer, ytd-guide-renderer, #guide-content,
    tp-yt-app-drawer, tp-yt-app-drawer #contentContainer.tp-yt-app-drawer,
    ytd-popup-container, tp-yt-paper-dialog, ytd-multi-page-menu-renderer,
    ytd-menu-popup-renderer, tp-yt-paper-listbox, ytd-engagement-panel-section-list-renderer,
    ytd-comments, #comments, ytd-comments-header-renderer {
      background-color: var(--yqs-yt-surface) !important;
      color: var(--yqs-yt-text) !important;
    }

    /* Raised surfaces — chips, cards, hover states, inputs */
    yt-chip-cloud-chip, ytd-feed-filter-chip-bar-renderer yt-chip-cloud-chip,
    ytd-rich-item-renderer #dismissible, ytd-video-renderer,
    ytd-compact-video-renderer, ytd-playlist-renderer,
    ytd-comment-thread-renderer, ytd-comment-renderer,
    ytd-watch-metadata, #above-the-fold.ytd-watch-metadata,
    ytd-merch-shelf-renderer, ytd-shelf-renderer,
    #search-input, ytd-searchbox #container.ytd-searchbox {
      background-color: var(--yqs-yt-raised) !important;
      color: var(--yqs-yt-text) !important;
    }

    /* Text — primary + secondary */
    .ytd-app, ytd-rich-item-renderer, #video-title, .title.ytd-watch-metadata,
    yt-formatted-string, yt-attributed-string, .ytd-channel-name,
    #channel-name a, #text.ytd-channel-name a {
      color: var(--yqs-yt-text) !important;
    }
    #metadata-line, .ytd-video-meta-block, #subscribers,
    .ytd-comment-renderer #header-author,
    #info.ytd-watch-metadata, .ytd-watch-info-text {
      color: var(--yqs-yt-text-secondary) !important;
    }

    /* Accent — brand/CTA buttons */
    ytd-button-renderer.style-primary[is-paper-button] tp-yt-paper-button,
    ytd-button-renderer.style-primary tp-yt-paper-button,
    yt-button-renderer.style-primary tp-yt-paper-button,
    .ytSubscribeButtonViewModelSubscribeButton,
    yt-spec-button-shape-next[data-style="brand"] button,
    ytd-mini-subscribe-button-renderer {
      background-color: var(--yqs-yt-accent) !important;
      color: var(--yqs-yt-bg) !important;
    }
  `;

  function resolvePaletteColors(settings, enabled) {
    if (!settings?.applyPaletteOnYouTube || !enabled) return null;
    const key = settings.ytPalette || "system";
    if (key === "system") return null;
    let colors = null;
    if (key === "custom") {
      const c = settings.ytPaletteCustom;
      if (!c || typeof c !== "object") return null;
      colors = { ...c };
    } else {
      const preset = PRESETS_CONTENT[key];
      if (!preset) return null;
      colors = { ...preset };
    }
    const accent = settings.ytAccent;
    if (accent && accent !== "default") {
      colors.accent = String(accent).replace(/\s+/g, "").toLowerCase();
    }
    return colors;
  }

  function applyYtPalette(settings, enabled) {
    const existing = document.getElementById(YQS_PALETTE_STYLE_ID);
    const colors = resolvePaletteColors(settings, enabled);
    if (!colors) {
      if (existing) existing.remove();
      return;
    }
    const safeColors = {};
    for (const [slot, value] of Object.entries(colors)) {
      if (typeof value === "string" && SAFE_CSS_COLOR_RE.test(value.trim())) {
        safeColors[slot] = value.trim();
      }
    }
    if (Object.keys(safeColors).length === 0) {
      if (existing) existing.remove();
      return;
    }
    const lines = [":root {"];
    for (const [slot, value] of Object.entries(safeColors)) {
      const vars = YT_VAR_MAP_CONTENT[slot];
      if (!vars) continue;
      for (const v of vars) lines.push(`  ${v}: ${value} !important;`);
    }
    for (const [slot, value] of Object.entries(safeColors)) {
      const tokenName = slot === "textSecondary" ? "text-secondary" : slot;
      lines.push(`  --yqs-yt-${tokenName}: ${value};`);
    }
    lines.push("}");
    lines.push(YT_PAINT_RULES);
    const css = lines.join("\n");
    const target = existing || document.createElement("style");
    target.id = YQS_PALETTE_STYLE_ID;
    target.textContent = css;
    if (!existing) (document.head || document.documentElement).appendChild(target);
  }

  root.yqsPalette = {
    YQS_PALETTE_STYLE_ID,
    PRESETS_CONTENT,
    resolvePaletteColors,
    applyYtPalette,
  };
})(globalThis);
