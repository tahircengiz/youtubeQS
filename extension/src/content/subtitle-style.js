// Single source of truth for custom subtitle typography, edge effects, and
// background styles. Loaded both as a content script (before content-script.js)
// and via <script> on options.html so the live preview matches YouTube 1:1.
(function (root) {
  "use strict";

  const SUBTITLE_FONT_STACKS = {
    system: "-apple-system, BlinkMacSystemFont, 'Segoe UI Variable', 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif",
    sans: "'Inter', 'SF Pro Text', 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif",
    humanist: "Lato, 'Avenir Next', Avenir, 'Segoe UI', 'Trebuchet MS', Verdana, sans-serif",
    neogrotesque: "'Helvetica Neue', Helvetica, Arial, 'Liberation Sans', sans-serif",
    serif: "Georgia, Cambria, 'Iowan Old Style', 'Times New Roman', Times, serif",
    mono: "'JetBrains Mono', 'Cascadia Mono', 'SF Mono', Consolas, Menlo, 'Courier New', monospace",
    condensed: "'Arial Narrow', 'Roboto Condensed', 'Liberation Sans Narrow', Tahoma, sans-serif",
    rounded: "'SF Pro Rounded', ui-rounded, Quicksand, Nunito, Comfortaa, 'Segoe UI', sans-serif",
    accessible: "'Atkinson Hyperlegible', Verdana, 'DejaVu Sans', Tahoma, Geneva, sans-serif",
  };

  function hexToRgba(hex, alpha) {
    const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex || "");
    if (!m) return `rgba(0, 0, 0, ${alpha})`;
    return `rgba(${parseInt(m[1], 16)}, ${parseInt(m[2], 16)}, ${parseInt(m[3], 16)}, ${alpha})`;
  }

  function computeSubtitleEdgeCSS(type, color, size) {
    const c = /^#[0-9a-f]{6}$/i.test(color) ? color : "#000000";
    const s = Math.max(0, Math.min(8, Number(size) || 2));
    switch (type) {
      case "none":
        return "none";
      case "thin-outline": {
        const o = Math.max(1, Math.round(s * 0.6));
        return [
          `${o}px 0 0 ${c}`, `-${o}px 0 0 ${c}`,
          `0 ${o}px 0 ${c}`, `0 -${o}px 0 ${c}`,
          `${o}px ${o}px 0 ${c}`, `-${o}px -${o}px 0 ${c}`,
          `${o}px -${o}px 0 ${c}`, `-${o}px ${o}px 0 ${c}`,
        ].join(", ");
      }
      case "thick-outline": {
        const o = Math.max(1, Math.round(s));
        const shadows = [];
        for (let r = 1; r <= o; r++) {
          shadows.push(
            `${r}px 0 0 ${c}`, `-${r}px 0 0 ${c}`,
            `0 ${r}px 0 ${c}`, `0 -${r}px 0 ${c}`,
            `${r}px ${r}px 0 ${c}`, `-${r}px -${r}px 0 ${c}`,
            `${r}px -${r}px 0 ${c}`, `-${r}px ${r}px 0 ${c}`
          );
        }
        return shadows.join(", ");
      }
      case "drop-shadow": {
        const o = Math.max(1, Math.round(s));
        return `${o}px ${o}px ${Math.round(o * 1.5)}px ${c}, 0 0 ${o * 2}px ${hexToRgba(c, 0.5)}`;
      }
      case "glow": {
        const o = Math.max(2, s * 2);
        return `0 0 ${o}px ${c}, 0 0 ${o * 2}px ${c}, 0 0 ${o * 3}px ${hexToRgba(c, 0.6)}`;
      }
      case "dual-shadow": {
        const o = Math.max(1, Math.round(s));
        return `${o}px ${o}px 0 ${c}, ${o * 2}px ${o * 2}px ${o}px ${hexToRgba(c, 0.5)}`;
      }
      case "engraved": {
        const o = Math.max(1, Math.round(s * 0.5));
        return `0 -${o}px 0 rgba(255,255,255,0.40), 0 ${o}px 0 ${c}`;
      }
      default:
        return "none";
    }
  }

  function resolveSubtitleEdgeType(settings) {
    let t = settings.subtitleEdgeType || "drop-shadow";
    if (settings.subtitleShadow === false && t === "drop-shadow") t = "none";
    return t;
  }

  function applySubtitleBackground(o, style, bgColor, bgOp) {
    o.style.background = "transparent";
    o.style.padding = "0";
    o.style.borderRadius = "0";
    o.style.border = "0";
    o.style.boxShadow = "none";
    o.style.backdropFilter = "none";
    o.style.webkitBackdropFilter = "none";

    switch (style) {
      case "line":
        return;

      case "pill":
        o.style.background = hexToRgba(bgColor, bgOp);
        o.style.padding = "4px 14px";
        o.style.borderRadius = "999px";
        return;

      case "glass": {
        const cappedOp = Math.min(0.5, bgOp);
        o.style.background = hexToRgba(bgColor, cappedOp);
        o.style.padding = "8px 16px";
        o.style.borderRadius = "12px";
        o.style.backdropFilter = "blur(14px) saturate(180%)";
        o.style.webkitBackdropFilter = "blur(14px) saturate(180%)";
        o.style.border = `1px solid ${hexToRgba(bgColor, Math.min(0.35, bgOp + 0.1))}`;
        return;
      }

      case "gradient":
        o.style.background = `linear-gradient(180deg, ${hexToRgba(bgColor, bgOp)} 0%, ${hexToRgba(bgColor, bgOp * 0.6)} 100%)`;
        o.style.padding = "8px 18px";
        o.style.borderRadius = "8px";
        return;

      case "outlined":
        o.style.background = "transparent";
        o.style.padding = "5px 12px";
        o.style.borderRadius = "6px";
        o.style.border = `2px solid ${hexToRgba(bgColor, Math.max(0.4, bgOp))}`;
        return;

      case "floor-shadow": {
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

  root.yqsSubtitleStyle = {
    SUBTITLE_FONT_STACKS,
    hexToRgba,
    computeSubtitleEdgeCSS,
    resolveSubtitleEdgeType,
    applySubtitleBackground,
  };
})(globalThis);
