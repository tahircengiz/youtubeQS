(() => {
  const BADGE_CLASS = "yqs-badge";
  const BADGE_ATTR = "data-yqs-id";
  const BADGE_STATE_ATTR = "data-yqs-state";
  const WATCH_PANEL_CLASS = "yqs-watch-panel";
  const HIDDEN_CLASS = "yqs-card-hidden";
  const DEBOUNCE_MS = 350;
  const MAX_BATCH_PER_REQUEST = 50;

  const WATCH_TITLE_SELECTORS = [
    "ytd-watch-metadata div#title h1",
    "ytd-watch-flexy div#title h1",
    "#above-the-fold #title h1",
    "ytd-watch-metadata h1.ytd-watch-metadata",
  ];

  const CARD_TAG_RE = /^(YTD-RICH-ITEM-RENDERER|YTD-VIDEO-RENDERER|YTD-GRID-VIDEO-RENDERER|YTD-COMPACT-VIDEO-RENDERER|YT-LOCKUP-VIEW-MODEL)$/;

  const THUMBNAIL_CHILD_SELECTOR = [
    "yt-thumbnail-view-model",
    "yt-collection-thumbnail-view-model",
    "ytd-thumbnail",
    "ytd-playlist-thumbnail",
    "yt-image",
    "img",
  ].join(",");

  const TITLE_ANCHOR_IDS = new Set(["video-title-link", "video-title", "title", "channel-name", "avatar-link", "author-text", "owner-name"]);
  const SHORTS_HREF_RE = /\/shorts\//;
  const WATCH_HREF_RE = /\/watch\?v=([A-Za-z0-9_-]{8,})/;

  const FACTOR_LABELS = {
    engagement: "Engagement",
    sentiment: "Like sentiment",
    discussion: "Discussion",
    channelPerf: "Channel perf.",
    channelTrust: "Channel trust",
    replayValue: "Most Replayed",
    descriptionQuality: "Description",
  };
  const FACTOR_ORDER = ["engagement", "sentiment", "discussion", "channelPerf", "channelTrust", "replayValue", "descriptionQuality"];

  console.log("[yqs] content script loaded on", location.href);

  // Inject the page-world heatmap extractor so we can read window.ytInitialData
  // (content scripts run in an isolated world). One-shot per document.
  (function injectHeatmapExtractor() {
    if (document.querySelector('script[data-yqs="heatmap-extractor"]')) return;
    try {
      const s = document.createElement("script");
      s.dataset.yqs = "heatmap-extractor";
      s.src = chrome.runtime.getURL("src/content/heatmap-extractor.js");
      s.onload = () => s.remove();
      (document.head || document.documentElement).appendChild(s);
    } catch (err) {
      console.warn("[yqs] heatmap extractor inject failed:", err);
    }
  })();

  // Inject the page-world player bridge so we can call YouTube's setPlaybackRate
  // (which lives as an expando on #movie_player, invisible from isolated world)
  // and have YouTube's own UI reflect the change. Same one-shot pattern.
  (function injectPlayerBridge() {
    if (document.querySelector('script[data-yqs="player-bridge"]')) return;
    try {
      const s = document.createElement("script");
      s.dataset.yqs = "player-bridge";
      s.src = chrome.runtime.getURL("src/content/player-bridge.js");
      s.onload = () => s.remove();
      (document.head || document.documentElement).appendChild(s);
    } catch (err) {
      console.warn("[yqs] player bridge inject failed:", err);
    }
  })();

  // Debounced re-score after a late heatmap arrives. The initial score request
  // for a freshly-opened watch page often races the heatmap-extractor: extractor
  // hasn't published yet when handleScoreRequest reads loadHeatmaps from cache,
  // so the response lacks valleyTimestamps and the watch panel renders without
  // valley controls. When we forward the heatmap to background and it gets
  // cached, we re-request the score for the current watch video so the panel
  // (and the valley listener) pick up the data without needing a page refresh.
  let pendingHeatmapRescore = null;

  window.addEventListener("message", (event) => {
    if (event.source !== window) return;
    const d = event.data;
    if (!d || d.source !== "yqs-heatmap" || !d.videoId) return;
    if (extensionContextDead || !isExtensionContextValid()) return;
    try {
      chrome.runtime.sendMessage({
        type: "HEATMAP_REPORT",
        videoId: d.videoId,
        present: !!d.present,
        markers: d.present ? d.markers : null,
      }, () => {
        const err = chrome.runtime.lastError;
        if (err && isContextInvalidatedError(err)) {
          markExtensionContextDead(err.message);
          return;
        }
        // Late heatmap retrofit: only re-score if (a) this is the watch
        // video we're on, AND (b) we haven't already received valleys for it
        // (idempotent — won't loop). 250ms debounce coalesces bursts.
        if (d.present && d.videoId === currentWatchVideoId() && !valleyRanges) {
          if (pendingHeatmapRescore) clearTimeout(pendingHeatmapRescore);
          pendingHeatmapRescore = setTimeout(() => {
            pendingHeatmapRescore = null;
            requestScores([d.videoId]);
          }, 250);
        }
      });
    } catch (e) {
      if (isContextInvalidatedError(e)) markExtensionContextDead(e.message);
    }
  });

  // ===== Settings cache (read from chrome.storage.sync) =====

  let settings = {
    hideFilterEnabled: false,
    hideBelowScore: 40,
    hideLowConfidence: false,
    watchPanelCollapsed: false,
    hideWatched: false,
    dimWatched: false,
    hideWatchedThreshold: 90,
    blockedChannels: [],
    favoriteChannels: [],
    enableSponsorTimeline: true,
    showRealWatchTime: true,
    highlightTopInFeed: true,
    showHeatmapChapters: true,
    autoSkipSponsorSegments: false,
    valleyAutoSpeedEnabled: false,
    valleyAutoSpeedRate: 1.25,
    valleyAutoSpeedNormalRate: 1.0,
    badgeBgOpacity: 1.0,
    badgeTextColor: "#ffffff",
    badgeTextSize: 12,
    subtitleEnabled: false,
    subtitleFontFamily: "system",
    subtitleFontSize: 24,
    subtitleFontWeight: 600,
    subtitleTextColor: "#ffffff",
    subtitleBgColor: "#000000",
    subtitleBgOpacity: 0.75,
    subtitleStyle: "box",
    subtitleShadow: true,
    subtitleEdgeType: "drop-shadow",
    subtitleEdgeColor: "#000000",
    subtitleEdgeSize: 2,
    subtitlePosition: { x: 0.5, y: 0.88 },
    subtitleMaxWidth: 84,
    seekButtonsEnabled: true,
    seekSeconds: 5,
  };

  // Pushes the user-tunable badge styling into CSS custom properties on the
  // document root. badge.css reads these vars so changes apply instantly
  // across every badge without re-rendering. Called on initial settings load
  // and on every storage.onChanged event.
  function applyBadgeStyle() {
    const root = document.documentElement;
    if (!root) return;
    const op = Math.max(0.2, Math.min(1, Number(settings.badgeBgOpacity ?? 1)));
    const color = typeof settings.badgeTextColor === "string" && /^#[0-9a-f]{6}$/i.test(settings.badgeTextColor)
      ? settings.badgeTextColor : "#ffffff";
    const sizePx = Math.max(10, Math.min(20, Number(settings.badgeTextSize ?? 12)));
    try {
      root.style.setProperty("--yqs-badge-bg-opacity", String(op));
      root.style.setProperty("--yqs-badge-text-color", color);
      root.style.setProperty("--yqs-badge-text-size", sizePx + "px");
    } catch {}
  }

  // ===== YouTube palette injection =====
  // Materializes the user's selected theme preset into a <style> element on
  // <head> that overrides YouTube's --yt-spec-* design tokens. We re-import
  // the palette catalog from shared/themes.js via a dynamic ESM-ish path:
  // content scripts can't use static `import` so we inline the build
  // pipeline (the catalog is small — ~30 lines of data + a builder).
  //
  // Inlining keeps the catalog identical to shared/themes.js. If you edit
  // one, copy the relevant slice to the other. Single source of truth lives
  // in shared/themes.js (used by options + popup), this is the runtime
  // mirror so we don't pull a whole ESM loader into the content world.
  const YQS_PALETTE_STYLE_ID = "yqs-yt-palette-override";
  const YT_VAR_MAP_CONTENT = {
    bg:            ["--yt-spec-base-background", "--yt-spec-general-background-a", "--yt-spec-general-background-b"],
    surface:       ["--yt-spec-raised-background", "--yt-spec-menu-background"],
    raised:        ["--yt-spec-additive-background", "--yt-spec-inverted-background"],
    text:          ["--yt-spec-text-primary", "--yt-spec-text-primary-inverse"],
    textSecondary: ["--yt-spec-text-secondary"],
    accent:        ["--yt-spec-call-to-action", "--yt-spec-call-to-action-inverse", "--yt-spec-brand-background-primary", "--yt-spec-themed-blue"],
    border:        ["--yt-spec-10-percent-layer", "--yt-spec-outline"],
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
  function resolvePaletteColors() {
    if (!settings.applyPaletteOnYouTube || !extensionEnabled()) return null;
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
  // Direct paint surfaces — YT hardcodes background-color on these instead of
  // reading our overridden CSS vars, so we re-paint them with !important on
  // top. Grouped by which palette slot they should pick up.
  //
  // bg = page canvas, surface = header/sidebar/menus, raised = cards/chips,
  // text = primary text, accent = brand buttons.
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

  function applyYtPalette() {
    const existing = document.getElementById(YQS_PALETTE_STYLE_ID);
    const colors = resolvePaletteColors();
    if (!colors) {
      if (existing) existing.remove();
      return;
    }
    const lines = [":root {"];
    for (const [slot, value] of Object.entries(colors)) {
      const vars = YT_VAR_MAP_CONTENT[slot];
      if (!vars) continue;
      for (const v of vars) lines.push(`  ${v}: ${value} !important;`);
    }
    for (const [slot, value] of Object.entries(colors)) {
      // Use camelCase → kebab for textSecondary so CSS selectors stay readable.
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
  const yqsHiddenCards = new Set();
  const WATCHED_CLASS = "yqs-card-watched-hidden";
  const PARTIAL_CLASS = "yqs-card-partial-watched";
  const BLOCKED_CLASS = "yqs-card-channel-blocked";
  const TOP3_ATTR = "data-yqs-top3";
  const TOP3_MIN_SCORE = 70;
  const TOP3_COUNT = 3;
  const SKIPPABLE_SB_CATEGORIES = ["sponsor", "selfpromo", "intro", "outro", "interaction", "preview", "filler"];
  // Categories that the player-bar auto-skip toggle will jump past when enabled.
  // Intentionally narrow: paid sponsor reads + creator self-promo (membership,
  // Patreon, merch). Intros/outros/recaps stay watchable — many viewers value
  // those for context.
  const AUTO_SKIP_CATEGORIES = ["sponsor", "selfpromo"];

  // ===== Master switch (popup "Eklenti etkin", options "Eklenti açık") =====
  // Off: the extension leaves YouTube as it is: no badges, score requests,
  // card classes, watch panel, player tools, subtitle overlay or palette.
  // On again: the next scan brings everything back without a reload.
  function extensionEnabled() {
    return settings.enabled !== false;
  }

  function removeExtensionUi() {
    removeAllBadges();
    const cardClasses = [HIDDEN_CLASS, BLOCKED_CLASS, WATCHED_CLASS, PARTIAL_CLASS];
    document.querySelectorAll(cardClasses.map((c) => "." + c).join(", ")).forEach((card) => {
      card.classList.remove(...cardClasses);
    });
    yqsHiddenCards.clear();
    clearAllTop3();
    document.querySelectorAll("." + WATCH_PANEL_CLASS
      + ", .yqs-autoskip-btn, .yqs-valleyspeed-btn, .yqs-subtitle-btn, .yqs-seek-btn")
      .forEach((el) => el.remove());
    clearSponsorTimeline();
    lastWatchId = null;
  }

  // ===== "Nerede gösterilsin" toggles (options → showOn*) =====
  // The toggle that governs thumbnail badges on the current page. Feed pages
  // (/feed/subscriptions, /feed/history, …) follow "Ana sayfa"; on /watch the
  // thumbnails are the recommendations ("Önerilen"). Pages with no toggle of
  // their own (playlist, hashtag, …) always show badges. The watch panel has
  // its own toggle, showOnWatch (see applyWatchPanelCollapse).
  function badgeToggleForPath(pathname) {
    if (pathname === "/watch") return "showOnSidebar";
    if (pathname === "/results") return "showOnSearch";
    if (pathname === "/" || pathname.startsWith("/feed/")) return "showOnHome";
    if (/^\/(@|channel\/|c\/|user\/)/.test(pathname)) return "showOnChannel";
    return null;
  }

  function badgesEnabledHere() {
    const key = badgeToggleForPath(location.pathname);
    return !key || settings[key] !== false;
  }

  function removeAllBadges() {
    document.querySelectorAll("." + BADGE_CLASS).forEach((badge) => {
      const link = badge.parentElement;
      const card = findCardContainer(badge);
      if (card) {
        card.classList.remove(HIDDEN_CLASS, BLOCKED_CLASS);
        yqsHiddenCards.delete(card);
      }
      if (link) {
        link.removeAttribute(BADGE_ATTR);
        link.removeAttribute(TOP3_ATTR);
      }
      badge.remove();
    });
    pendingBadges.clear();
    restoreAllDearrowThumbnails();  // they come with the score behind the badge
  }

  function reapplyAllFiltersOnAll() {
    if (!extensionEnabled()) { removeExtensionUi(); return; }
    // A showOn* toggle or the master switch may have changed: drop the badges
    // where they are now off, and rescan so whatever is on comes back (the
    // watch panel and player tools too, even where badges are off).
    if (!badgesEnabledHere()) removeAllBadges();
    scheduleScan();
    reapplyHideFilter();
    applyWatchPanelCollapse();
    if (!settings.useDeArrowThumbnails) restoreAllDearrowThumbnails();
    document.querySelectorAll("." + BADGE_CLASS).forEach((badge) => {
      const data = badge.__yqsData;
      const card = findCardContainer(badge);
      if (data && card) applyBlockedClass(card, data.channelId);
      const altThumb = data?.details?.dearrow?.alternativeThumbnail;
      if (settings.useDeArrowThumbnails && altThumb) {
        applyDearrowThumbnail(badge, badge.parentElement.getAttribute(BADGE_ATTR), altThumb);
      }
      if (data) {
        const isFav = data.channelId && (settings.favoriteChannels || []).includes(data.channelId);
        if (isFav) badge.setAttribute("data-yqs-fav", "true"); else badge.removeAttribute("data-yqs-fav");
        if (data.score !== null && data.score !== undefined && !data.error && !data.unscorable) {
          badge.innerHTML = isFav
            ? '<span class="yqs-fav-star">★</span><span class="yqs-score-num">' + data.score + '</span>'
            : '<span class="yqs-score-num">' + data.score + '</span>';
        }
      }
    });
    // Cards the watched filter already marked are re-checked even where
    // isThumbnailLink fails them: a hidden card is display: none, so its
    // link has no size, and a dimmed one may be far from the viewport.
    document.querySelectorAll("." + WATCHED_CLASS + ", ." + PARTIAL_CLASS).forEach((card) => {
      applyWatchedClass(card, getWatchedProgress(card));
    });
    const links = document.querySelectorAll("a[href*='/watch?v=']");
    for (const link of links) {
      if (!isThumbnailLink(link)) continue;
      const card = findCardContainer(link);
      const pct = getWatchedProgress(link);
      applyWatchedClass(card, pct);
    }
    scheduleTop3Recompute();
    document.querySelectorAll(".yqs-autoskip-btn").forEach(updateAutoSkipButtonState);
    document.querySelectorAll(".yqs-valleyspeed-btn").forEach(updateValleyButtonState);
    document.querySelectorAll(".yqs-subtitle-btn").forEach(updateSubtitleButtonState);
    updateSeekButtonLabels();
    ensureSeekButtons();
  }

  // blockedChannels / favoriteChannels live in their own sync chunks
  // (shared/channel-lists.js), so they come from the service worker. A copy
  // still inside yqs_settings from v0.4.0 and earlier is ignored here.
  function applyStoredSettings(stored) {
    const { blockedChannels, favoriteChannels, ...rest } = stored || {};
    Object.assign(settings, rest);
  }

  // Mirrors isChannelListKey in shared/channel-lists.js.
  function isChannelListKey(key) {
    return key.startsWith("yqs_blocked_") || key.startsWith("yqs_favorites_");
  }

  function loadChannelLists() {
    if (!isExtensionContextValid()) return;
    try {
      chrome.runtime.sendMessage({ type: "GET_CHANNEL_LISTS" }, (response) => {
        const lastErr = chrome.runtime.lastError;
        if (lastErr) {
          if (isContextInvalidatedError(lastErr)) markExtensionContextDead(lastErr.message);
          return;
        }
        if (!response || !response.ok) {
          console.warn("[yqs] GET_CHANNEL_LISTS failed:", response?.error);
          return;
        }
        settings.blockedChannels = response.lists?.blockedChannels || [];
        settings.favoriteChannels = response.lists?.favoriteChannels || [];
        reapplyAllFiltersOnAll();
      });
    } catch (err) {
      if (isContextInvalidatedError(err)) markExtensionContextDead(err.message);
    }
  }

  chrome.storage.sync.get("yqs_settings", (res) => {
    applyStoredSettings(res?.yqs_settings);
    applyBadgeStyle();
    applyYtPalette();
    applySubtitleStateFromSettings();
    reapplyAllFiltersOnAll();
    loadChannelLists();
  });
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "sync") return;
    if (Object.keys(changes).some(isChannelListKey)) loadChannelLists();
    if (!changes.yqs_settings) return;
    applyStoredSettings(changes.yqs_settings.newValue);
    applyBadgeStyle();
    applyYtPalette();
    applySubtitleStateFromSettings();
    reapplyAllFiltersOnAll();
  });

  function applyWatchPanelCollapse() {
    document.querySelectorAll("." + WATCH_PANEL_CLASS).forEach((panel) => {
      panel.classList.toggle("yqs-collapsed", !!settings.watchPanelCollapsed);
      // "İzleme sayfası" off only hides the panel. It stays in the DOM because
      // the score request it starts also feeds the player tools (sponsor
      // timeline, auto-skip, valley speed).
      panel.classList.toggle("yqs-wp-off", settings.showOnWatch === false);
    });
  }

  function toggleWatchPanelCollapsed() {
    const next = !settings.watchPanelCollapsed;
    settings.watchPanelCollapsed = next;
    chrome.storage.sync.get("yqs_settings", (res) => {
      const current = res?.yqs_settings || {};
      chrome.storage.sync.set({ yqs_settings: { ...current, watchPanelCollapsed: next } });
    });
    applyWatchPanelCollapse();
  }

  document.addEventListener("click", (e) => {
    const btn = e.target.closest(".yqs-wp-toggle");
    if (!btn) return;
    e.preventDefault();
    e.stopPropagation();
    toggleWatchPanelCollapsed();
  }, true);

  // Watch-panel inline speed selectors (dual: normal + boost rates).
  document.addEventListener("change", (e) => {
    const t = e.target;
    if (!t || !t.hasAttribute) return;
    if (t.hasAttribute("data-yqs-valley-normal")) setValleyNormalRate(t.value);
    else if (t.hasAttribute("data-yqs-valley-boost")) setValleyBoostRate(t.value);
  }, true);

  // Subtitle quick-action buttons in the watch panel.
  document.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-yqs-sub-action]");
    if (!btn) return;
    e.preventDefault();
    e.stopPropagation();
    const action = btn.getAttribute("data-yqs-sub-action");
    if (action === "toggle") toggleSubtitleEnabled();
    else if (action === "size-up") adjustSubtitleFontSize(+2);
    else if (action === "size-down") adjustSubtitleFontSize(-2);
    else if (action === "pos-top") setSubtitlePosition("top");
    else if (action === "pos-mid") setSubtitlePosition("mid");
    else if (action === "pos-bot") setSubtitlePosition("bot");
  }, true);

  // ===== Utilities =====

  function escapeHtml(str) {
    if (str === null || str === undefined) return "";
    return String(str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  // ===== Extension-context guard =====
  // When the user reloads the extension in chrome://extensions, every existing
  // content script (this file) keeps running but its chrome.runtime/storage
  // handles are dead. Without a guard, every MutationObserver tick floods the
  // console with "Extension context invalidated" warnings AND the user just
  // sees badges stuck on "loading". We detect the state, stop trying, and
  // show a one-shot banner asking them to refresh the page.

  let extensionContextDead = false;

  function isExtensionContextValid() {
    if (extensionContextDead) return false;
    try {
      // chrome.runtime.id throws (or returns undefined) once the extension
      // host process the content script belongs to has been torn down.
      return !!(chrome.runtime && chrome.runtime.id);
    } catch {
      extensionContextDead = true;
      return false;
    }
  }

  function markExtensionContextDead(reason) {
    if (extensionContextDead) return;
    extensionContextDead = true;
    console.warn("[yqs] extension context invalidated — page refresh needed.", reason || "");
    showExtensionReloadedBanner();
  }

  function isContextInvalidatedError(err) {
    const msg = err && (err.message || String(err));
    return typeof msg === "string"
      && /Extension context invalidated|message port closed|Extension manifest must request permission/i.test(msg);
  }

  function showExtensionReloadedBanner() {
    if (document.querySelector(".yqs-stale-banner")) return;
    const banner = document.createElement("div");
    banner.className = "yqs-stale-banner";
    banner.innerHTML = `
      <span class="yqs-stale-icon" aria-hidden="true">⚠️</span>
      <span class="yqs-stale-msg"><strong>youtubeQS güncellendi.</strong> Skorların yüklenmesi için sayfayı yenileyin.</span>
      <button class="yqs-stale-reload" type="button">Sayfayı yenile</button>
      <button class="yqs-stale-close" type="button" aria-label="Kapat">×</button>
    `;
    banner.querySelector(".yqs-stale-reload").addEventListener("click", () => location.reload());
    banner.querySelector(".yqs-stale-close").addEventListener("click", () => banner.remove());
    (document.body || document.documentElement).appendChild(banner);
  }

  function extractVideoId(href) {
    if (!href) return null;
    const m = href.match(WATCH_HREF_RE);
    return m ? m[1] : null;
  }

  function formatCount(n) {
    if (n === null || n === undefined || isNaN(n)) return "—";
    if (n >= 1e9) return (n / 1e9).toFixed(1) + "B";
    if (n >= 1e6) return (n / 1e6).toFixed(1) + "M";
    if (n >= 1e3) return (n / 1e3).toFixed(1) + "K";
    return String(n);
  }

  function formatDuration(sec) {
    if (!sec || isNaN(sec)) return null;
    const h = Math.floor(sec / 3600);
    const m = Math.floor((sec % 3600) / 60);
    const s = sec % 60;
    if (h > 0) return `${h}:${String(m).padStart(2,"0")}:${String(s).padStart(2,"0")}`;
    return `${m}:${String(s).padStart(2,"0")}`;
  }

  // Inline SVG sparkline for the channel hover card. Fixed 0–100 vertical
  // range so cross-channel comparisons look consistent. Color = trend slope.
  function buildSparklineHTML(values) {
    if (!Array.isArray(values) || values.length < 2) return "";
    const w = 92, h = 22;
    const n = values.length;
    const step = w / (n - 1);
    const pts = values.map((v, i) => {
      const x = (i * step).toFixed(1);
      const y = (h - (Math.max(0, Math.min(100, v)) / 100) * h).toFixed(1);
      return `${x},${y}`;
    }).join(" ");
    const last = values[n - 1];
    const lastY = (h - (Math.max(0, Math.min(100, last)) / 100) * h).toFixed(1);
    const slope = values[n - 1] - values[0];
    const stroke = slope > 5 ? "#4ad167" : slope < -5 ? "#ef6755" : "#bbb";
    const title = `Son ${n} skor: ${values.join(" → ")}`;
    return `
      <svg class="yqs-cc-spark" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" role="img" aria-label="${escapeHtml(title)}">
        <title>${escapeHtml(title)}</title>
        <polyline points="${pts}" fill="none" stroke="${stroke}" stroke-width="1.5" stroke-linejoin="round"/>
        <circle cx="${w}" cy="${lastY}" r="2.2" fill="${stroke}"/>
      </svg>
    `;
  }

  // Heuristic: is this video "music-like" (music video, concert, lyric video,
  // live album, etc.) where uniform 1× playback is the desired experience?
  // Valley auto-speed would butcher musical structure, so we suppress it.
  //
  // Signals (both already in cache, no extra API calls):
  //   1. videoCategoryId === "10" → YouTube's official "Music" category. ~98%
  //      reliable; creators select this when uploading.
  //   2. Any video/channel topic URL containing "music" or "concert" — catches
  //      videos creators miscategorized as People & Blogs / Entertainment.
  //
  // False-positive cost is low: user can still manually speed up via YT's own
  // playback menu. False-negative cost is mild annoyance + a YT menu reset.
  function isMusicLikeContent(data) {
    if (!data) return false;
    if (data?.details?.categoryId === "10") return true;
    const topics = [
      ...(data.videoTopics || []),
      ...(data.channelTopics || []),
    ];
    for (const t of topics) {
      if (typeof t !== "string") continue;
      // Wikipedia topic URLs like /wiki/Music, /wiki/Pop_music, /wiki/Concert,
      // /wiki/Hip_hop_music, /wiki/Music_video, /wiki/Live_album.
      if (/\/wiki\/[^?#]*[Mm]usic/.test(t)) return true;
      if (/\/wiki\/Concert(_|$)/.test(t)) return true;
    }
    return false;
  }

  // Computes the "real" watch time after stripping SponsorBlock segments that
  // a viewer would normally skip (sponsor reads, intros, outros, interaction
  // begs, recaps, filler). Music-offtopic stays in — in non-music videos it
  // often is content. Returns null when nothing meaningful would be saved.
  function realWatchTime(durSec, sb) {
    if (!durSec || durSec <= 0) return null;
    if (!sb || !sb.byCategory) return null;
    let skip = 0;
    for (const cat of SKIPPABLE_SB_CATEGORIES) {
      skip += sb.byCategory[cat]?.seconds || 0;
    }
    if (skip < 10) return null;
    const real = Math.max(0, durSec - skip);
    return { realSec: Math.round(real), savedSec: Math.round(skip) };
  }

  function confidenceLabel(tier) {
    return tier === "high" ? "Yüksek güven"
      : tier === "medium" ? "Orta güven"
      : tier === "low" ? "Düşük güven" : "Güven bilinmiyor";
  }

  function countryFlag(code) {
    if (!code || typeof code !== "string" || code.length !== 2) return "";
    const c = code.toUpperCase();
    if (!/^[A-Z]{2}$/.test(c)) return "";
    const A = 0x1F1E6;
    try {
      return String.fromCodePoint(A + c.charCodeAt(0) - 65, A + c.charCodeAt(1) - 65);
    } catch {
      return "";
    }
  }

  function parseTopicUrl(url) {
    if (!url || typeof url !== "string") return null;
    const m = url.match(/\/wiki\/([^/?#]+)/);
    if (!m) return null;
    try {
      const decoded = decodeURIComponent(m[1]);
      return decoded.replace(/_/g, " ").replace(/\s+\([^)]*\)\s*$/, "").trim();
    } catch {
      return null;
    }
  }

  function uniqueTopics(urls, limit = 3) {
    if (!Array.isArray(urls) || urls.length === 0) return [];
    const seen = new Set();
    const out = [];
    for (const u of urls) {
      const name = parseTopicUrl(u);
      if (!name) continue;
      const key = name.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(name);
      if (out.length >= limit) break;
    }
    return out;
  }

  function isShortsLink(anchor) {
    return SHORTS_HREF_RE.test(anchor.getAttribute("href") || "");
  }

  // Skip thumbnails that are far outside the viewport. Long YouTube feeds can
  // have 100+ off-screen cards; scanning them all on every mutation wastes API
  // quota and slows scoring of cards the user actually sees. The margin lets
  // us pre-score cards just outside the viewport so they're ready when the
  // user scrolls.
  const VIEWPORT_PRESCAN_MARGIN = 600;

  function isNearViewport(rect) {
    return rect.bottom > -VIEWPORT_PRESCAN_MARGIN
        && rect.top < window.innerHeight + VIEWPORT_PRESCAN_MARGIN;
  }

  function isThumbnailLink(anchor) {
    if (TITLE_ANCHOR_IDS.has(anchor.id)) return false;
    if (anchor.closest("h1, h2, h3, h4, ytd-channel-name, #channel-name, #text-container")) return false;
    const rect = anchor.getBoundingClientRect();
    if (rect.width < 100 || rect.height < 60) return false;
    const ratio = rect.width / rect.height;
    if (ratio < 1.2 || ratio > 2.5) return false;
    if (!isNearViewport(rect)) return false;
    if (!anchor.querySelector(THUMBNAIL_CHILD_SELECTOR)) return false;
    return true;
  }

  function findCardContainer(el) {
    let card = null;
    let cur = el.parentElement;
    while (cur && cur.tagName !== "BODY") {
      if (CARD_TAG_RE.test(cur.tagName)) card = cur;
      cur = cur.parentElement;
    }
    return card;
  }

  function getWatchedProgress(thumbLink) {
    const candidates = thumbLink.querySelectorAll(
      "#progress, .ytd-thumbnail-overlay-resume-playback-renderer #progress, " +
      // 2026-11 markup: one segment whose inline width is the watched share.
      ".ytThumbnailOverlayProgressBarHostWatchedProgressBarSegment, " +
      ".ytThumbnailOverlayProgressBarHostWatchedProgressBarSegmentFilled, " +
      ".YtThumbnailOverlayProgressBarHostWatchedProgressBarSegmentFilled"
    );
    for (const el of candidates) {
      const w = el.style.width || "";
      const pct = parseFloat(w);
      if (!isNaN(pct) && pct > 0) return pct;
      const attr = el.getAttribute("progress") || el.dataset.progress;
      if (attr) {
        const p = parseFloat(attr);
        if (!isNaN(p)) return p * (p <= 1 ? 100 : 1);
      }
    }
    return 0;
  }

  function applyWatchedClass(card, pct) {
    if (!card) return;
    card.classList.remove(WATCHED_CLASS, PARTIAL_CLASS);
    // Every video in the watch history has been watched: filtering there
    // would only empty the page.
    if (location.pathname === "/feed/history") return;
    if (pct >= (settings.hideWatchedThreshold || 90)) {
      if (settings.hideWatched) card.classList.add(WATCHED_CLASS);
      else if (settings.dimWatched) card.classList.add(PARTIAL_CLASS);
    } else if (pct > 5 && settings.dimWatched) {
      card.classList.add(PARTIAL_CLASS);
    }
  }

  function applyBlockedClass(card, channelId) {
    if (!card) return;
    if (channelId && (settings.blockedChannels || []).includes(channelId)) {
      card.classList.add(BLOCKED_CLASS);
    } else {
      card.classList.remove(BLOCKED_CLASS);
    }
  }

  function shouldHide(data) {
    if (!settings.hideFilterEnabled) return false;
    if (data.score === null || data.score === undefined) return false;
    if (data.score < settings.hideBelowScore) return true;
    if (settings.hideLowConfidence && data.confidenceTier === "low") return true;
    return false;
  }

  function applyHideFilter(badge, data) {
    const card = findCardContainer(badge);
    if (!card) return;
    if (shouldHide(data)) {
      card.classList.add(HIDDEN_CLASS);
      yqsHiddenCards.add(card);
      card.__yqsData = data;
    } else {
      card.classList.remove(HIDDEN_CLASS);
      yqsHiddenCards.delete(card);
    }
  }

  function reapplyHideFilter() {
    for (const card of [...yqsHiddenCards]) {
      const data = card.__yqsData;
      if (!data) {
        card.classList.remove(HIDDEN_CLASS);
        yqsHiddenCards.delete(card);
        continue;
      }
      if (!shouldHide(data)) {
        card.classList.remove(HIDDEN_CLASS);
        yqsHiddenCards.delete(card);
      }
    }
    document.querySelectorAll("." + BADGE_CLASS).forEach((badge) => {
      const data = badge.__yqsData;
      if (!data) return;
      if (shouldHide(data)) applyHideFilter(badge, data);
    });
  }

  // ===== HTML tooltip =====

  let tooltipEl = null;
  let hideTooltipTimer = null;
  function ensureTooltipEl() {
    if (tooltipEl && document.body.contains(tooltipEl)) return tooltipEl;
    tooltipEl = document.createElement("div");
    tooltipEl.id = "yqs-tooltip";
    document.body.appendChild(tooltipEl);
    return tooltipEl;
  }

  function buildFactorRowsHTML(factors, used, effectiveWeights) {
    const rows = [];
    for (const key of FACTOR_ORDER) {
      const f = factors?.[key];
      const score = f?.score;
      const has = score !== null && score !== undefined;
      const pct = has ? Math.max(0, Math.min(100, score)) : 0;
      const weight = effectiveWeights?.[key];
      const weightLabel = weight ? ` ${Math.round(weight * 100)}%` : "";
      rows.push(`
        <div class="yqs-tt-factor" data-missing="${has ? "false" : "true"}">
          <span class="yqs-tt-factor-label">${escapeHtml(FACTOR_LABELS[key])}${weightLabel}</span>
          <span class="yqs-tt-factor-bar"><span class="yqs-tt-factor-fill" style="width:${pct}%"></span></span>
          <span class="yqs-tt-factor-val">${has ? Math.round(score) : "—"}</span>
        </div>
      `);
    }
    return rows.join("");
  }

  function buildTooltipHTML(data) {
    if (!data) return "";
    if (data.error) {
      const msg = data.error === "NO_API_KEY" ? "API key girilmemiş — ayarlardan ekleyin"
        : data.error === "QUOTA_EXCEEDED" ? "Günlük API quota aşıldı"
        : "Veri çekilemedi";
      return `<div class="yqs-tt-title">⚠️ Hata</div><div class="yqs-tt-channel">${escapeHtml(msg)}</div>`;
    }

    const tier = data.tier || "gray";
    const scoreText = data.score !== null && data.score !== undefined ? String(data.score)
      : data.unscorable === "LIVE" ? "LIVE"
      : data.unscorable === "LOW_VIEWS" ? "—"
      : "—";

    const confTier = data.confidenceTier || "low";
    const confLabel = confidenceLabel(confTier);
    const confValue = typeof data.confidence === "number" ? data.confidence : "?";

    const factors = data.details?.factors;
    const effectiveWeights = data.details?.effectiveWeights;
    const used = data.details?.usedFactors;

    const clickbait = data.details?.clickbait;
    let clickbaitHTML = "";
    if (clickbait && clickbait.tier !== "low") {
      const tierLabel = clickbait.tier === "high" ? "Yüksek" : "Orta";
      const tierColor = clickbait.tier === "high" ? "#ee8b6a" : "#f4cd6a";
      const topFlags = (clickbait.flags || []).slice(0, 3).map(f => `<div class="yqs-tt-penalty-reason">· ${escapeHtml(f.note)}</div>`).join("");
      clickbaitHTML = `<div class="yqs-tt-flag" style="color:${tierColor}">🎣 Clickbait riski: <strong>${tierLabel}</strong> (${clickbait.score}/100)${topFlags}</div>`;
    }

    const sb = data.details?.sponsorSummary;
    const durSec = data.details?.durationSec;
    const realTime = settings.showRealWatchTime ? realWatchTime(durSec, sb) : null;
    let sponsorHTML = "";
    if (sb && sb.segmentCount > 0) {
      const adSec = Math.round(sb.sponsorAdSeconds || 0);
      const adMin = Math.floor(adSec / 60), adS = adSec % 60;
      const adTime = adMin > 0 ? `${adMin}:${String(adS).padStart(2, "0")}` : `${adS}sn`;
      const pct = sb.sponsorAdPct ? Math.round(sb.sponsorAdPct * 100) : null;
      const color = (sb.sponsorAdPct || 0) >= 0.20 ? "#ee8b6a" : (sb.sponsorAdPct || 0) >= 0.08 ? "#f4cd6a" : "#aaa";
      const pctText = pct !== null ? ` (%${pct})` : "";
      if (sb.sponsorAdSeconds > 0) {
        sponsorHTML = `<div class="yqs-tt-flag" style="color:${color}">🛒 Sponsor/reklam: <strong>${adTime}</strong>${pctText}</div>`;
      } else if (sb.segmentCount > 0) {
        sponsorHTML = `<div class="yqs-tt-flag" style="color:#aaa">📍 ${sb.segmentCount} SB segment (intro/outro)</div>`;
      }
      if (realTime && durSec) {
        const realLabel = formatDuration(realTime.realSec);
        const savedLabel = formatDuration(realTime.savedSec);
        sponsorHTML += `<div class="yqs-tt-real-time">⏱ Gerçek izleme: <strong>${realLabel}</strong> · <span class="yqs-tt-saved">−${savedLabel} atlanabilir</span></div>`;
      }
    }

    const penalty = data.details?.penalties;
    let penaltyHTML = "";
    if (penalty && penalty.penalty > 0) {
      const items = penalty.reasons.map(r => `<div class="yqs-tt-penalty-reason">· ${escapeHtml(r.note)}</div>`).join("");
      penaltyHTML = `<div class="yqs-tt-penalty">⚠️ Toplam penaltı: −${penalty.penalty}${items}</div>`;
    }

    const ageDays = data.details?.ageDays;
    const ageLabel = ageDays !== null && ageDays !== undefined ? `${ageDays} gün önce` : null;

    let statsParts = [
      `📺 ${formatCount(data.viewCount)} view`,
      `👍 ${formatCount(data.likeCount)}`,
      `💬 ${formatCount(data.commentCount)}`,
    ];
    if (ageLabel) statsParts.push(`📅 ${ageLabel}`);

    let scorableInfoHTML = "";
    if (data.unscorable) {
      const reasons = {
        LIVE: "Canlı yayın — skor hesaplanamaz",
        LOW_VIEWS: "Yetersiz view (< 100)",
        INSUFFICIENT_DATA: "Yetersiz veri",
      };
      scorableInfoHTML = `<div class="yqs-tt-meta">ℹ ${escapeHtml(reasons[data.unscorable] || data.unscorable)}</div>`;
    }

    const flag = countryFlag(data.channelCountry);
    const videoTopics = uniqueTopics(data.videoTopics, 4);
    const channelTopics = uniqueTopics(data.channelTopics, 3);
    const allTopics = uniqueTopics([...(data.videoTopics || []), ...(data.channelTopics || [])], 4);
    const topicsHTML = allTopics.length > 0
      ? `<div class="yqs-tt-topics">${allTopics.map(t => `<span class="yqs-tt-topic">${escapeHtml(t)}</span>`).join("")}</div>`
      : "";

    return `
      <div class="yqs-tt-title">${escapeHtml(data.title || "—")}</div>
      <div class="yqs-tt-channel">${flag ? flag + " " : ""}${escapeHtml(data.channelTitle || "")}</div>
      ${topicsHTML}
      <div class="yqs-tt-score-row">
        <div class="yqs-tt-score" data-score-tier="${tier}">${scoreText}</div>
        <div class="yqs-tt-confidence">
          <div class="yqs-tt-confidence-label" data-tier="${confTier}">${confLabel}</div>
          <div>Güven: ${confValue}/100</div>
        </div>
      </div>
      <div class="yqs-tt-factors">${buildFactorRowsHTML(factors, used, effectiveWeights)}</div>
      ${clickbaitHTML}
      ${sponsorHTML}
      ${penaltyHTML}
      <div class="yqs-tt-stats">${statsParts.map(s => `<span>${s}</span>`).join("")}</div>
      ${scorableInfoHTML}
    `;
  }

  function positionTooltip(anchor) {
    const tt = ensureTooltipEl();
    const ar = anchor.getBoundingClientRect();
    tt.style.left = "0px";
    tt.style.top = "0px";
    const tr = tt.getBoundingClientRect();
    const margin = 8;
    let x = ar.left;
    let y = ar.bottom + margin;
    if (x + tr.width > window.innerWidth - 12) x = window.innerWidth - tr.width - 12;
    if (x < 12) x = 12;
    if (y + tr.height > window.innerHeight - 12) {
      const above = ar.top - tr.height - margin;
      y = above >= 12 ? above : Math.max(12, window.innerHeight - tr.height - 12);
    }
    tt.style.left = x + "px";
    tt.style.top = y + "px";
  }

  function showTooltip(badge) {
    const data = badge.__yqsData;
    if (!data) return;
    if (hideTooltipTimer) { clearTimeout(hideTooltipTimer); hideTooltipTimer = null; }
    const tt = ensureTooltipEl();
    tt.innerHTML = buildTooltipHTML(data);
    tt.setAttribute("data-visible", "true");
    positionTooltip(badge);
  }

  function hideTooltip() {
    if (!tooltipEl) return;
    if (hideTooltipTimer) return;
    hideTooltipTimer = setTimeout(() => {
      hideTooltipTimer = null;
      if (tooltipEl) tooltipEl.removeAttribute("data-visible");
    }, 80);
  }

  document.addEventListener("mouseover", (e) => {
    const badge = e.target.closest("." + BADGE_CLASS);
    if (!badge) return;
    showTooltip(badge);
  }, true);
  document.addEventListener("mouseout", (e) => {
    const badge = e.target.closest("." + BADGE_CLASS);
    if (!badge) return;
    const next = e.relatedTarget && e.relatedTarget.closest && e.relatedTarget.closest("." + BADGE_CLASS);
    if (next === badge) return;
    hideTooltip();
  }, true);
  window.addEventListener("scroll", hideTooltip, true);

  // ===== Thumbnail badges =====

  function ensureBadge(anchor, videoId) {
    if (anchor.getAttribute(BADGE_ATTR) === videoId) {
      return anchor.querySelector(":scope > ." + BADGE_CLASS);
    }
    const existing = anchor.querySelector(":scope > ." + BADGE_CLASS);
    if (existing) existing.remove();

    const badge = document.createElement("div");
    badge.className = BADGE_CLASS;
    badge.setAttribute(BADGE_STATE_ATTR, "loading");
    badge.textContent = "…";
    const cs = getComputedStyle(anchor);
    if (cs.position === "static") anchor.style.position = "relative";
    anchor.appendChild(badge);

    anchor.setAttribute(BADGE_ATTR, videoId);
    return badge;
  }

  function renderBadge(badge, data) {
    if (!badge) return;
    badge.__yqsData = data;

    if (!data || data.error) {
      badge.setAttribute(BADGE_STATE_ATTR, "error");
      badge.removeAttribute("data-score-tier");
      badge.removeAttribute("data-yqs-confidence");
      const err = data && data.error;
      if (err === "NO_API_KEY") badge.textContent = "?";
      else if (err === "QUOTA_EXCEEDED") badge.textContent = "!";
      else badge.textContent = "—";
      return;
    }
    if (data.unscorable) {
      badge.setAttribute(BADGE_STATE_ATTR, "data");
      badge.removeAttribute("data-score-tier");
      badge.removeAttribute("data-yqs-confidence");
      const labels = { LIVE: "LIVE", LOW_VIEWS: "—", INSUFFICIENT_DATA: "—" };
      badge.textContent = labels[data.unscorable] || "—";
      return;
    }
    badge.setAttribute(BADGE_STATE_ATTR, "data");
    if (data.tier) badge.setAttribute("data-score-tier", data.tier);
    else badge.removeAttribute("data-score-tier");
    if (data.confidenceTier) badge.setAttribute("data-yqs-confidence", data.confidenceTier);
    else badge.removeAttribute("data-yqs-confidence");
    const isFav = data.channelId && (settings.favoriteChannels || []).includes(data.channelId);
    if (isFav) badge.setAttribute("data-yqs-fav", "true"); else badge.removeAttribute("data-yqs-fav");
    badge.innerHTML = isFav
      ? '<span class="yqs-fav-star">★</span><span class="yqs-score-num">' + data.score + '</span>'
      : '<span class="yqs-score-num">' + data.score + '</span>';

    const card = findCardContainer(badge);
    applyBlockedClass(card, data.channelId);
    applyHideFilter(badge, data);
  }

  function findThumbnailLinks() {
    const candidates = document.querySelectorAll("a[href*='/watch?v=']");
    const out = [];
    for (const a of candidates) {
      if (isShortsLink(a)) continue;
      if (!isThumbnailLink(a)) continue;
      out.push(a);
    }
    return out;
  }

  const pendingBadges = new Map();

  // YouTube changes the URL right after yt-navigate-start but swaps the page
  // only around yt-navigate-finish (~0.7 s later). A scan in between would
  // apply the new page's showOn* toggle to the old page's cards, so card scans
  // wait for the navigation to finish.
  let ytNavigating = false;
  let ytNavigateTimer = null;
  function endYtNavigation() {
    clearTimeout(ytNavigateTimer);
    ytNavigating = false;
    scheduleScan();
  }
  document.addEventListener("yt-navigate-start", () => {
    ytNavigating = true;
    clearTimeout(ytNavigateTimer);
    ytNavigateTimer = setTimeout(endYtNavigation, 5000);  // in case finish never fires
  }, true);
  document.addEventListener("yt-navigate-finish", endYtNavigation, true);

  let scanLogged = false;
  function scanCards() {
    if (ytNavigating || !extensionEnabled()) return;
    const links = findThumbnailLinks();
    const toFetch = [];

    if (!scanLogged) {
      console.log("[yqs] first scan:", links.length, "thumbnail link(s) found");
      scanLogged = true;
    }

    // The showOn* toggle for this page only gates badges (and the score
    // requests behind them); the watched-video filter below still applies.
    const allowBadges = badgesEnabledHere();
    if (!allowBadges) removeAllBadges();

    for (const link of links) {
      const videoId = extractVideoId(link.getAttribute("href"));
      if (!videoId) continue;

      const card = findCardContainer(link);
      const watchedPct = getWatchedProgress(link);
      applyWatchedClass(card, watchedPct);
      if (!allowBadges) continue;

      const previousId = link.getAttribute(BADGE_ATTR);
      if (previousId === videoId) {
        const badge = link.querySelector(":scope > ." + BADGE_CLASS);
        if (badge && badge.getAttribute(BADGE_STATE_ATTR) === "data") continue;
        if (badge && badge.getAttribute(BADGE_STATE_ATTR) === "loading") continue;
      }
      const badge = ensureBadge(link, videoId);
      if (!badge) continue;
      const list = pendingBadges.get(videoId) || [];
      list.push(badge);
      pendingBadges.set(videoId, list);
      toFetch.push(videoId);
    }

    if (toFetch.length > 0) {
      const unique = [...new Set(toFetch)];
      console.log("[yqs] requesting scores for", unique.length, "video(s)");
      for (let i = 0; i < unique.length; i += MAX_BATCH_PER_REQUEST) {
        requestScores(unique.slice(i, i + MAX_BATCH_PER_REQUEST));
      }
    }
  }

  function requestScores(videoIds) {
    if (!extensionEnabled()) return;
    if (!isExtensionContextValid()) {
      showExtensionReloadedBanner();
      return;
    }
    try {
      chrome.runtime.sendMessage({ type: "SCORE_REQUEST", videoIds }, (response) => {
        const lastErr = chrome.runtime.lastError;
        if (lastErr) {
          if (isContextInvalidatedError(lastErr)) {
            markExtensionContextDead(lastErr.message);
            return;
          }
          console.warn("[yqs] sendMessage error:", lastErr.message);
          return;
        }
        if (!response || !response.ok) {
          console.warn("[yqs] SCORE_REQUEST failed:", response?.error, response?.code);
          return;
        }
        applyScores(response.scores || {});
      });
    } catch (err) {
      if (isContextInvalidatedError(err)) {
        markExtensionContextDead(err.message);
        return;
      }
      console.warn("[yqs] sendMessage threw:", err);
    }
  }

  const DEARROW_THUMB_BASE = "https://dearrow-thumb.ajay.app/api/v1/getThumbnail";

  function isDearrowThumbFor(img, videoId) {
    if (!img.src.startsWith(DEARROW_THUMB_BASE + "?")) return false;
    return new URL(img.src).searchParams.get("videoID") === videoId;
  }

  // YouTube reuses a card's <a> and <img> for another video. The img keeps the
  // video it was swapped for next to YouTube's URL, and YouTube's thumbnail
  // goes back only while the img still shows that video's DeArrow thumbnail
  // and its link still points at that video. If YouTube has given the img
  // another src in the meantime, that src stays.
  function restoreDearrowThumbnail(img) {
    const videoId = img.dataset.yqsDearrowId;
    const link = img.closest("a[href*='/watch?v=']");
    if (videoId && isDearrowThumbFor(img, videoId)
        && link && extractVideoId(link.getAttribute("href")) === videoId) {
      img.src = img.dataset.yqsOrigSrc || "";
      img.srcset = img.dataset.yqsOrigSrcset || "";
    }
    img.onerror = null;
    delete img.dataset.yqsDearrowId;
    delete img.dataset.yqsOrigSrc;
    delete img.dataset.yqsOrigSrcset;
  }

  function restoreAllDearrowThumbnails() {
    document.querySelectorAll("img[data-yqs-dearrow-id]").forEach(restoreDearrowThumbnail);
  }

  function applyDearrowThumbnail(badge, videoId, alt) {
    if (!alt) return;
    // Community voted for the YouTube default — leave the original thumb.
    if (alt.useYouTubeDefault) return;
    if (typeof alt.timestamp !== "number" || !Number.isFinite(alt.timestamp)) return;

    const link = badge.closest("a[href*='/watch?v=']");
    if (!link) return;
    // The badge outlived a reuse of its link for another video.
    if (extractVideoId(link.getAttribute("href")) !== videoId) return;

    const img = link.querySelector("img");
    if (!img) return;
    if (isDearrowThumbFor(img, videoId)) return; // already swapped
    if (img.dataset.yqsDearrowFailed === videoId) return;  // failed to load once
    // Nothing of YouTube's to come back to (not loaded yet, or another
    // video's DeArrow thumbnail on a reused img).
    if (!img.src || img.src.startsWith(DEARROW_THUMB_BASE)) return;

    // Save YouTube's thumbnail with the video it belongs to, so onerror and
    // restoreDearrowThumbnail put back the right one.
    img.dataset.yqsDearrowId = videoId;
    img.dataset.yqsOrigSrc = img.src;
    img.dataset.yqsOrigSrcset = img.srcset || "";
    const url = `${DEARROW_THUMB_BASE}?videoID=${encodeURIComponent(videoId)}&time=${encodeURIComponent(alt.timestamp)}`;
    // DeArrow service / keyframe missing → quietly revert to the YouTube thumb.
    img.onerror = () => {
      restoreDearrowThumbnail(img);
      img.dataset.yqsDearrowFailed = videoId;
    };
    img.src = url;
    img.srcset = ""; // YouTube's responsive srcset would otherwise undo us
  }

  function applyScores(scores) {
    if (!extensionEnabled()) return;  // answer to a request sent before the switch went off
    for (const [videoId, data] of Object.entries(scores)) {
      const badges = pendingBadges.get(videoId) || [];
      const altThumb = data?.details?.dearrow?.alternativeThumbnail;
      for (const badge of badges) {
        if (!document.body.contains(badge)) continue;
        renderBadge(badge, data);
        if (settings.useDeArrowThumbnails && altThumb) {
          applyDearrowThumbnail(badge, videoId, altThumb);
        }
      }
      pendingBadges.delete(videoId);
      if (videoId === currentWatchVideoId()) {
        renderWatchPanel(videoId, data);
        const sb = data?.details?.sponsorSummary;
        if (sb && sb.segments && sb.segments.length > 0) {
          renderSponsorTimeline(videoId, sb.segments, data?.details?.durationSec || sb.durationSeconds || 0);
          setAutoSkipData(videoId, sb.segments);
        }
        const valleys = data?.details?.heatmap?.valleyTimestamps;
        if (Array.isArray(valleys) && valleys.length > 0) {
          if (isMusicLikeContent(data)) {
            valleyDisabledReason = "music";
            // Don't arm the listener — music videos shouldn't auto-speed.
          } else {
            valleyDisabledReason = null;
            setValleyData(videoId, valleys);
          }
        } else {
          valleyDisabledReason = null;
        }
        // Refresh button tooltip to reflect any state change.
        document.querySelectorAll(".yqs-valleyspeed-btn").forEach(updateValleyButtonState);
      }
    }
    scheduleTop3Recompute();
  }

  // ===== Top-3 in-viewport highlight =====
  // After every score arrival or scroll, walk all badges, pick the highest-
  // scoring (and trustworthy) cards currently in viewport, and mark them so
  // CSS draws an attention outline. Recomputed on scroll so the highlight
  // tracks the user's actual visible window — answers "the best video I can
  // see right now" rather than "the best video in the whole feed".

  let top3Timer = null;
  function scheduleTop3Recompute() {
    if (top3Timer) return;
    top3Timer = setTimeout(() => {
      top3Timer = null;
      try { recomputeTop3(); }
      catch (e) { console.warn("[yqs] top3 recompute failed:", e); }
    }, 120);
  }

  function clearAllTop3() {
    document.querySelectorAll("[" + TOP3_ATTR + "='true']").forEach((el) => {
      el.removeAttribute(TOP3_ATTR);
    });
  }

  function recomputeTop3() {
    if (!settings.highlightTopInFeed) {
      clearAllTop3();
      return;
    }
    const vh = window.innerHeight;
    const candidates = [];
    document.querySelectorAll("." + BADGE_CLASS).forEach((badge) => {
      const data = badge.__yqsData;
      if (!data || data.score === null || data.score === undefined) return;
      if (data.error || data.unscorable) return;
      if (data.score < TOP3_MIN_SCORE) return;
      if (data.confidenceTier === "low") return;
      const link = badge.closest("a[href*='/watch?v=']");
      if (!link) return;
      const card = findCardContainer(link);
      if (card && (card.classList.contains(HIDDEN_CLASS)
        || card.classList.contains(BLOCKED_CLASS)
        || card.classList.contains(WATCHED_CLASS))) return;
      const rect = link.getBoundingClientRect();
      if (rect.bottom < 0 || rect.top > vh) return;
      if (rect.width < 100 || rect.height < 60) return;
      candidates.push({ link, score: data.score });
    });
    candidates.sort((a, b) => b.score - a.score);
    const winners = new Set(candidates.slice(0, TOP3_COUNT).map((c) => c.link));
    document.querySelectorAll("[" + TOP3_ATTR + "='true']").forEach((el) => {
      if (!winners.has(el)) el.removeAttribute(TOP3_ATTR);
    });
    winners.forEach((el) => el.setAttribute(TOP3_ATTR, "true"));
  }

  // ===== Heatmap auto-chapter click handler =====

  document.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-yqs-seek]");
    if (!btn) return;
    const sec = parseFloat(btn.getAttribute("data-yqs-seek"));
    if (!isFinite(sec)) return;
    e.preventDefault();
    e.stopPropagation();
    const v = findVideoElement();
    if (!v) return;
    try {
      v.currentTime = sec;
      if (v.paused && typeof v.play === "function") {
        v.play().catch(() => {});
      }
    } catch (err) {
      console.warn("[yqs] seek failed:", err);
    }
  }, true);

  // ===== Watch page detail panel =====

  function currentWatchVideoId() {
    if (location.pathname !== "/watch") return null;
    return new URLSearchParams(location.search).get("v");
  }

  function getPlayerWidth() {
    const candidates = [
      "#movie_player",
      "ytd-player",
      "#ytd-player",
      ".html5-video-player",
      "#player-container-outer",
      "#player",
    ];
    for (const sel of candidates) {
      const el = document.querySelector(sel);
      if (!el) continue;
      const w = el.getBoundingClientRect().width;
      if (w > 200) return w;
    }
    return null;
  }

  function syncWatchPanelWidth() {
    const panels = document.querySelectorAll("." + WATCH_PANEL_CLASS);
    if (panels.length === 0) return;
    const w = getPlayerWidth();
    panels.forEach((p) => {
      if (w) p.style.maxWidth = w + "px";
      else p.style.maxWidth = "";
    });
  }

  window.addEventListener("resize", syncWatchPanelWidth, { passive: true });

  let playerResizeObserver = null;
  function attachPlayerResizeObserver() {
    if (!window.ResizeObserver) return;
    const candidates = ["#movie_player", "ytd-player", "#ytd-player"];
    let player = null;
    for (const sel of candidates) {
      player = document.querySelector(sel);
      if (player) break;
    }
    if (!player) return;
    if (playerResizeObserver) {
      try { playerResizeObserver.disconnect(); } catch {}
    }
    playerResizeObserver = new ResizeObserver(() => syncWatchPanelWidth());
    playerResizeObserver.observe(player);
  }

  function ensureWatchPanel(videoId) {
    if (!videoId) return null;
    let title = null;
    for (const sel of WATCH_TITLE_SELECTORS) {
      title = document.querySelector(sel);
      if (title) break;
    }
    if (!title) return null;
    const container = title.parentElement;
    if (!container) return null;
    let panel = container.querySelector("." + WATCH_PANEL_CLASS);
    if (panel && panel.dataset.videoId === videoId) {
      syncWatchPanelWidth();
      return panel;
    }
    if (panel) panel.remove();

    panel = document.createElement("div");
    panel.className = WATCH_PANEL_CLASS + (settings.watchPanelCollapsed ? " yqs-collapsed" : "")
      + (settings.showOnWatch === false ? " yqs-wp-off" : "");
    panel.dataset.videoId = videoId;
    panel.setAttribute(BADGE_STATE_ATTR, "loading");
    panel.innerHTML = `
      <button class="yqs-wp-toggle" type="button" aria-label="Detayları aç/kapa" title="Detayları aç/kapa">
        <span class="yqs-wp-toggle-label"></span>
        <span class="yqs-wp-toggle-icon">⌃</span>
      </button>
      <div class="yqs-wp-header">
        <div class="yqs-wp-score">…</div>
        <div class="yqs-wp-summary">
          <div class="yqs-wp-summary-label">Yükleniyor…</div>
          <div class="yqs-wp-summary-conf">Skor hesaplanıyor</div>
        </div>
      </div>
    `;
    container.insertBefore(panel, title.nextSibling);
    syncWatchPanelWidth();
    setTimeout(syncWatchPanelWidth, 500);
    setTimeout(syncWatchPanelWidth, 1500);
    attachPlayerResizeObserver();
    return panel;
  }

  function buildWatchPanelHTML(data) {
    const tier = data.tier || "gray";
    const confTier = data.confidenceTier || "low";
    const scoreText = data.score !== null && data.score !== undefined ? String(data.score)
      : data.unscorable === "LIVE" ? "LIVE"
      : "—";

    const factors = data.details?.factors;
    const effectiveWeights = data.details?.effectiveWeights;
    const used = data.details?.usedFactors;

    const factorRows = FACTOR_ORDER.map(key => {
      const f = factors?.[key];
      const score = f?.score;
      const has = score !== null && score !== undefined;
      const pct = has ? Math.max(0, Math.min(100, score)) : 0;
      const weight = effectiveWeights?.[key];
      const weightLabel = weight ? ` ${Math.round(weight * 100)}%` : "";
      return `
        <div class="yqs-wp-factor" data-missing="${has ? "false" : "true"}">
          <span class="yqs-wp-factor-label">${escapeHtml(FACTOR_LABELS[key])}${weightLabel}</span>
          <span class="yqs-wp-factor-bar"><span class="yqs-wp-factor-fill" style="width:${pct}%"></span></span>
          <span class="yqs-wp-factor-val">${has ? Math.round(score) : "—"}</span>
        </div>
      `;
    }).join("");

    const clickbait = data.details?.clickbait;
    let clickbaitHTML = "";
    if (clickbait) {
      const tierLabel = clickbait.tier === "high" ? "Yüksek risk"
        : clickbait.tier === "medium" ? "Orta risk"
        : "Düşük risk";
      const tierClass = clickbait.tier === "low" ? "ok" : clickbait.tier === "medium" ? "warn" : "danger";
      const flags = (clickbait.flags || []).slice(0, 4).map(f => `<li>${escapeHtml(f.note)}</li>`).join("");
      clickbaitHTML = `
        <div class="yqs-wp-section yqs-wp-clickbait" data-tier="${tierClass}">
          <div class="yqs-wp-section-head">
            <span class="yqs-wp-section-title">🎣 Clickbait analizi</span>
            <span class="yqs-wp-section-badge">${tierLabel} · ${clickbait.score}/100</span>
          </div>
          ${flags ? `<ul class="yqs-wp-flag-list">${flags}</ul>` : `<div class="yqs-wp-section-note">Başlıkta clickbait sinyali tespit edilmedi.</div>`}
        </div>
      `;
    }

    const sb = data.details?.sponsorSummary;
    const durSec = data.details?.durationSec;
    const realTime = settings.showRealWatchTime ? realWatchTime(durSec, sb) : null;
    let sponsorHTML = "";
    if (sb) {
      const adSec = Math.round(sb.sponsorAdSeconds || 0);
      const adMin = Math.floor(adSec / 60), adS = adSec % 60;
      const adTime = adMin > 0 ? `${adMin}:${String(adS).padStart(2, "0")}` : `${adS}sn`;
      const pct = sb.sponsorAdPct !== null ? Math.round(sb.sponsorAdPct * 100) : null;
      const tierClass = (sb.sponsorAdPct || 0) >= 0.20 ? "danger" : (sb.sponsorAdPct || 0) >= 0.08 ? "warn" : "ok";
      const catLines = Object.entries(sb.byCategory || {}).map(([cat, info]) => {
        const label = sb.categoryLabels?.[cat] || cat;
        const sec = Math.round(info.seconds);
        const minS = Math.floor(sec / 60), s = sec % 60;
        const t = minS > 0 ? `${minS}:${String(s).padStart(2, "0")}` : `${s}sn`;
        return `<li>${escapeHtml(label)} — <strong>${t}</strong> (${info.count} segment)</li>`;
      }).join("");
      const headLine = sb.segmentCount === 0
        ? "SponsorBlock'ta segment kaydı yok"
        : `Sponsor/reklam: <strong>${adTime}</strong>${pct !== null ? ` (%${pct})` : ""}`;
      const realLine = realTime
        ? `<div class="yqs-wp-section-note yqs-wp-real-time">⏱ Atlanabilirler çıkınca gerçek izleme: <strong>${formatDuration(realTime.realSec)}</strong> (−${formatDuration(realTime.savedSec)})</div>`
        : "";
      sponsorHTML = `
        <div class="yqs-wp-section yqs-wp-sponsor" data-tier="${tierClass}">
          <div class="yqs-wp-section-head">
            <span class="yqs-wp-section-title">🛒 SponsorBlock</span>
            <span class="yqs-wp-section-badge">${sb.segmentCount} segment</span>
          </div>
          <div class="yqs-wp-section-note">${headLine}</div>
          ${realLine}
          ${catLines ? `<ul class="yqs-wp-flag-list">${catLines}</ul>` : ""}
        </div>
      `;
    }

    const penalty = data.details?.penalties;
    let penaltyHTML = "";
    if (penalty && penalty.penalty > 0) {
      const items = penalty.reasons.map(r => `<div class="yqs-wp-penalty-reason">· ${escapeHtml(r.note)}</div>`).join("");
      penaltyHTML = `<div class="yqs-wp-penalty">⚠️ Toplam penaltı skoru: −${penalty.penalty}${items}</div>`;
    }

    const dearrow = data.details?.dearrow;
    let dearrowHTML = "";
    if (dearrow && dearrow.hasData && dearrow.alternativeTitle) {
      const t = dearrow.alternativeTitle;
      const lockedBadge = t.locked ? " · 🔒" : "";
      const tierClass = t.locked ? "danger" : t.votes >= 5 ? "warn" : "ok";
      dearrowHTML = `
        <div class="yqs-wp-section yqs-wp-dearrow" data-tier="${tierClass}">
          <div class="yqs-wp-section-head">
            <span class="yqs-wp-section-title">🏷️ DeArrow</span>
            <span class="yqs-wp-section-badge">${t.votes} oy${lockedBadge}</span>
          </div>
          <div class="yqs-wp-section-note">Alternatif başlık: <em>"${escapeHtml(t.text)}"</em></div>
        </div>
      `;
    }

    const heatmap = data.details?.heatmap;
    let heatmapHTML = "";
    if (heatmap && heatmap.hasHeatmap) {
      const peakLabel = heatmap.peakCount === 0
        ? "düz dağılım"
        : heatmap.peakCount === 1
        ? "1 belirgin hotspot"
        : `${heatmap.peakCount} hotspot`;
      const tierClass = heatmap.score >= 70 ? "ok" : heatmap.score >= 40 ? "warn" : "danger";
      const valleys = Array.isArray(heatmap.valleyTimestamps) ? heatmap.valleyTimestamps : [];
      const valleyTotalSec = valleys.reduce((s, v) => s + (v.endSec - v.startSec), 0);
      const isMusic = isMusicLikeContent(data);
      // Inline quick speed selector — lets the viewer dial the boost per video
      // without leaving the watch page. Suppressed for music/concert content
      // (where uniform 1× is the desired experience). The watch panel makes
      // the suppression visible so users aren't confused why nothing happens.
      let valleyControl = "";
      if (valleys.length > 0 && isMusic) {
        valleyControl = `
          <div class="yqs-wp-valley yqs-wp-valley-suppressed">
            <span class="yqs-wp-valley-label">🎵 Müzik / konser içeriği</span>
            <span class="yqs-wp-valley-meta">Akıllı oynatma bu video için devre dışı — manuel hız için ⚙ YT menüsü</span>
          </div>
        `;
      } else if (valleys.length > 0) {
        const cur = (val, def) => Math.abs(val - def) < 0.01;
        const normalCur = settings.valleyAutoSpeedNormalRate || 1.0;
        const boostCur = settings.valleyAutoSpeedRate || 1.25;
        valleyControl = `
          <div class="yqs-wp-valley">
            <span class="yqs-wp-valley-label">⏩ Akıllı oynatma hızı:</span>
            <span class="yqs-wp-valley-rates">
              <span class="yqs-wp-valley-pair">
                <small>Normal</small>
                <select class="yqs-wp-valley-rate" data-yqs-valley-normal>
                  ${VALLEY_NORMAL_OPTIONS.map((r) => `<option value="${r}" ${cur(r, normalCur) ? "selected" : ""}>${r}×</option>`).join("")}
                </select>
              </span>
              <span class="yqs-wp-valley-arrow">→</span>
              <span class="yqs-wp-valley-pair">
                <small>Yavaş bölümler</small>
                <select class="yqs-wp-valley-rate" data-yqs-valley-boost>
                  ${VALLEY_BOOST_OPTIONS.map((r) => `<option value="${r}" ${cur(r, boostCur) ? "selected" : ""}>${r}×</option>`).join("")}
                </select>
              </span>
            </span>
            <span class="yqs-wp-valley-meta">${valleys.length} aralık · ~${formatDuration(valleyTotalSec) || valleyTotalSec + "sn"} potansiyel tasarruf</span>
          </div>
        `;
      }
      heatmapHTML = `
        <div class="yqs-wp-section yqs-wp-replay" data-tier="${tierClass}">
          <div class="yqs-wp-section-head">
            <span class="yqs-wp-section-title">🔥 Most Replayed</span>
            <span class="yqs-wp-section-badge">${heatmap.score}/100</span>
          </div>
          <div class="yqs-wp-section-note">${peakLabel} · std ${heatmap.stdDev.toFixed(2)}</div>
          ${valleyControl}
        </div>
      `;
    }

    const durLabel = formatDuration(durSec);
    const ageDays = data.details?.ageDays;

    const meta = [];
    meta.push(`<span>📺 <strong>${formatCount(data.viewCount)}</strong> view</span>`);
    meta.push(`<span>👍 <strong>${formatCount(data.likeCount)}</strong></span>`);
    meta.push(`<span>💬 <strong>${formatCount(data.commentCount)}</strong></span>`);
    if (durLabel) {
      const realLabel = realTime ? ` <span class="yqs-wp-real-inline">(gerçek ${formatDuration(realTime.realSec)})</span>` : "";
      meta.push(`<span>⏱ <strong>${durLabel}</strong>${realLabel}</span>`);
    }
    if (ageDays !== null && ageDays !== undefined) meta.push(`<span>📅 <strong>${ageDays}</strong> gün önce</span>`);

    const chaptersHTML = buildHeatmapChaptersHTML(data);
    const subtitleHTML = buildSubtitleQuickHTML();

    const sectionsHTML = (clickbaitHTML || sponsorHTML || heatmapHTML || dearrowHTML)
      ? `<div class="yqs-wp-sections-row">${clickbaitHTML}${sponsorHTML}${heatmapHTML}${dearrowHTML}</div>`
      : "";

    const flag = countryFlag(data.channelCountry);
    const allTopics = uniqueTopics([...(data.videoTopics || []), ...(data.channelTopics || [])], 5);
    const topicsHTML = allTopics.length > 0
      ? `<div class="yqs-wp-topics">${allTopics.map(t => `<span class="yqs-wp-topic">${escapeHtml(t)}</span>`).join("")}</div>`
      : "";
    const flagBadge = flag ? `<span class="yqs-wp-flag" title="${escapeHtml(data.channelCountry || "")}">${flag}</span>` : "";

    return `
      <button class="yqs-wp-toggle" type="button" aria-label="Detayları aç/kapa" title="Detayları aç/kapa">
        <span class="yqs-wp-toggle-label"></span>
        <span class="yqs-wp-toggle-icon">⌃</span>
      </button>
      <div class="yqs-wp-top-row">
        <div class="yqs-wp-header">
          <div class="yqs-wp-score" data-score-tier="${tier}">${scoreText}</div>
          <div class="yqs-wp-summary">
            <div class="yqs-wp-summary-label">${data.score !== null && data.score !== undefined ? `Kalite skoru: ${data.score} / 100` : "Skor hesaplanamadı"} ${flagBadge}</div>
            <div class="yqs-wp-summary-conf" data-tier="${confTier}">${confidenceLabel(confTier)} (${data.confidence ?? "?"}/100)</div>
            ${topicsHTML}
          </div>
        </div>
        <div class="yqs-wp-factors">${factorRows}</div>
      </div>
      ${sectionsHTML}
      ${chaptersHTML}
      ${subtitleHTML}
      ${penaltyHTML}
      <div class="yqs-wp-meta-row">${meta.join("")}</div>
    `;
  }

  // Compact subtitle quick controls row shown in the watch panel. Toggle +
  // font-size step + position presets. Hidden entirely when subtitle feature
  // hasn't been enabled (don't clutter the panel for users who don't use it).
  function buildSubtitleQuickHTML() {
    if (!settings.subtitleEnabled) return "";
    const size = Number(settings.subtitleFontSize) || 24;
    return `
      <div class="yqs-wp-subtitle">
        <span class="yqs-wp-subtitle-label">📝 Altyazı:</span>
        <button class="yqs-wp-sub-btn" data-yqs-sub-action="toggle" type="button" title="Custom altyazı'yı aç/kapat">AÇIK</button>
        <span class="yqs-wp-sub-group">
          <button class="yqs-wp-sub-btn yqs-wp-sub-icon" data-yqs-sub-action="size-down" type="button" title="Fontu küçült">A-</button>
          <span class="yqs-wp-sub-size">${size}px</span>
          <button class="yqs-wp-sub-btn yqs-wp-sub-icon" data-yqs-sub-action="size-up" type="button" title="Fontu büyült">A+</button>
        </span>
        <span class="yqs-wp-sub-group">
          <button class="yqs-wp-sub-btn yqs-wp-sub-icon" data-yqs-sub-action="pos-top" type="button" title="Üste taşı">⬆</button>
          <button class="yqs-wp-sub-btn yqs-wp-sub-icon" data-yqs-sub-action="pos-mid" type="button" title="Ortaya taşı">⊙</button>
          <button class="yqs-wp-sub-btn yqs-wp-sub-icon" data-yqs-sub-action="pos-bot" type="button" title="Alta taşı">⬇</button>
        </span>
      </div>
    `;
  }

  // "Auto-chapters" panel built from Most Replayed peaks. Only shown when
  // YouTube's own creator-authored chapters (parsed from the description) are
  // absent — we don't want to duplicate the player's chapter UI, but if the
  // description has no chapters the heatmap peaks are a useful navigation aid.
  function buildHeatmapChaptersHTML(data) {
    if (!settings.showHeatmapChapters) return "";
    const heatmap = data?.details?.heatmap;
    if (!heatmap || !heatmap.hasHeatmap) return "";
    const peaks = heatmap.peakTimestamps;
    if (!Array.isArray(peaks) || peaks.length < 2) return "";
    const descChapters = data?.details?.factors?.descriptionQuality?.chapterCount || 0;
    if (descChapters >= 2) return "";
    const items = peaks.map((p) => {
      const t = formatDuration(p.timeSec) || "0:00";
      const pct = Math.max(0, Math.min(100, Math.round((p.intensity || 0) * 100)));
      return `<button class="yqs-wp-chapter" data-yqs-seek="${p.timeSec}" type="button" title="Bu noktaya atla">
        <span class="yqs-wp-chapter-time">${t}</span>
        <span class="yqs-wp-chapter-bar"><span class="yqs-wp-chapter-fill" style="width:${pct}%"></span></span>
      </button>`;
    }).join("");
    return `
      <div class="yqs-wp-chapters">
        <div class="yqs-wp-chapters-head">
          <span class="yqs-wp-chapters-title">🔥 Yoğun anlar</span>
          <span class="yqs-wp-chapters-note">Most Replayed peaks · açıklamada chapter yok</span>
        </div>
        <div class="yqs-wp-chapters-list">${items}</div>
      </div>
    `;
  }

  function renderWatchPanel(videoId, data) {
    const panel = document.querySelector("." + WATCH_PANEL_CLASS + "[data-video-id='" + videoId + "']");
    if (!panel) return;
    const toggleHTML = `
      <button class="yqs-wp-toggle" type="button" aria-label="Detayları aç/kapa" title="Detayları aç/kapa">
        <span class="yqs-wp-toggle-label"></span>
        <span class="yqs-wp-toggle-icon">⌃</span>
      </button>
    `;
    if (!data || data.error) {
      panel.setAttribute(BADGE_STATE_ATTR, "error");
      const msg = data?.error === "NO_API_KEY" ? "API key girilmemiş"
        : data?.error === "QUOTA_EXCEEDED" ? "Günlük quota aşıldı"
        : "Veri çekilemedi";
      panel.innerHTML = toggleHTML + `
        <div class="yqs-wp-header">
          <div class="yqs-wp-score">—</div>
          <div class="yqs-wp-summary">
            <div class="yqs-wp-summary-label">⚠️ ${escapeHtml(msg)}</div>
          </div>
        </div>
      `;
      return;
    }
    if (data.unscorable) {
      panel.setAttribute(BADGE_STATE_ATTR, "data");
      const reasons = {
        LIVE: "🔴 Canlı yayın — skor hesaplanamaz",
        LOW_VIEWS: "Yetersiz view sayısı (< 100)",
        INSUFFICIENT_DATA: "Yetersiz veri",
      };
      panel.innerHTML = toggleHTML + `
        <div class="yqs-wp-header">
          <div class="yqs-wp-score">—</div>
          <div class="yqs-wp-summary">
            <div class="yqs-wp-summary-label">${escapeHtml(reasons[data.unscorable] || data.unscorable)}</div>
            <div class="yqs-wp-summary-conf">Skor şu an hesaplanamıyor</div>
          </div>
        </div>
        <div class="yqs-wp-meta-row">
          <span>📺 <strong>${formatCount(data.viewCount)}</strong> view</span>
          <span>👍 <strong>${formatCount(data.likeCount)}</strong></span>
          <span>💬 <strong>${formatCount(data.commentCount)}</strong></span>
        </div>
      `;
      return;
    }
    panel.setAttribute(BADGE_STATE_ATTR, "data");
    panel.innerHTML = buildWatchPanelHTML(data);
  }

  let lastWatchId = null;
  function checkWatchPage() {
    const videoId = currentWatchVideoId();
    if (!videoId || !extensionEnabled()) { lastWatchId = null; clearSponsorTimeline(); return; }
    // Inject the auto-skip toggle every scan — right-controls may rebuild on
    // SPA nav / fullscreen / theater mode changes. ensureAutoSkipButton is a
    // no-op when the button already exists in the current right-controls.
    ensureAutoSkipButton();
    ensureValleyButton();
    ensureSubtitleButton();
    ensureSeekButtons();
    // Self-heal the sponsor timeline overlay. YouTube rebuilds the progress
    // bar on fullscreen / theater toggles, wiping our .yqs-sb-segment nodes.
    // The auto-skip handler still works (it's on the <video>, not the bar),
    // but visually the colored markers vanish. Re-render from cached state.
    if (sponsorTimelineState
        && sponsorTimelineState.videoId === videoId
        && document.querySelectorAll(".yqs-sb-segment").length === 0) {
      renderSponsorTimeline(videoId, sponsorTimelineState.segments, sponsorTimelineState.duration);
    }
    // Same idea for the auto-skip listener: if the video element was replaced
    // (PiP, miniplayer, fullscreen all can swap it) re-attach so timeupdate
    // still triggers skips.
    if (autoSkipSegments && autoSkipVideoId === videoId) {
      const v = findVideoElement();
      if (v && v !== autoSkipVideoEl) attachAutoSkipListener();
    }
    if (valleyRanges && valleyVideoId === videoId) {
      const v = findVideoElement();
      if (v && v !== valleyVideoEl) attachValleyListener();
    }
    // Subtitle overlay self-heal: player container can be rebuilt on
    // fullscreen / theater / SPA-nav. If our overlay is missing or attached
    // to a stale player, re-create it. Also handle <video> swap (happens on
    // quality change) — re-attach ResizeObserver and refresh style.
    if (settings.subtitleEnabled) {
      const p = findYtPlayer();
      if (p && (!subtitleOverlay || subtitleAttachedPlayer !== p || !p.contains(subtitleOverlay))) {
        applySubtitleStateFromSettings();
      } else {
        const v = findVideoElement();
        if (v && subtitleVideoResizeObserved !== v) {
          attachVideoResizeObserver();
          applySubtitleStyle();
        }
      }
    }
    if (videoId === lastWatchId) { ensureWatchPanel(videoId); return; }
    // ensureWatchPanel returns null when YouTube's title element isn't on the
    // page yet (early SPA navigation race). If we set lastWatchId before that
    // check we permanently lock out the score request — the next call hits the
    // videoId === lastWatchId branch and never retries. Commit lastWatchId only
    // after we successfully create the panel.
    const panel = ensureWatchPanel(videoId);
    if (!panel) return;
    lastWatchId = videoId;
    clearSponsorTimeline();
    requestScores([videoId]);
  }

  // ===== Sponsor timeline on video player =====

  const SB_COLORS = {
    sponsor: "rgba(255, 119, 0, 0.85)",
    selfpromo: "rgba(255, 170, 0, 0.85)",
    interaction: "rgba(0, 187, 255, 0.85)",
    intro: "rgba(0, 170, 255, 0.85)",
    outro: "rgba(160, 160, 255, 0.85)",
    preview: "rgba(170, 0, 170, 0.85)",
    music_offtopic: "rgba(0, 170, 0, 0.85)",
    filler: "rgba(136, 136, 136, 0.85)",
  };
  const SB_LABELS = {
    sponsor: "Sponsor reklam",
    selfpromo: "Self-promo",
    interaction: "Like/abone hatırlatma",
    intro: "Intro",
    outro: "Outro",
    preview: "Önizleme/recap",
    music_offtopic: "Müzik dışı",
    filler: "Filler/tangent",
  };

  let sponsorTimelineState = null;

  function clearSponsorTimeline() {
    document.querySelectorAll(".yqs-sb-segment").forEach((s) => s.remove());
    sponsorTimelineState = null;
    // Auto-skip state lives in lockstep with the timeline (both keyed to the
    // current watch video). When the video changes, drop the segments + handler
    // so the next video starts clean.
    autoSkipSegments = null;
    autoSkipVideoId = null;
    lastAutoSkipSeg = null;
    detachAutoSkipListener();
    // Same lockstep for valley auto-speed.
    valleyRanges = null;
    valleyVideoId = null;
    valleyLastSeg = null;
    valleyDisabledReason = null;
    detachValleyListener();
  }

  // ===== Player-bar auto-skip =====
  // A toggle button is injected into .ytp-right-controls. When the toggle is
  // ON, a timeupdate listener attached to the <video> element jumps past any
  // SponsorBlock segment whose category is in AUTO_SKIP_CATEGORIES. State is
  // persisted in chrome.storage.sync so the preference survives reloads.

  let autoSkipSegments = null;
  let autoSkipVideoId = null;
  let autoSkipVideoEl = null;
  let lastAutoSkipSeg = null;  // dedupes the "skipped" console log

  function setAutoSkipData(videoId, segments) {
    if (videoId !== currentWatchVideoId()) return;
    autoSkipSegments = Array.isArray(segments) ? segments : null;
    autoSkipVideoId = videoId;
    attachAutoSkipListener();
  }

  function attachAutoSkipListener() {
    const v = findVideoElement();
    if (!v) return;
    if (autoSkipVideoEl === v) return;
    detachAutoSkipListener();
    autoSkipVideoEl = v;
    v.addEventListener("timeupdate", onAutoSkipTick, { passive: true });
  }

  function detachAutoSkipListener() {
    if (!autoSkipVideoEl) return;
    try { autoSkipVideoEl.removeEventListener("timeupdate", onAutoSkipTick); } catch {}
    autoSkipVideoEl = null;
  }

  function onAutoSkipTick() {
    if (!settings.autoSkipSponsorSegments) return;
    if (!autoSkipSegments || autoSkipSegments.length === 0) return;
    const v = autoSkipVideoEl;
    if (!v) return;
    const t = v.currentTime;
    for (const seg of autoSkipSegments) {
      if (!AUTO_SKIP_CATEGORIES.includes(seg.category)) continue;
      // Use a small inset (0.3s) at the end so timeupdate after the seek
      // doesn't immediately re-match the same segment near its boundary.
      if (t >= seg.start && t < seg.end - 0.3) {
        try {
          v.currentTime = seg.end + 0.1;
        } catch (err) {
          console.warn("[yqs] auto-skip seek failed:", err);
          return;
        }
        if (lastAutoSkipSeg !== seg) {
          lastAutoSkipSeg = seg;
          const label = SB_LABELS[seg.category] || seg.category;
          const dur = Math.round(seg.end - seg.start);
          console.log(`[yqs] auto-skipped ${label} (${dur}sn)`);
        }
        return;
      }
    }
  }

  function ensureAutoSkipButton() {
    if (location.pathname !== "/watch") return null;
    const right = document.querySelector(".ytp-right-controls");
    if (!right) return null;
    let btn = right.querySelector(".yqs-autoskip-btn");
    if (btn) {
      updateAutoSkipButtonState(btn);
      return btn;
    }
    btn = document.createElement("button");
    btn.className = "ytp-button yqs-autoskip-btn";
    btn.setAttribute("aria-label", "SponsorBlock otomatik atla");
    // Compact SVG matching ytp-button sizing (36×36 viewbox is YouTube's norm).
    // The bars-then-arrow shape reads as "skip past a sponsor segment".
    btn.innerHTML = `
      <svg viewBox="0 0 36 36" width="100%" height="100%" aria-hidden="true">
        <g class="yqs-as-glyph" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          <rect x="9"  y="12" width="3" height="12" rx="1" fill="currentColor" stroke="none"/>
          <rect x="14" y="12" width="3" height="12" rx="1" fill="currentColor" stroke="none" opacity="0.55"/>
          <path d="M21 13 L27 18 L21 23 Z" fill="currentColor" stroke="none"/>
          <line x1="28" y1="12" x2="28" y2="24"/>
        </g>
      </svg>
    `;
    btn.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      toggleAutoSkip();
    });
    // Prepend so the button sits at the start of the right-cluster, before
    // YouTube's miniplayer/PiP/CC/settings cluster.
    right.insertBefore(btn, right.firstChild);
    updateAutoSkipButtonState(btn);
    return btn;
  }

  function updateAutoSkipButtonState(btn) {
    if (!btn) return;
    const on = !!settings.autoSkipSponsorSegments;
    btn.setAttribute("data-yqs-on", on ? "true" : "false");
    btn.title = on
      ? "SponsorBlock otomatik atla: AÇIK\nSponsor reklamı + üyelik/self-promo bölümleri otomatik geçilir.\nKapatmak için tıkla."
      : "SponsorBlock otomatik atla: KAPALI\nSponsor + üyelik/self-promo bölümlerini otomatik geçmek için tıkla.";
  }

  function toggleAutoSkip() {
    const next = !settings.autoSkipSponsorSegments;
    settings.autoSkipSponsorSegments = next;
    chrome.storage.sync.get("yqs_settings", (res) => {
      const cur = res?.yqs_settings || {};
      chrome.storage.sync.set({ yqs_settings: { ...cur, autoSkipSponsorSegments: next } });
    });
    document.querySelectorAll(".yqs-autoskip-btn").forEach(updateAutoSkipButtonState);
    if (next) {
      // Re-attach handler in case the video element changed since last tick.
      attachAutoSkipListener();
    }
  }

  // ===== Valley auto-speed =====
  // When the user enables this, the video's playbackRate is bumped to
  // settings.valleyAutoSpeedRate (default 1.25x) whenever currentTime falls
  // inside a "valley" range (low Most Replayed intensity, ≥10s long) and back
  // to 1.0 elsewhere. The watch panel exposes a quick speed selector so the
  // user can tune the boost per-video without leaving the watch page.

  // Finer-grained options than YT's native presets (which jump 1.25 → 1.5 →
  // 1.75 → 2). YT's setPlaybackRate accepts arbitrary floats so 1.1 / 1.2 /
  // 1.3 / 1.4 work at the video element level even though YT's own settings
  // menu may show only the nearest preset as "selected" cosmetically.
  const VALLEY_BOOST_OPTIONS = [1.1, 1.2, 1.3, 1.4, 1.5, 2.0];
  const VALLEY_NORMAL_OPTIONS = [1.0, 1.1, 1.2, 1.3, 1.4, 1.5, 2.0];
  // Hard floor for any rate we ever write automatically. Both "normal" and
  // "boost" rates are clamped here. User can still pick 0.5× manually via
  // YouTube's menu — that's their choice — but the valley feature never
  // writes a rate below 1×.
  const VALLEY_MIN_RATE = 1.0;
  let valleyRanges = null;     // [{startSec, endSec}]
  let valleyVideoId = null;
  let valleyVideoEl = null;
  let valleyInside = false;    // tracks current state so we don't spam rate writes
  let valleyLastSeg = null;    // dedupe console log
  // null when feature is freely available; otherwise a reason code (e.g.
  // "music") explaining why we deliberately suppressed valley auto-speed for
  // the current video. Drives the watch-panel note + button tooltip.
  let valleyDisabledReason = null;

  // Sends a setPlaybackRate command through the page-world bridge so YouTube's
  // own UI (settings menu speed indicator) stays in sync with us. Falls back
  // to direct video.playbackRate write if the bridge isn't responsive.
  function setPlaybackRateViaBridge(rate) {
    try {
      window.postMessage({ source: "yqs-player", cmd: "setRate", rate }, "*");
    } catch (_e) { /* ignore */ }
    // Belt + suspenders: also set the video element directly. Cheap, and
    // ensures the actual playback changes even if the bridge dropped the
    // message (e.g. during early page load before the bridge mounted).
    if (valleyVideoEl) {
      try { valleyVideoEl.playbackRate = rate; } catch (_) {}
    }
  }

  function setValleyData(videoId, ranges) {
    if (videoId !== currentWatchVideoId()) return;
    valleyRanges = Array.isArray(ranges) ? ranges : null;
    valleyVideoId = videoId;
    valleyInside = false;
    valleyLastSeg = null;
    attachValleyListener();
    // Diagnostic hook — lets a devtools snippet (or smoke test) read the
    // computed valley ranges without round-tripping through chrome.storage.
    // Written to <html> dataset because content scripts run in an isolated
    // JS world but the DOM is shared with the page. Safe to leave in:
    // read-only, namespaced, no behavior impact.
    try {
      document.documentElement.dataset.yqsValleys = JSON.stringify({
        videoId, ranges: valleyRanges, at: Date.now(),
      });
    } catch {}
  }

  function attachValleyListener() {
    const v = findVideoElement();
    if (!v) return;
    if (valleyVideoEl === v) return;
    detachValleyListener();
    valleyVideoEl = v;
    v.addEventListener("timeupdate", onValleyTick, { passive: true });
  }

  function detachValleyListener() {
    if (!valleyVideoEl) return;
    try { valleyVideoEl.removeEventListener("timeupdate", onValleyTick); } catch {}
    // Snap back to normal rate if we'd boosted above it. Never auto-slow
    // below normal (which itself is floored at 1×), so a user who manually
    // picked 0.5× still keeps their choice.
    const normal = effectiveNormalRate();
    if (valleyVideoEl.playbackRate > normal) setPlaybackRateViaBridge(normal);
    valleyVideoEl = null;
    valleyInside = false;
  }

  // Effective rates (both clamped to ≥ VALLEY_MIN_RATE — we never write a
  // slow rate automatically, even if a future setting accidentally allows it).
  function effectiveNormalRate() {
    return Math.max(VALLEY_MIN_RATE, Number(settings.valleyAutoSpeedNormalRate) || 1);
  }
  function effectiveBoostRate() {
    return Math.max(VALLEY_MIN_RATE, Number(settings.valleyAutoSpeedRate) || 1.25);
  }

  // Two rules govern every automatic playbackRate write:
  //   1. INSIDE a valley → write boost rate. Only write if boost > current
  //      (never auto-slow — if user is already at 1.5× and boost is 1.25×,
  //      leave them alone).
  //   2. OUTSIDE a valley → write normal rate. Only write if current > normal
  //      (never auto-slow below normal — and normal itself is floored at 1×).
  function onValleyTick() {
    const v = valleyVideoEl;
    if (!v) return;
    if (!settings.valleyAutoSpeedEnabled || !valleyRanges || valleyRanges.length === 0) {
      // Feature off → behave like we're "outside a valley" forever: snap to
      // normal rate if we'd ever pushed higher, then stop tracking.
      if (valleyInside) {
        const normal = effectiveNormalRate();
        if (v.playbackRate > normal) setPlaybackRateViaBridge(normal);
        valleyInside = false;
      }
      return;
    }
    const t = v.currentTime;
    let active = null;
    for (const seg of valleyRanges) {
      if (t >= seg.startSec && t < seg.endSec) { active = seg; break; }
    }
    if (active && !valleyInside) {
      const boost = effectiveBoostRate();
      const current = v.playbackRate || 1;
      valleyInside = true;
      if (boost > current) {
        setPlaybackRateViaBridge(boost);
        if (valleyLastSeg !== active) {
          valleyLastSeg = active;
          console.log(`[yqs] valley boost: ${current}× → ${boost}× for ${active.endSec - active.startSec}sn (${active.startSec}→${active.endSec})`);
        }
      } else if (valleyLastSeg !== active) {
        valleyLastSeg = active;
        console.log(`[yqs] valley entered but current ${current}× already ≥ boost ${boost}× — no change`);
      }
    } else if (!active && valleyInside) {
      // Outside valley → snap to normal rate, never slower.
      const normal = effectiveNormalRate();
      if (v.playbackRate > normal) setPlaybackRateViaBridge(normal);
      valleyInside = false;
    }
  }

  function toggleValleyAutoSpeed() {
    const next = !settings.valleyAutoSpeedEnabled;
    settings.valleyAutoSpeedEnabled = next;
    chrome.storage.sync.get("yqs_settings", (res) => {
      const cur = res?.yqs_settings || {};
      chrome.storage.sync.set({ yqs_settings: { ...cur, valleyAutoSpeedEnabled: next } });
    });
    document.querySelectorAll(".yqs-valleyspeed-btn").forEach(updateValleyButtonState);
    if (next) {
      attachValleyListener();
    } else if (valleyVideoEl) {
      // Toggle off → snap back to normal rate (never below).
      const normal = effectiveNormalRate();
      if (valleyVideoEl.playbackRate > normal) setPlaybackRateViaBridge(normal);
      valleyInside = false;
    }
  }

  // Stores any rate setting (normal or boost). Common path so validation,
  // sync persistence, and live re-application are uniform.
  function storeValleyRateSetting(key, rate) {
    const r = Number(rate);
    if (!Number.isFinite(r) || r < VALLEY_MIN_RATE || r > 4) return;
    settings[key] = r;
    chrome.storage.sync.get("yqs_settings", (res) => {
      const cur = res?.yqs_settings || {};
      chrome.storage.sync.set({ yqs_settings: { ...cur, [key]: r } });
    });
    document.querySelectorAll(".yqs-valleyspeed-btn").forEach(updateValleyButtonState);
  }

  function setValleyBoostRate(rate) {
    const r = Number(rate);
    if (!Number.isFinite(r)) return;
    storeValleyRateSetting("valleyAutoSpeedRate", r);
    // If currently inside a valley AND new boost is higher than what we're
    // playing at, apply immediately. Never auto-slow.
    if (valleyInside && valleyVideoEl && r > valleyVideoEl.playbackRate) {
      setPlaybackRateViaBridge(r);
    }
  }

  function setValleyNormalRate(rate) {
    const r = Number(rate);
    if (!Number.isFinite(r)) return;
    storeValleyRateSetting("valleyAutoSpeedNormalRate", r);
    // If currently outside a valley, apply the new normal immediately
    // (but only up — never auto-slow).
    if (!valleyInside && valleyVideoEl && settings.valleyAutoSpeedEnabled
        && r > valleyVideoEl.playbackRate) {
      setPlaybackRateViaBridge(r);
    }
  }

  function ensureValleyButton() {
    if (location.pathname !== "/watch") return null;
    const right = document.querySelector(".ytp-right-controls");
    if (!right) return null;
    let btn = right.querySelector(".yqs-valleyspeed-btn");
    if (btn) {
      updateValleyButtonState(btn);
      return btn;
    }
    btn = document.createElement("button");
    btn.className = "ytp-button yqs-valleyspeed-btn";
    btn.setAttribute("aria-label", "Most Replayed boş bölümlerde hızlı oynat");
    // Icon-only SVG (fast-forward double arrow). Rate label is a separate
    // corner badge — same pattern as YouTube's settings button "4K" indicator.
    // Keeps the glyph at standard ytp-button size and avoids the cramped look
    // of stuffing text inside the SVG viewbox.
    btn.innerHTML = `
      <svg viewBox="0 0 36 36" width="100%" height="100%" aria-hidden="true">
        <g fill="currentColor" stroke="none">
          <path d="M9 12 L17 18 L9 24 Z"/>
          <path d="M18 12 L26 18 L18 24 Z"/>
        </g>
      </svg>
      <span class="yqs-vs-label" aria-hidden="true">1.25</span>
    `;
    btn.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      toggleValleyAutoSpeed();
    });
    // Insert right after the auto-skip button (or at start if not present).
    const skipBtn = right.querySelector(".yqs-autoskip-btn");
    if (skipBtn && skipBtn.nextSibling) right.insertBefore(btn, skipBtn.nextSibling);
    else if (skipBtn) right.appendChild(btn);
    else right.insertBefore(btn, right.firstChild);
    updateValleyButtonState(btn);
    return btn;
  }

  function updateValleyButtonState(btn) {
    if (!btn) return;
    const on = !!settings.valleyAutoSpeedEnabled;
    const rate = Number(settings.valleyAutoSpeedRate) || 1.25;
    btn.setAttribute("data-yqs-on", on ? "true" : "false");
    const suppressed = valleyDisabledReason === "music";
    if (suppressed) btn.setAttribute("data-yqs-suppressed", "music");
    else btn.removeAttribute("data-yqs-suppressed");
    const label = btn.querySelector(".yqs-vs-label");
    // Drop the "×" for the badge — too narrow to read at this size; the cyan
    // tint + position is enough context, and the tooltip spells it out.
    if (label) label.textContent = suppressed ? "♪" : String(rate);
    btn.title = suppressed
      ? `Valley auto-speed: müzik / konser içeriği tespit edildi → otomatik hız bu video için devre dışı.\nManuel hız: YouTube'un kendi ⚙ menüsünden.`
      : on
      ? `Valley auto-speed: AÇIK (${rate}×)\nMost Replayed'in düşük olduğu bölümlerde otomatik ${rate}× hızda oynatır.\nKapatmak için tıkla. Hızı watch panelden ayarla.`
      : `Valley auto-speed: KAPALI (varsayılan ${rate}×)\nMost Replayed'in düşük olduğu bölümlerde otomatik hızlandırma için tıkla.`;
  }

  // ===== Player-bar subtitle toggle (Aa) =====
  // Sits alongside the sponsor-skip / valley-speed buttons. Purple accent so
  // the three yqs toggles are visually distinguishable at a glance.
  function ensureSubtitleButton() {
    if (location.pathname !== "/watch") return null;
    const right = document.querySelector(".ytp-right-controls");
    if (!right) return null;
    let btn = right.querySelector(".yqs-subtitle-btn");
    if (btn) {
      updateSubtitleButtonState(btn);
      return btn;
    }
    btn = document.createElement("button");
    btn.className = "ytp-button yqs-subtitle-btn";
    btn.setAttribute("aria-label", "Custom altyazı overlay");
    // "Aa" glyph — small/large letter pair signals typography settings.
    btn.innerHTML = `
      <svg viewBox="0 0 36 36" width="100%" height="100%" aria-hidden="true">
        <text x="6" y="26" font-size="20" font-weight="800" font-family="-apple-system, sans-serif" fill="currentColor">A</text>
        <text x="20" y="26" font-size="13" font-weight="700" font-family="-apple-system, sans-serif" fill="currentColor">a</text>
      </svg>
    `;
    btn.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      toggleSubtitleEnabled();
    });
    // Insert after valley-speed if present, else after auto-skip, else first.
    const valleyBtn = right.querySelector(".yqs-valleyspeed-btn");
    const skipBtn = right.querySelector(".yqs-autoskip-btn");
    const anchor = valleyBtn || skipBtn;
    if (anchor && anchor.nextSibling) right.insertBefore(btn, anchor.nextSibling);
    else if (anchor) right.appendChild(btn);
    else right.insertBefore(btn, right.firstChild);
    updateSubtitleButtonState(btn);
    return btn;
  }

  function updateSubtitleButtonState(btn) {
    if (!btn) return;
    const on = !!settings.subtitleEnabled;
    btn.setAttribute("data-yqs-on", on ? "true" : "false");
    btn.title = on
      ? "Custom altyazı: AÇIK\nYT'nin altyazı render'ı gizlenir, kendi overlay'imiz çizilir.\nKapatmak için tıkla. Sürükleyerek pozisyonunu değiştirebilirsin."
      : "Custom altyazı: KAPALI\nKendi font/renk/pozisyon ayarlı altyazı overlay'i için tıkla.";
  }

  function toggleSubtitleEnabled() {
    const next = !settings.subtitleEnabled;
    settings.subtitleEnabled = next;
    try {
      chrome.storage.sync.get("yqs_settings", (res) => {
        const cur = res?.yqs_settings || {};
        chrome.storage.sync.set({ yqs_settings: { ...cur, subtitleEnabled: next } });
      });
    } catch {}
    applySubtitleStateFromSettings();
    document.querySelectorAll(".yqs-subtitle-btn").forEach(updateSubtitleButtonState);
  }

  // ===== Player-bar seek back/forward buttons =====
  // Injected into .ytp-right-controls next to the other yqs buttons (sponsor
  // skip / valley speed / subtitle toggle) so they cluster together. Click
  // jumps video.currentTime by ±seekSeconds. Complements YT's native arrow-
  // key shortcuts for mouse / touch users.

  function ensureSeekButtons() {
    if (location.pathname !== "/watch") return;
    if (!settings.seekButtonsEnabled) {
      // If disabled after being visible, clean up.
      document.querySelectorAll(".yqs-seek-btn").forEach((b) => b.remove());
      return;
    }
    const right = document.querySelector(".ytp-right-controls");
    if (!right) return;
    ensureOneSeekButton(right, "back");
    ensureOneSeekButton(right, "forward");
    updateSeekButtonLabels();
  }

  function ensureOneSeekButton(rightControls, direction) {
    const cls = "yqs-seek-btn yqs-seek-" + direction;
    if (rightControls.querySelector("." + (direction === "back" ? "yqs-seek-back" : "yqs-seek-forward"))) return;
    const btn = document.createElement("button");
    btn.className = "ytp-button " + cls;
    btn.type = "button";
    btn.dataset.yqsSeekDir = direction;
    btn.setAttribute("aria-label", direction === "back" ? "Geri sar" : "İleri sar");
    // Double-triangle glyph + editable "5" badge. Number reads from settings.
    const dArrow = direction === "back"
      ? '<path d="M14 9 L6 18 L14 27 Z"/><path d="M24 9 L16 18 L24 27 Z"/>'
      : '<path d="M12 9 L20 18 L12 27 Z"/><path d="M22 9 L30 18 L22 27 Z"/>';
    btn.innerHTML = `
      <svg viewBox="0 0 36 36" width="100%" height="100%" aria-hidden="true">
        <g fill="currentColor">${dArrow}</g>
      </svg>
      <span class="yqs-seek-label" aria-hidden="true">5</span>
    `;
    btn.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      seekVideo(direction === "back" ? -1 : 1);
    });
    // Cluster order inside right-controls: [back][forward][sponsor-skip][valley][subtitle][YT native...]
    // Back sits at the very start; forward sits right after back (or after
    // the currently-first yqs button, so both end up leftmost together).
    if (direction === "back") {
      rightControls.insertBefore(btn, rightControls.firstChild);
    } else {
      const backBtn = rightControls.querySelector(".yqs-seek-back");
      if (backBtn && backBtn.nextSibling) rightControls.insertBefore(btn, backBtn.nextSibling);
      else if (backBtn) rightControls.appendChild(btn);
      else rightControls.insertBefore(btn, rightControls.firstChild);
    }
  }

  function seekVideo(dir) {
    const v = findVideoElement();
    if (!v) return;
    const secs = Math.max(1, Math.min(30, Number(settings.seekSeconds) || 5));
    try {
      const dur = v.duration;
      let target = (v.currentTime || 0) + dir * secs;
      if (Number.isFinite(dur) && dur > 0) target = Math.max(0, Math.min(dur - 0.1, target));
      else target = Math.max(0, target);
      v.currentTime = target;
    } catch (err) {
      console.warn("[yqs] seek failed:", err);
    }
  }

  function updateSeekButtonLabels() {
    const secs = Math.max(1, Math.min(30, Number(settings.seekSeconds) || 5));
    document.querySelectorAll(".yqs-seek-btn .yqs-seek-label").forEach((el) => {
      el.textContent = String(secs);
    });
    document.querySelectorAll(".yqs-seek-btn").forEach((btn) => {
      const dir = btn.dataset.yqsSeekDir;
      btn.title = (dir === "back" ? "Geri sar" : "İleri sar") + ` ${secs} saniye`;
    });
  }

  // Subtitle quick controls in the watch panel — font-size step + position
  // presets. Wired via delegated event handler below.
  function adjustSubtitleFontSize(delta) {
    const current = Number(settings.subtitleFontSize) || 24;
    const next = Math.max(12, Math.min(56, current + delta));
    if (next === current) return;
    settings.subtitleFontSize = next;
    applySubtitleStyle();
    try {
      chrome.storage.sync.get("yqs_settings", (res) => {
        const cur = res?.yqs_settings || {};
        chrome.storage.sync.set({ yqs_settings: { ...cur, subtitleFontSize: next } });
      });
    } catch {}
  }

  function setSubtitlePosition(preset) {
    const presets = {
      "top":    { x: 0.5, y: 0.08 },
      "mid":    { x: 0.5, y: 0.5 },
      "bot":    { x: 0.5, y: 0.88 },
    };
    const pos = presets[preset];
    if (!pos) return;
    settings.subtitlePosition = pos;
    applySubtitlePosition();
    try {
      chrome.storage.sync.get("yqs_settings", (res) => {
        const cur = res?.yqs_settings || {};
        chrome.storage.sync.set({ yqs_settings: { ...cur, subtitlePosition: pos } });
      });
    } catch {}
  }

  function findProgressBar() {
    return document.querySelector(".ytp-progress-bar");
  }

  function findVideoElement() {
    return document.querySelector("video.html5-main-video, video.video-stream");
  }

  function renderSponsorTimeline(videoId, segments, durationSec) {
    if (!settings.enableSponsorTimeline || !extensionEnabled()) return;
    if (!segments || segments.length === 0) return;
    if (!durationSec || durationSec <= 0) {
      const v = findVideoElement();
      if (v && v.duration && !isNaN(v.duration)) durationSec = v.duration;
      else return;
    }

    const bar = findProgressBar();
    if (!bar) {
      sponsorTimelineState = { videoId, segments, duration: durationSec, retries: (sponsorTimelineState?.retries || 0) + 1 };
      if (sponsorTimelineState.retries < 20) {
        setTimeout(() => {
          if (videoId === currentWatchVideoId()) renderSponsorTimeline(videoId, segments, durationSec);
        }, 500);
      }
      return;
    }
    sponsorTimelineState = { videoId, segments, duration: durationSec, retries: 0 };

    bar.querySelectorAll(":scope > .yqs-sb-segment").forEach((s) => s.remove());

    for (const seg of segments) {
      const start = Math.max(0, seg.start || 0);
      const end = Math.min(durationSec, seg.end || 0);
      if (end <= start) continue;
      const leftPct = (start / durationSec) * 100;
      const widthPct = ((end - start) / durationSec) * 100;
      const el = document.createElement("div");
      el.className = "yqs-sb-segment";
      el.dataset.category = seg.category;
      el.style.cssText = `left:${leftPct}%; width:${widthPct}%; background:${SB_COLORS[seg.category] || "rgba(255,255,255,0.4)"}`;
      const dur = Math.round(end - start);
      el.title = `${SB_LABELS[seg.category] || seg.category} · ${dur}sn — atlamak için tıkla`;
      el.addEventListener("click", (e) => {
        e.preventDefault();
        e.stopPropagation();
        const v = findVideoElement();
        if (v) v.currentTime = end + 0.05;
      }, true);
      bar.appendChild(el);
    }
  }

  // ===== Channel hover card =====

  let channelCardEl = null;
  let channelCardHideTimer = null;
  let channelCardLoadToken = 0;

  function ensureChannelCard() {
    if (channelCardEl && document.body.contains(channelCardEl)) return channelCardEl;
    channelCardEl = document.createElement("div");
    channelCardEl.id = "yqs-channel-card";
    channelCardEl.addEventListener("mouseenter", () => {
      if (channelCardHideTimer) { clearTimeout(channelCardHideTimer); channelCardHideTimer = null; }
    });
    channelCardEl.addEventListener("mouseleave", () => hideChannelCard());
    document.body.appendChild(channelCardEl);
    return channelCardEl;
  }

  function positionChannelCard(anchor) {
    const card = ensureChannelCard();
    card.style.left = "0px";
    card.style.top = "0px";
    const ar = anchor.getBoundingClientRect();
    const cr = card.getBoundingClientRect();
    let x = ar.left;
    let y = ar.bottom + 8;
    if (x + cr.width > window.innerWidth - 12) x = window.innerWidth - cr.width - 12;
    if (x < 12) x = 12;
    if (y + cr.height > window.innerHeight - 12) {
      const above = ar.top - cr.height - 8;
      y = above >= 12 ? above : Math.max(12, window.innerHeight - cr.height - 12);
    }
    card.style.left = x + "px";
    card.style.top = y + "px";
  }

  function buildChannelCardHTML(info, fallbackTitle) {
    if (!info) return `<div class="yqs-cc-title">${escapeHtml(fallbackTitle || "Kanal")}</div><div class="yqs-cc-loading">Yükleniyor…</div>`;

    const ch = info.channel;
    const title = info.channelTitle || ch?.title || fallbackTitle || "Kanal";
    const flag = countryFlag(ch?.country);
    const subs = ch?.subscriberCount;
    const subsLabel = ch?.hiddenSubscriberCount ? "abone gizli" : (subs != null ? `${formatCount(subs)} abone` : "—");
    const ageYears = ch?.publishedAt
      ? ((Date.now() - new Date(ch.publishedAt).getTime()) / (365.25 * 86400000))
      : null;
    const ageLabel = ageYears != null ? `${ageYears.toFixed(1)}y` : "—";
    const videoCount = ch?.videoCount != null ? `${formatCount(ch.videoCount)} video` : "—";
    const channelTopics = uniqueTopics(ch?.topicCategories, 4);
    const topicsHTML = channelTopics.length > 0
      ? `<div class="yqs-cc-topics">${channelTopics.map(t => `<span class="yqs-cc-topic">${escapeHtml(t)}</span>`).join("")}</div>`
      : "";

    const avg = info.averageScore;
    const tierFor = (s) => s == null ? "gray" : s >= 75 ? "green" : s >= 55 ? "yellow" : s >= 35 ? "orange" : "red";
    const avgTier = tierFor(avg);

    const replayAvg = info.replayAverage;
    const replaySample = info.replaySampleSize || 0;
    const replayCoverage = info.replayCoverage;
    const replayTier = tierFor(replayAvg);
    const replayHTML = replayAvg != null
      ? `<div class="yqs-cc-avg">
           <div class="yqs-cc-avg-num" data-score-tier="${replayTier}">🔥 ${replayAvg}</div>
           <div class="yqs-cc-avg-label">${replaySample} videoda Most Replayed${replayCoverage != null ? ` (%${replayCoverage} kapsama)` : ""}</div>
         </div>`
      : "";

    const topItems = (info.topVideos || []).map((v) => `
      <li>
        <a class="yqs-cc-video-link" href="https://www.youtube.com/watch?v=${encodeURIComponent(v.videoId)}" target="_self">
          <span class="yqs-cc-video-score" data-score-tier="${tierFor(v.score)}">${v.score}</span>
          <span class="yqs-cc-video-title">${escapeHtml(v.title || v.videoId)}</span>
        </a>
      </li>
    `).join("");

    const cachedNote = info.cachedVideoCount > 0
      ? `${info.cachedVideoCount} eklenti-cached video ortalaması`
      : "Henüz cache'lenmiş video yok";

    const blockBtn = info.isBlocked
      ? `<button class="yqs-cc-btn" data-action="unblock">✕ Engeli kaldır</button>`
      : `<button class="yqs-cc-btn" data-action="block">🚫 Engelle</button>`;
    const favBtn = info.isFavorited
      ? `<button class="yqs-cc-btn yqs-cc-btn-fav active" data-action="unfav">★ Favori</button>`
      : `<button class="yqs-cc-btn yqs-cc-btn-fav" data-action="fav">☆ Favorile</button>`;

    return `
      <div class="yqs-cc-head">
        <div class="yqs-cc-title">${flag ? flag + " " : ""}${escapeHtml(title)}</div>
        <div class="yqs-cc-meta">${subsLabel} · ${ageLabel} · ${videoCount}${ch?.country ? " · " + escapeHtml(ch.country) : ""}</div>
        ${topicsHTML}
      </div>
      <div class="yqs-cc-row">
        <div class="yqs-cc-avg">
          <div class="yqs-cc-avg-num" data-score-tier="${avgTier}">${avg != null ? avg : "—"}</div>
          <div class="yqs-cc-avg-label">
            ${cachedNote}
            ${buildSparklineHTML(info.trend)}
          </div>
        </div>
        ${replayHTML}
      </div>
      ${topItems ? `<div class="yqs-cc-section-title">En yüksek skorlu (cache):</div><ul class="yqs-cc-top-list">${topItems}</ul>` : ""}
      <div class="yqs-cc-actions">${blockBtn} ${favBtn}</div>
    `;
  }

  function showChannelCard(anchor, channelId, fallbackTitle) {
    if (!channelId) return;
    if (channelCardHideTimer) { clearTimeout(channelCardHideTimer); channelCardHideTimer = null; }
    const card = ensureChannelCard();
    const token = ++channelCardLoadToken;
    card.dataset.channelId = channelId;
    card.innerHTML = buildChannelCardHTML(null, fallbackTitle);
    card.setAttribute("data-visible", "true");
    positionChannelCard(anchor);

    if (!isExtensionContextValid()) return;
    try {
      chrome.runtime.sendMessage(
        { type: "GET_CHANNEL_INFO", channelId, fetchChannelData: true },
        (resp) => {
          if (token !== channelCardLoadToken) return;
          const err = chrome.runtime.lastError;
          if (err) {
            if (isContextInvalidatedError(err)) markExtensionContextDead(err.message);
            return;
          }
          if (!resp || !resp.ok) return;
          card.innerHTML = buildChannelCardHTML(resp.info, fallbackTitle);
          positionChannelCard(anchor);
        }
      );
    } catch (e) {
      if (isContextInvalidatedError(e)) markExtensionContextDead(e.message);
    }
  }

  function hideChannelCard() {
    if (channelCardHideTimer) return;
    channelCardHideTimer = setTimeout(() => {
      channelCardHideTimer = null;
      if (channelCardEl) channelCardEl.removeAttribute("data-visible");
    }, 200);
  }

  function findChannelAnchorForLink(channelLink) {
    const card = findCardContainer(channelLink);
    if (!card) return null;
    const thumbLink = card.querySelector("a[href*='/watch?v=']");
    if (!thumbLink) return null;
    const badge = thumbLink.querySelector("." + BADGE_CLASS);
    const data = badge?.__yqsData;
    return data?.channelId || null;
  }

  document.addEventListener("mouseover", (e) => {
    const link = e.target.closest("a[href^='/@'], a[href*='/channel/']");
    if (!link) return;
    if (link.closest("." + BADGE_CLASS + ", #yqs-tooltip, #yqs-channel-card, ." + WATCH_PANEL_CLASS)) return;
    const channelId = findChannelAnchorForLink(link);
    if (!channelId) return;
    const fallbackTitle = (link.textContent || "").trim();
    showChannelCard(link, channelId, fallbackTitle);
  }, true);

  document.addEventListener("mouseout", (e) => {
    const link = e.target.closest("a[href^='/@'], a[href*='/channel/']");
    if (!link) return;
    if (e.relatedTarget && e.relatedTarget.closest && e.relatedTarget.closest("#yqs-channel-card")) return;
    hideChannelCard();
  }, true);

  document.addEventListener("click", (e) => {
    const btn = e.target.closest("#yqs-channel-card .yqs-cc-btn");
    if (!btn) return;
    e.preventDefault();
    e.stopPropagation();
    const channelId = channelCardEl?.dataset.channelId;
    if (!channelId) return;
    const action = btn.getAttribute("data-action");
    // The service worker owns the list storage (shared/channel-lists.js). The
    // storage.onChanged event it causes reloads the lists here.
    if (!isExtensionContextValid()) {
      showExtensionReloadedBanner();
      return;
    }
    try {
      chrome.runtime.sendMessage({ type: "UPDATE_CHANNEL_LIST", channelId, action }, (response) => {
        const lastErr = chrome.runtime.lastError;
        if (lastErr) {
          if (isContextInvalidatedError(lastErr)) markExtensionContextDead(lastErr.message);
          else console.warn("[yqs] UPDATE_CHANNEL_LIST error:", lastErr.message);
          return;
        }
        if (!response || !response.ok) console.warn("[yqs] UPDATE_CHANNEL_LIST failed:", response?.error);
      });
    } catch (err) {
      if (isContextInvalidatedError(err)) markExtensionContextDead(err.message);
    }
  }, true);

  // ===== Custom subtitle overlay =====
  // We read YouTube's live caption text from .ytp-caption-segment via a
  // MutationObserver, mirror it into our own positioned overlay element on
  // top of #movie_player, and hide YT's native caption surface with a
  // dynamically-injected CSS rule. Position is normalized {x, y} ∈ [0, 1]
  // relative to the player rect so it survives resize / fullscreen toggles.

  // Font stacks are deliberately webfont-free — every fallback is either an
  // OS-installed font or a CSS generic. No network fetch, no FOUT, no risk
  // of a CDN outage breaking subtitles. Order in each stack:
  //   1. Best modern option (may be missing on older OSes)
  //   2. Cross-platform mainstream
  //   3. Legacy fallback
  //   4. Generic family
  // Reference: <https://modernfontstacks.com/> + OS-default research.
  const SUBTITLE_FONT_STACKS = {
    // Native UI font for whichever OS the user is on — minimum visual surprise.
    system: "-apple-system, BlinkMacSystemFont, 'Segoe UI Variable', 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif",

    // Modern geometric sans — clean, neutral, excellent at all sizes.
    sans: "'Inter', 'SF Pro Text', 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif",

    // Humanist sans — warmer, more readable for long captions.
    humanist: "Lato, 'Avenir Next', Avenir, 'Segoe UI', 'Trebuchet MS', Verdana, sans-serif",

    // Neo-grotesque — Helvetica-family, the classic broadcast subtitle look.
    neogrotesque: "'Helvetica Neue', Helvetica, Arial, 'Liberation Sans', sans-serif",

    // Serif — Georgia is widely deployed and reads exceptionally well at TV
    // distances; Cambria is the Windows-era equivalent.
    serif: "Georgia, Cambria, 'Iowan Old Style', 'Times New Roman', Times, serif",

    // Monospace — useful for code/tech content captions.
    mono: "'JetBrains Mono', 'Cascadia Mono', 'SF Mono', Consolas, Menlo, 'Courier New', monospace",

    // Condensed — tighter horizontal space, good for narrow viewports.
    condensed: "'Arial Narrow', 'Roboto Condensed', 'Liberation Sans Narrow', Tahoma, sans-serif",

    // Rounded — friendly, soft. SF Pro Rounded ships with macOS/iOS;
    // ui-rounded is a generic the browser maps to whatever OS rounded is.
    rounded: "'SF Pro Rounded', ui-rounded, Quicksand, Nunito, Comfortaa, 'Segoe UI', sans-serif",

    // Accessibility — Verdana was designed for low-resolution displays and
    // has unusually clear letterforms (distinct l/I/1, c/e). Atkinson
    // Hyperlegible is its modern accessibility-focused descendant — if the
    // user happens to have it installed, it wins. Otherwise Verdana.
    accessible: "'Atkinson Hyperlegible', Verdana, 'DejaVu Sans', Tahoma, Geneva, sans-serif",
  };
  const SUBTITLE_SUPPRESS_ID = "yqs-cc-suppress";

  let subtitleOverlay = null;
  let subtitleCaptionObserver = null;
  let subtitleSuppressStyle = null;
  let subtitleDragState = null;
  let subtitleAttachedPlayer = null;
  // Observes the YouTube CC button's aria-pressed attribute so we can refresh
  // our "YT CC kapalı" hint without polling.
  let subtitleCcButtonObserver = null;
  // Track which DOM nodes each observer is bound to so we can detect
  // fullscreen/theater/SPA-nav-induced player swaps and re-attach. Without
  // this, observers stay bound to orphan nodes and stop seeing real updates.
  let subtitleCaptionObservedPlayer = null;
  let subtitleCcButtonObservedBtn = null;
  // ResizeObserver on the <video> element so maxWidth (computed against
  // video pixel width to ignore pillarbox/letterbox bars) follows resize +
  // fullscreen + theater + aspect changes without polling.
  let subtitleVideoResizeObserver = null;
  let subtitleVideoResizeObserved = null;
  // Timer that re-checks for caption data after we enable Y. If no data
  // arrives in a grace window, we surface the "no captions track" hint.
  let subtitleNoDataTimer = null;

  function findYtPlayer() {
    return document.querySelector("#movie_player")
        || document.querySelector(".html5-video-player");
  }

  function findYtCcButton() {
    return document.querySelector(".ytp-subtitles-button");
  }

  // True iff YouTube's own captions are currently enabled (its CC button is
  // in pressed state). Source of truth for caption data flowing into the DOM.
  function isYtCcOn() {
    const btn = findYtCcButton();
    return !!btn && btn.getAttribute("aria-pressed") === "true";
  }

  // True iff the video offers any caption track at all. Detected by button
  // existence + not being disabled. When false, no captions will ever flow
  // regardless of toggle state, so the "Y is off" hint isn't useful.
  function hasYtCcTrack() {
    const btn = findYtCcButton();
    if (!btn) return false;
    if (btn.hasAttribute("disabled")) return false;
    if (btn.getAttribute("aria-disabled") === "true") return false;
    return true;
  }

  // Programmatically enable YT captions. We click the CC button only if it's
  // currently OFF — never click an already-on button (that would TOGGLE it
  // off, which is the opposite of what we want).
  function ensureYtCcEnabled() {
    const btn = findYtCcButton();
    if (!btn) return false;
    if (btn.getAttribute("aria-pressed") === "true") return true;
    if (btn.hasAttribute("disabled")) return false;
    try {
      btn.click();
      return true;
    } catch {
      return false;
    }
  }

  function attachYtCcButtonObserver() {
    const btn = findYtCcButton();
    if (!btn) return;
    // Same rebind-on-swap pattern as the caption observer.
    if (subtitleCcButtonObserver && subtitleCcButtonObservedBtn === btn) return;
    detachYtCcButtonObserver();
    subtitleCcButtonObserver = new MutationObserver(() => {
      // YT CC button state changed (user clicked it, or YT auto-toggled).
      // Refresh hint visibility + watch panel quick state if needed.
      refreshSubtitleAvailabilityHint();
    });
    subtitleCcButtonObserver.observe(btn, {
      attributes: true,
      attributeFilter: ["aria-pressed", "disabled", "aria-disabled"],
    });
    subtitleCcButtonObservedBtn = btn;
  }

  function detachYtCcButtonObserver() {
    if (!subtitleCcButtonObserver) return;
    try { subtitleCcButtonObserver.disconnect(); } catch {}
    subtitleCcButtonObserver = null;
    subtitleCcButtonObservedBtn = null;
  }

  // Watches the <video> element so maxWidth (which we compute from
  // videoRect.width) stays accurate across fullscreen / theater / aspect /
  // PiP / resize. Cheap: re-runs applySubtitleStyle which is idempotent.
  function attachVideoResizeObserver() {
    if (!window.ResizeObserver) return;  // ancient browsers — fall back to %
    const v = findVideoElement();
    if (!v) return;
    if (subtitleVideoResizeObserver && subtitleVideoResizeObserved === v) return;
    detachVideoResizeObserver();
    subtitleVideoResizeObserver = new ResizeObserver(() => {
      if (settings.subtitleEnabled) applySubtitleStyle();
    });
    subtitleVideoResizeObserver.observe(v);
    subtitleVideoResizeObserved = v;
  }

  function detachVideoResizeObserver() {
    if (!subtitleVideoResizeObserver) return;
    try { subtitleVideoResizeObserver.disconnect(); } catch {}
    subtitleVideoResizeObserver = null;
    subtitleVideoResizeObserved = null;
  }

  // Updates the overlay's "no data" hint based on the current S/Y/data state.
  // IDEMPOTENT: only writes to the DOM if the desired state differs from the
  // current state. This is critical — without it, the caption observer (which
  // watches the whole player subtree) re-fires on every refresh and we end
  // up in an infinite loop that crashes the browser.
  //
  // Called from observers (caption data mutations, YT CC button changes) and
  // from the no-data grace timer.
  function refreshSubtitleAvailabilityHint() {
    if (!subtitleOverlay) return;
    if (!settings.subtitleEnabled) return;
    const hasData = document.querySelector(".ytp-caption-segment") != null;

    // Decide target state: one of "cc-off", "no-track", or null (silent).
    let nextHint = null;
    let nextHTML = "";
    if (!hasData) {
      const ccOn = isYtCcOn();
      if (!ccOn && hasYtCcTrack()) {
        nextHint = "cc-off";
        nextHTML = "📝 YouTube CC kapalı — bizim altyazımız için player'daki CC butonunu aç";
      } else if (!hasYtCcTrack()) {
        nextHint = "no-track";
        nextHTML = "📝 Bu video için altyazı bulunamadı";
      }
      // else: Y is on but no segment yet → stay silent (no hint)
    }
    // hasData=true → real caption present, clear any hint and let
    // updateSubtitleText paint it on the next observer tick.

    const currentHint = subtitleOverlay.getAttribute("data-yqs-hint");
    const currentEmpty = subtitleOverlay.getAttribute("data-yqs-empty") === "true";

    if (hasData) {
      // Real caption: just make sure the hint flag is cleared. Don't touch
      // innerHTML — updateSubtitleText owns text rendering.
      if (currentHint !== null) {
        subtitleOverlay.removeAttribute("data-yqs-hint");
      }
      return;
    }

    if (nextHint === null) {
      // Silent state: empty + no hint. Only write if not already there.
      if (currentHint === null && currentEmpty) return;
      subtitleOverlay.removeAttribute("data-yqs-hint");
      if (!currentEmpty) {
        subtitleOverlay.dataset.lastText = "";
        subtitleOverlay.textContent = "";
        subtitleOverlay.setAttribute("data-yqs-empty", "true");
      }
      return;
    }

    // Hint state: only write if hint type actually changed.
    if (currentHint === nextHint) return;
    subtitleOverlay.setAttribute("data-yqs-hint", nextHint);
    subtitleOverlay.removeAttribute("data-yqs-empty");
    subtitleOverlay.innerHTML = nextHTML;
    subtitleOverlay.dataset.lastText = "__hint_" + nextHint + "__";
  }

  function hexToRgba(hex, alpha) {
    const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex || "");
    if (!m) return `rgba(0, 0, 0, ${alpha})`;
    return `rgba(${parseInt(m[1], 16)}, ${parseInt(m[2], 16)}, ${parseInt(m[3], 16)}, ${alpha})`;
  }

  // Clamps a position value to the player area minus a tiny margin so the
  // overlay can't be dragged out of sight entirely.
  function clampPos(v) {
    const n = Number(v);
    if (!Number.isFinite(n)) return 0.5;
    return Math.max(0.02, Math.min(0.98, n));
  }

  function ensureSubtitleOverlay() {
    if (!settings.subtitleEnabled) return null;
    const player = findYtPlayer();
    if (!player) return null;
    if (subtitleOverlay && player.contains(subtitleOverlay)) return subtitleOverlay;
    // Stale or first-time: rebuild.
    if (subtitleOverlay) {
      try { subtitleOverlay.remove(); } catch {}
    }
    subtitleOverlay = document.createElement("div");
    subtitleOverlay.className = "yqs-subtitle";
    subtitleOverlay.setAttribute("aria-hidden", "true");
    player.appendChild(subtitleOverlay);
    subtitleAttachedPlayer = player;
    applySubtitleStyle();
    setupSubtitleDrag();
    return subtitleOverlay;
  }

  function applySubtitlePosition() {
    if (!subtitleOverlay) return;
    const pos = settings.subtitlePosition || { x: 0.5, y: 0.88 };
    const x = clampPos(pos.x ?? 0.5);
    const y = clampPos(pos.y ?? 0.88);
    subtitleOverlay.style.left = (x * 100) + "%";
    subtitleOverlay.style.top = (y * 100) + "%";
  }

  // Computes textShadow CSS for the chosen edge effect. Pure function —
  // exposed as a top-level helper so it's directly smoke-testable + reused
  // by the options live preview.
  function computeSubtitleEdgeCSS(type, color, size) {
    const c = /^#[0-9a-f]{6}$/i.test(color) ? color : "#000000";
    const s = Math.max(0, Math.min(8, Number(size) || 2));
    switch (type) {
      case "none":
        return "none";
      case "thin-outline": {
        // Crisp ~1px ring via 8 directional 0-blur shadows. Netflix look.
        const o = Math.max(1, Math.round(s * 0.6));
        return [
          `${o}px 0 0 ${c}`, `-${o}px 0 0 ${c}`,
          `0 ${o}px 0 ${c}`, `0 -${o}px 0 ${c}`,
          `${o}px ${o}px 0 ${c}`, `-${o}px -${o}px 0 ${c}`,
          `${o}px -${o}px 0 ${c}`, `-${o}px ${o}px 0 ${c}`,
        ].join(", ");
      }
      case "thick-outline": {
        // Multi-ring offset stack for a clean heavy stroke (anime fansub).
        const o = Math.max(1, Math.round(s));
        const shadows = [];
        for (let r = 1; r <= o; r++) {
          shadows.push(
            `${r}px 0 0 ${c}`, `-${r}px 0 0 ${c}`,
            `0 ${r}px 0 ${c}`, `0 -${r}px 0 ${c}`,
            `${r}px ${r}px 0 ${c}`, `-${r}px -${r}px 0 ${c}`,
            `${r}px -${r}px 0 ${c}`, `-${r}px ${r}px 0 ${c}`,
          );
        }
        return shadows.join(", ");
      }
      case "drop-shadow": {
        // Soft offset shadow — cinematic readability standard.
        const o = Math.max(1, Math.round(s));
        return `${o}px ${o}px ${Math.round(o * 1.5)}px ${c}, 0 0 ${o * 2}px ${hexToRgba(c, 0.5)}`;
      }
      case "glow": {
        // Multi-blur halo. Works great with bright text + transparent bg.
        const o = Math.max(2, s * 2);
        return `0 0 ${o}px ${c}, 0 0 ${o * 2}px ${c}, 0 0 ${o * 3}px ${hexToRgba(c, 0.6)}`;
      }
      case "dual-shadow": {
        // Two-layer offset for depth — newspaper / poster style.
        const o = Math.max(1, Math.round(s));
        return `${o}px ${o}px 0 ${c}, ${o * 2}px ${o * 2}px ${o}px ${hexToRgba(c, 0.5)}`;
      }
      case "engraved": {
        // 3D inset: white highlight on top, dark shadow on bottom.
        const o = Math.max(1, Math.round(s * 0.5));
        return `0 -${o}px 0 rgba(255,255,255,0.40), 0 ${o}px 0 ${c}`;
      }
      default:
        return "none";
    }
  }

  // Resolves edgeType respecting backward compat with the legacy
  // subtitleShadow boolean: if user had explicitly disabled the old shadow
  // toggle AND hasn't customized the new edgeType (still at default), treat
  // as "none" so behavior matches their old preference.
  function resolveSubtitleEdgeType(settings) {
    let t = settings.subtitleEdgeType || "drop-shadow";
    if (settings.subtitleShadow === false && t === "drop-shadow") t = "none";
    return t;
  }

  function applySubtitleStyle() {
    if (!subtitleOverlay) return;
    const o = subtitleOverlay;
    const fontStack = SUBTITLE_FONT_STACKS[settings.subtitleFontFamily] || SUBTITLE_FONT_STACKS.system;
    const sizePx = Math.max(12, Math.min(56, Number(settings.subtitleFontSize) || 24));
    const weight = [400, 600, 700].includes(Number(settings.subtitleFontWeight))
      ? settings.subtitleFontWeight : 600;
    const textColor = /^#[0-9a-f]{6}$/i.test(settings.subtitleTextColor)
      ? settings.subtitleTextColor : "#ffffff";
    const bgColor = /^#[0-9a-f]{6}$/i.test(settings.subtitleBgColor)
      ? settings.subtitleBgColor : "#000000";
    const bgOp = Math.max(0, Math.min(1, Number(settings.subtitleBgOpacity ?? 0.75)));
    const style = settings.subtitleStyle || "box";
    const edgeType = resolveSubtitleEdgeType(settings);
    const edgeColor = settings.subtitleEdgeColor || "#000000";
    const edgeSize = settings.subtitleEdgeSize ?? 2;

    o.style.fontFamily = fontStack;
    o.style.fontSize = sizePx + "px";
    o.style.fontWeight = String(weight);
    o.style.color = textColor;
    o.style.textShadow = computeSubtitleEdgeCSS(edgeType, edgeColor, edgeSize);
    // Max width = X% of the VIDEO area (not the player container — that
    // includes pillarbox/letterbox bars and would render visibly wider/
    // narrower than the user's intent on non-16:9 content). We compute it
    // in pixels from videoRect and refresh via ResizeObserver on the video.
    // Falls back to "X% of player" when video bounds aren't available yet.
    const maxW = Math.max(30, Math.min(100, Number(settings.subtitleMaxWidth) || 84));
    const video = findVideoElement();
    const videoRect = video ? video.getBoundingClientRect() : null;
    if (videoRect && videoRect.width > 0) {
      o.style.maxWidth = Math.round(videoRect.width * maxW / 100) + "px";
    } else {
      o.style.maxWidth = maxW + "%";
    }

    applySubtitleBackground(o, style, bgColor, bgOp);
    applySubtitlePosition();
  }

  // Applies the chosen background style (solid box / pill / line / glass /
  // gradient / outlined / floor-shadow). Each style writes a coherent set
  // of background + padding + border-radius + filter + border + boxShadow
  // properties — and resets the others it doesn't use so re-applying
  // doesn't leave stale styling from a previous selection.
  function applySubtitleBackground(o, style, bgColor, bgOp) {
    // Reset properties any of the styles might set, so switching is clean.
    o.style.background = "transparent";
    o.style.padding = "0";
    o.style.borderRadius = "0";
    o.style.border = "0";
    o.style.boxShadow = "none";
    o.style.backdropFilter = "none";
    o.style.webkitBackdropFilter = "none";

    switch (style) {
      case "line":
        // No bg, no padding — pure text on video.
        return;

      case "pill":
        o.style.background = hexToRgba(bgColor, bgOp);
        o.style.padding = "4px 14px";
        o.style.borderRadius = "999px";
        return;

      case "glass": {
        // Translucent + backdrop-filter blur. Apple/iOS material look.
        // The bgColor controls hue, opacity stays low (≤0.5) so blur is
        // the dominant visual — looks unprofessional otherwise.
        const cappedOp = Math.min(0.5, bgOp);
        o.style.background = hexToRgba(bgColor, cappedOp);
        o.style.padding = "8px 16px";
        o.style.borderRadius = "12px";
        o.style.backdropFilter = "blur(14px) saturate(180%)";
        o.style.webkitBackdropFilter = "blur(14px) saturate(180%)";
        o.style.border = `1px solid ${hexToRgba(bgColor, Math.min(0.35, bgOp + 0.1))}`;
        return;
      }

      case "gradient": {
        // Vertical fade — darker on top, fading toward transparent at bottom.
        // Reads as "subtitle is grounded in the bottom of frame" cinematically.
        o.style.background = `linear-gradient(180deg, ${hexToRgba(bgColor, bgOp)} 0%, ${hexToRgba(bgColor, bgOp * 0.6)} 100%)`;
        o.style.padding = "8px 18px";
        o.style.borderRadius = "8px";
        return;
      }

      case "outlined": {
        // Transparent fill + 2px colored border. Sharp, minimalist.
        o.style.background = "transparent";
        o.style.padding = "5px 12px";
        o.style.borderRadius = "6px";
        o.style.border = `2px solid ${hexToRgba(bgColor, Math.max(0.4, bgOp))}`;
        return;
      }

      case "floor-shadow": {
        // No box, just a soft gradient falloff behind the text from the
        // floor up. Cinematic, content-first look (similar to Apple TV).
        // We render this with a box-shadow that bleeds outward + blurred,
        // not a real bg so short captions don't get an obvious rectangle.
        const op = Math.max(0.5, bgOp);
        o.style.background = "transparent";
        o.style.padding = "4px 12px";
        o.style.borderRadius = "8px";
        o.style.boxShadow = `0 8px 24px 6px ${hexToRgba(bgColor, op * 0.8)}, 0 0 32px 8px ${hexToRgba(bgColor, op * 0.5)}`;
        return;
      }

      case "box":
      default:
        o.style.background = hexToRgba(bgColor, bgOp);
        o.style.padding = "6px 12px";
        o.style.borderRadius = "6px";
        return;
    }
  }

  // Read the current YouTube caption cue from the DOM. YT renders each cue
  // inside .ytp-caption-window-container with a variable number of segment
  // spans. The line-grouping in YT's render is based on YT's own layout
  // decisions (width, default font size, etc.) — not on the cue's semantic
  // structure. If we preserved those grouping breaks, our overlay would
  // double-wrap (once because YT broke the cue into spans, once again
  // because our CSS hit max-width). So we flatten to a single string and
  // let CSS handle wrapping based on our overlay's max-width × video size.
  //
  // Auto-generated captions use a roll-up window that keeps growing while
  // our suppress CSS hides it; there we read only the current page of lines
  // (caption-rollup.js). subtitleRollupPageStart is the line node that page
  // began with: YouTube keeps the line nodes while it appends words.
  let subtitleRollupPageStart = null;
  function readCurrentCaptionText() {
    const rollup = document.querySelector(".ytp-caption-window-rollup");
    let segs;
    if (rollup) {
      const lines = Array.from(rollup.querySelectorAll(".caption-visual-line"));
      const start = globalThis.yqsCaptionRollup.rollupPageStart(lines, subtitleRollupPageStart);
      subtitleRollupPageStart = start >= 0 ? lines[start] : null;
      segs = lines.slice(Math.max(0, start))
        .flatMap((line) => Array.from(line.querySelectorAll(".ytp-caption-segment")));
    } else {
      subtitleRollupPageStart = null;
      segs = document.querySelectorAll(".ytp-caption-segment");
    }
    if (!segs || segs.length === 0) return "";
    const parts = [];
    for (const s of segs) {
      const t = s.textContent;
      if (t) parts.push(t);
    }
    // Collapse any whitespace runs introduced by segment boundaries.
    return parts.join(" ").replace(/\s+/g, " ").trim();
  }

  function updateSubtitleText() {
    if (!subtitleOverlay) return;
    const text = readCurrentCaptionText();
    if (text === subtitleOverlay.dataset.lastText) return;
    if (!text) {
      // Real caption went away. Defer the "what to show now" decision to the
      // hint resolver — it knows whether YT CC is off (show hint), the track
      // is missing entirely (other hint), or it's just an inter-cue gap
      // (stay silent).
      subtitleOverlay.dataset.lastText = "";
      refreshSubtitleAvailabilityHint();
      return;
    }
    // Real caption arrived. Clear any hint state and render.
    subtitleOverlay.removeAttribute("data-yqs-hint");
    subtitleOverlay.removeAttribute("data-yqs-empty");
    subtitleOverlay.dataset.lastText = text;
    // textContent (not innerHTML): no HTML injection risk, no <br>s, CSS
    // wraps the line naturally based on max-width × current video size.
    subtitleOverlay.textContent = text;
  }

  function attachCaptionObserver() {
    const player = findYtPlayer();
    if (!player) return;
    // If we're already observing the SAME player node, no-op. If the player
    // got swapped (fullscreen / theater / SPA-nav), tear down and rebind.
    if (subtitleCaptionObserver && subtitleCaptionObservedPlayer === player) return;
    detachCaptionObserver();
    subtitleCaptionObserver = new MutationObserver((mutations) => {
      if (!settings.subtitleEnabled) return;
      // CRITICAL: filter out mutations we caused ourselves. Our overlay is a
      // child of the player; updating its text/innerHTML triggers mutations
      // that would re-enter this callback and cause an infinite loop. Skip
      // any batch where every mutation targets (or is inside) our overlay.
      if (subtitleOverlay) {
        let allOurs = true;
        for (const m of mutations) {
          const t = m.target;
          if (!t) { allOurs = false; break; }
          if (t !== subtitleOverlay && !subtitleOverlay.contains(t)) {
            allOurs = false;
            break;
          }
        }
        if (allOurs) return;
      }
      updateSubtitleText();
    });
    // Watch broadly inside the player — caption nodes get added/removed from
    // .ytp-caption-window-container which is a descendant. characterData=true
    // catches in-place text mutations when YT updates a cue without rebuilding.
    subtitleCaptionObserver.observe(player, {
      childList: true,
      subtree: true,
      characterData: true,
    });
    subtitleCaptionObservedPlayer = player;
  }

  function detachCaptionObserver() {
    if (!subtitleCaptionObserver) return;
    try { subtitleCaptionObserver.disconnect(); } catch {}
    subtitleCaptionObserver = null;
    subtitleCaptionObservedPlayer = null;
  }

  function addSubtitleSuppressCSS() {
    if (subtitleSuppressStyle && document.head?.contains(subtitleSuppressStyle)) return;
    const style = document.createElement("style");
    style.id = SUBTITLE_SUPPRESS_ID;
    // Hide all known YouTube caption render surfaces so our overlay is the
    // only visible one. The DOM nodes still exist (and still get text
    // mutations) so our observer continues to receive caption updates.
    //
    // Selectors target both the outer container and inner caption window so
    // we win against any nested element YT might add. Using visibility:hidden
    // would preserve layout space (and leave a phantom box); display:none
    // collapses it entirely, which is what we want.
    style.textContent = `
      .ytp-caption-window-container,
      .ytp-caption-window-bottom,
      .ytp-caption-window-rollup,
      .caption-window {
        display: none !important;
      }
    `;
    (document.head || document.documentElement).appendChild(style);
    subtitleSuppressStyle = style;
  }

  function removeSubtitleSuppressCSS() {
    if (!subtitleSuppressStyle) return;
    try { subtitleSuppressStyle.remove(); } catch {}
    subtitleSuppressStyle = null;
  }

  function setupSubtitleDrag() {
    if (!subtitleOverlay) return;
    if (subtitleOverlay.dataset.dragWired === "1") return;
    subtitleOverlay.dataset.dragWired = "1";
    const o = subtitleOverlay;

    o.addEventListener("pointerdown", (e) => {
      if (e.button !== 0) return;
      const player = findYtPlayer();
      if (!player) return;
      const rect = player.getBoundingClientRect();
      const pos = settings.subtitlePosition || { x: 0.5, y: 0.88 };
      subtitleDragState = {
        pointerId: e.pointerId,
        playerRect: rect,
        // Offset of click point from overlay center, so the overlay doesn't
        // "jump" to the cursor when you grab its edge.
        offsetX: e.clientX - (rect.left + clampPos(pos.x) * rect.width),
        offsetY: e.clientY - (rect.top + clampPos(pos.y) * rect.height),
      };
      try { o.setPointerCapture(e.pointerId); } catch {}
      o.style.cursor = "grabbing";
      e.preventDefault();
      e.stopPropagation();
    });

    o.addEventListener("pointermove", (e) => {
      if (!subtitleDragState || subtitleDragState.pointerId !== e.pointerId) return;
      const rect = subtitleDragState.playerRect;
      const nx = (e.clientX - rect.left - subtitleDragState.offsetX) / rect.width;
      const ny = (e.clientY - rect.top - subtitleDragState.offsetY) / rect.height;
      const x = clampPos(nx);
      const y = clampPos(ny);
      // Update live + cache in settings; persist only on release to avoid
      // hammering chrome.storage during the drag.
      settings.subtitlePosition = { x, y };
      applySubtitlePosition();
      e.preventDefault();
    });

    function endDrag(e) {
      if (!subtitleDragState) return;
      const final = settings.subtitlePosition;
      try { o.releasePointerCapture(subtitleDragState.pointerId); } catch {}
      subtitleDragState = null;
      o.style.cursor = "grab";
      // Persist via the storage sync helper pattern used elsewhere.
      try {
        chrome.storage.sync.get("yqs_settings", (res) => {
          const cur = res?.yqs_settings || {};
          chrome.storage.sync.set({ yqs_settings: { ...cur, subtitlePosition: final } });
        });
      } catch {}
    }
    o.addEventListener("pointerup", endDrag);
    o.addEventListener("pointercancel", endDrag);
  }

  // Single entry point that brings the subtitle subsystem into the state
  // requested by current settings. Called on initial load, on every
  // storage.onChanged, and during checkWatchPage self-heal scans.
  //
  // Transition order is deliberate:
  //   - S→ON:  add suppress CSS BEFORE creating overlay (so YT's surface
  //            is hidden the same frame our overlay appears → no double-
  //            display flicker). Then auto-enable YT CC if it's off, then
  //            wire observers.
  //   - S→OFF: remove suppress CSS BEFORE removing overlay (so YT's surface
  //            re-appears the same frame our overlay disappears → no blank
  //            flicker between them). Never touch YT CC — that's the user's.
  function applySubtitleStateFromSettings() {
    if (settings.subtitleEnabled && extensionEnabled()) {
      // 1. Hide YT first (no-op if already injected)
      addSubtitleSuppressCSS();
      // 2. Create our overlay
      ensureSubtitleOverlay();
      // 3. Make sure data flows: auto-enable YT CC if it's off
      ensureYtCcEnabled();
      // 4. Wire observers (caption text + YT CC button state + video resize)
      attachCaptionObserver();
      attachYtCcButtonObserver();
      attachVideoResizeObserver();
      // 5. Style may have changed even if enabled flag didn't
      applySubtitleStyle();
      // 6. Initial paint — try real cue, fall back to hint
      updateSubtitleText();
      refreshSubtitleAvailabilityHint();
      // 7. If no data after a grace period, surface "no track" hint
      if (subtitleNoDataTimer) clearTimeout(subtitleNoDataTimer);
      subtitleNoDataTimer = setTimeout(() => {
        subtitleNoDataTimer = null;
        refreshSubtitleAvailabilityHint();
      }, 1500);
    } else {
      // Tear down in reverse order to avoid flicker.
      if (subtitleNoDataTimer) {
        clearTimeout(subtitleNoDataTimer);
        subtitleNoDataTimer = null;
      }
      detachYtCcButtonObserver();
      detachCaptionObserver();
      detachVideoResizeObserver();
      removeSubtitleSuppressCSS();
      if (subtitleOverlay) {
        try { subtitleOverlay.remove(); } catch {}
        subtitleOverlay = null;
        subtitleAttachedPlayer = null;
      }
    }
  }

  // ===== Main loop =====

  let scanTimer = null;
  function scheduleScan() {
    // Once the extension context dies, scanning is pointless — every
    // sendMessage will fail. The banner has already prompted the user to
    // reload, so we just go quiet to keep the console clean and CPU low.
    if (extensionContextDead) return;
    if (scanTimer) return;
    scanTimer = setTimeout(() => {
      scanTimer = null;
      try { scanCards(); checkWatchPage(); }
      catch (e) {
        if (isContextInvalidatedError(e)) { markExtensionContextDead(e.message); return; }
        console.warn("[yqs] scan failed:", e);
      }
    }, DEBOUNCE_MS);
  }

  const observer = new MutationObserver(() => scheduleScan());
  observer.observe(document.body, { childList: true, subtree: true });

  // Scrolling alone doesn't trigger MutationObserver (YouTube reuses the same
  // <a> elements and just translates them), so cards becoming newly-visible
  // would otherwise miss scoring until the next unrelated DOM change. Hook a
  // throttled rescan to scroll so the prescan margin can do its job.
  let scrollScanTimer = null;
  window.addEventListener("scroll", () => {
    scheduleTop3Recompute();
    if (scrollScanTimer) return;
    scrollScanTimer = setTimeout(() => {
      scrollScanTimer = null;
      scheduleScan();
    }, 250);
  }, { passive: true });

  scheduleScan();
})();
