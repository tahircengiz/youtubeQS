import { getSettings, saveSettings } from "../shared/storage.js";
import { saveChannelLists, getChannelLists, updateChannelList, isChannelListKey } from "../shared/channel-lists.js";
import {
  DEFAULT_SETTINGS,
  MESSAGES,
  DAILY_QUOTA_LIMIT,
  STORAGE_KEYS,
  ALL_CACHE_STORAGE_KEYS,
  mergeCacheBuckets,
  SCORE_PRESETS,
  AUTO_SKIP_CATEGORIES_ALL,
  AUTO_SKIP_CATEGORY_LABELS,
  SUGGESTED_BLOCKED_TOPICS,
} from "../shared/constants.js";
import { PRESETS, PRESET_ORDER, ACCENT_NAMES, DEFAULT_CUSTOM_COLORS } from "../shared/themes.js";
import { buildChannelRows } from "./channel-rows.js";
import { buildReportRows, buildExport, exportFileName } from "../shared/score-reports.js";
import { createAutosave, mergeChanged } from "./autosave.js";
import { normalizeTimeSaved } from "../background/time-saved.js";
import { MAX_BACKUP_BYTES, buildBackup, backupFileName, parseBackup, confirmMessage } from "./backup.js";

const $ = (id) => document.getElementById(id);

const weightKeys = ["engagement", "sentiment", "discussion", "channelPerf", "channelTrust", "replayValue", "descriptionQuality"];
const thresholdKeys = ["green", "yellow", "orange"];

const showKeys = ["showOnHome", "showOnSearch", "showOnWatch", "showOnSidebar", "showOnChannel"];
const toggleKeys = ["enabled", "useReturnYouTubeDislike", "useSponsorBlock", "useMostReplayed", "useDeArrow", "useDeArrowTitles", "useDeArrowThumbnails", "hideFilterEnabled", "hideLowConfidence", "hideWatched", "dimWatched", "enableSponsorTimeline", "autoSkipSponsorSegments", "valleyAutoSpeedEnabled", "showRealWatchTime", "highlightTopInFeed", "showHeatmapChapters", "subtitleEnabled", "seekButtonsEnabled", "keyboardShortcutsEnabled", ...showKeys];

function foldKey(str) {
  return String(str || "").replace(/[İIı]/g, "i").toLowerCase();
}

function parseListField(text, maxItems, maxLen) {
  const parts = String(text || "").split(/[,\n]+/);
  const seen = new Set();
  const out = [];
  for (const raw of parts) {
    const t = raw.trim();
    if (!t || t.length > maxLen) continue;
    const key = foldKey(t);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(t);
    if (out.length >= maxItems) break;
  }
  return out;
}

function initPhase3Controls() {
  // 1. Score preset pills
  const presetBar = $("scorePresetBar");
  if (presetBar && presetBar.children.length === 0) {
    for (const [key, preset] of Object.entries(SCORE_PRESETS)) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "preset-pill";
      btn.dataset.scorePreset = key;
      btn.textContent = preset.label;
      btn.title = preset.desc;
      btn.addEventListener("click", () => applyScorePreset(key));
      presetBar.appendChild(btn);
    }
  }
  // 2. Suggested blocked topic chips
  const topicChips = $("blockedTopicChips");
  if (topicChips && topicChips.children.length === 0) {
    for (const topic of SUGGESTED_BLOCKED_TOPICS) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "topic-chip";
      btn.dataset.topic = topic;
      btn.textContent = topic;
      btn.addEventListener("click", () => toggleTopicChip(topic));
      topicChips.appendChild(btn);
    }
  }
  // 3. SponsorBlock auto-skip category checkboxes
  const skipGrid = $("autoSkipCategoriesGrid");
  if (skipGrid && skipGrid.children.length === 0) {
    for (const cat of AUTO_SKIP_CATEGORIES_ALL) {
      const label = document.createElement("label");
      label.className = "toggle";
      const cb = document.createElement("input");
      cb.type = "checkbox";
      cb.dataset.skipCat = cat;
      const span = document.createElement("span");
      span.textContent = AUTO_SKIP_CATEGORY_LABELS[cat] || cat;
      label.append(cb, span);
      skipGrid.appendChild(label);
    }
  }
  $("blockedTopics")?.addEventListener("input", syncTopicChips);
}

function applyScorePreset(key) {
  const preset = SCORE_PRESETS[key];
  if (!preset) return;
  for (const k of weightKeys) {
    const pct = Math.round((preset.weights[k] || 0) * 100);
    $("w-" + k).value = pct;
    $("w-" + k + "-val").textContent = pct + "%";
  }
  syncScorePresetHighlight();
  autosave.schedule();
}

function syncScorePresetHighlight() {
  const current = {};
  let total = 0;
  for (const k of weightKeys) {
    const v = parseInt($("w-" + k)?.value, 10) || 0;
    current[k] = v;
    total += v;
  }
  let matchedKey = null;
  if (total > 0) {
    for (const [key, preset] of Object.entries(SCORE_PRESETS)) {
      const same = weightKeys.every((k) => {
        const curNorm = current[k] / total;
        const preNorm = preset.weights[k] || 0;
        return Math.abs(curNorm - preNorm) < 0.015;
      });
      if (same) { matchedKey = key; break; }
    }
  }
  document.querySelectorAll("#scorePresetBar .preset-pill").forEach((b) => {
    b.classList.toggle("active", b.dataset.scorePreset === matchedKey);
  });
  const descEl = $("scorePresetDesc");
  if (descEl) {
    descEl.textContent = matchedKey ? SCORE_PRESETS[matchedKey].desc : "Özel ağırlık profili";
  }
}

function syncTopicChips() {
  const active = new Set(
    parseListField($("blockedTopics")?.value, 50, 64).map(foldKey)
  );
  document.querySelectorAll("#blockedTopicChips .topic-chip").forEach((b) => {
    b.classList.toggle("active", active.has(foldKey(b.dataset.topic)));
  });
}

function toggleTopicChip(topic) {
  const input = $("blockedTopics");
  if (!input) return;
  const list = parseListField(input.value, 50, 64);
  const needle = foldKey(topic);
  const idx = list.findIndex((t) => foldKey(t) === needle);
  if (idx >= 0) list.splice(idx, 1);
  else list.push(topic);
  input.value = list.join(", ");
  syncTopicChips();
  autosave.schedule();
}

async function load() {
  const settings = await getSettings();

  $("apiKey").value = settings.apiKey || "";
  toggleKeys.forEach((k) => {
    $(k).checked = !!settings[k];
  });

  weightKeys.forEach((k) => {
    const pct = Math.round((settings.weights[k] || 0) * 100);
    $("w-" + k).value = pct;
    $("w-" + k + "-val").textContent = pct + "%";
  });
  syncScorePresetHighlight();

  // Keyword & topic filters
  if ($("blockedKeywords")) {
    $("blockedKeywords").value = (settings.blockedKeywords || []).join(", ");
  }
  if ($("blockedTopics")) {
    $("blockedTopics").value = (settings.blockedTopics || []).join(", ");
    syncTopicChips();
  }

  // SponsorBlock auto-skip categories
  const activeCats = new Set(
    Array.isArray(settings.autoSkipCategories)
      ? settings.autoSkipCategories
      : DEFAULT_SETTINGS.autoSkipCategories
  );
  document.querySelectorAll("#autoSkipCategoriesGrid input[data-skip-cat]").forEach((cb) => {
    cb.checked = activeCats.has(cb.dataset.skipCat);
  });

  thresholdKeys.forEach((k) => {
    $("t-" + k).value = settings.thresholds[k];
    $("t-" + k + "-val").textContent = String(settings.thresholds[k]);
  });

  $("hideBelowScore").value = settings.hideBelowScore;
  $("hideBelowScore-val").textContent = String(settings.hideBelowScore);

  // Valley speed selectors (normal + boost; both free-form numeric)
  if ($("valleyAutoSpeedRate")) {
    $("valleyAutoSpeedRate").value = String(settings.valleyAutoSpeedRate || 1.25);
  }
  if ($("valleyAutoSpeedNormalRate")) {
    $("valleyAutoSpeedNormalRate").value = String(settings.valleyAutoSpeedNormalRate || 1.0);
  }
  if ($("seekSeconds")) {
    $("seekSeconds").value = String(settings.seekSeconds ?? 5);
  }

  // Badge appearance — opacity, text color, text size
  if ($("badgeBgOpacity")) {
    const opPct = Math.round((settings.badgeBgOpacity ?? 1) * 100);
    $("badgeBgOpacity").value = opPct;
    $("badgeBgOpacity-val").textContent = opPct + "%";
  }
  if ($("badgeTextColor")) {
    $("badgeTextColor").value = settings.badgeTextColor || "#ffffff";
  }
  if ($("badgeTextSize")) {
    $("badgeTextSize").value = settings.badgeTextSize || 12;
    $("badgeTextSize-val").textContent = (settings.badgeTextSize || 12) + "px";
  }

  // Custom subtitle — full style controls
  if ($("subtitleFontFamily")) $("subtitleFontFamily").value = settings.subtitleFontFamily || "system";
  if ($("subtitleFontWeight")) $("subtitleFontWeight").value = String(settings.subtitleFontWeight || 600);
  if ($("subtitleFontSize")) {
    $("subtitleFontSize").value = settings.subtitleFontSize || 24;
    $("subtitleFontSize-val").textContent = (settings.subtitleFontSize || 24) + "px";
  }
  if ($("subtitleTextColor")) $("subtitleTextColor").value = settings.subtitleTextColor || "#ffffff";
  if ($("subtitleBgColor")) $("subtitleBgColor").value = settings.subtitleBgColor || "#000000";
  if ($("subtitleBgOpacity")) {
    const op = Math.round((settings.subtitleBgOpacity ?? 0.75) * 100);
    $("subtitleBgOpacity").value = op;
    $("subtitleBgOpacity-val").textContent = op + "%";
  }
  if ($("subtitleMaxWidth")) {
    const mw = settings.subtitleMaxWidth ?? 84;
    $("subtitleMaxWidth").value = mw;
    $("subtitleMaxWidth-val").textContent = mw + "%";
  }
  if ($("subtitleStyle")) $("subtitleStyle").value = settings.subtitleStyle || "box";
  if ($("subtitleEdgeType")) {
    // Honor legacy subtitleShadow=false on first display
    let et = settings.subtitleEdgeType || "drop-shadow";
    if (settings.subtitleShadow === false && et === "drop-shadow") et = "none";
    $("subtitleEdgeType").value = et;
  }
  if ($("subtitleEdgeColor")) $("subtitleEdgeColor").value = settings.subtitleEdgeColor || "#000000";
  if ($("subtitleEdgeSize")) {
    const es = settings.subtitleEdgeSize ?? 2;
    $("subtitleEdgeSize").value = es;
    $("subtitleEdgeSize-val").textContent = es + "px";
  }

  refreshQuotaInfo();
}

function bindLiveLabels() {
  weightKeys.forEach((k) => {
    $("w-" + k).addEventListener("input", (e) => {
      $("w-" + k + "-val").textContent = e.target.value + "%";
      syncScorePresetHighlight();
    });
  });
  thresholdKeys.forEach((k) => {
    $("t-" + k).addEventListener("input", (e) => {
      $("t-" + k + "-val").textContent = e.target.value;
    });
  });
  $("hideBelowScore").addEventListener("input", (e) => {
    $("hideBelowScore-val").textContent = e.target.value;
  });
  if ($("badgeBgOpacity")) {
    $("badgeBgOpacity").addEventListener("input", (e) => {
      $("badgeBgOpacity-val").textContent = e.target.value + "%";
    });
  }
  if ($("badgeTextSize")) {
    $("badgeTextSize").addEventListener("input", (e) => {
      $("badgeTextSize-val").textContent = e.target.value + "px";
    });
  }
  if ($("subtitleFontSize")) {
    $("subtitleFontSize").addEventListener("input", (e) => {
      $("subtitleFontSize-val").textContent = e.target.value + "px";
    });
  }
  if ($("subtitleBgOpacity")) {
    $("subtitleBgOpacity").addEventListener("input", (e) => {
      $("subtitleBgOpacity-val").textContent = e.target.value + "%";
    });
  }
  if ($("subtitleMaxWidth")) {
    $("subtitleMaxWidth").addEventListener("input", (e) => {
      $("subtitleMaxWidth-val").textContent = e.target.value + "%";
    });
  }
  if ($("subtitleEdgeSize")) {
    $("subtitleEdgeSize").addEventListener("input", (e) => {
      $("subtitleEdgeSize-val").textContent = e.target.value + "px";
    });
  }
}

// Build the new settings object from the form. Starts from the CURRENT
// persisted settings (not DEFAULT_SETTINGS) so fields not represented in
// the form — blockedChannels, favoriteChannels, subtitlePosition (set via
// drag), etc. — are preserved across saves instead of being wiped.
function collectSettings(base) {
  const settings = { ...DEFAULT_SETTINGS, ...(base || {}) };
  settings.apiKey = $("apiKey").value.trim();
  toggleKeys.forEach((k) => {
    settings[k] = $(k).checked;
  });

  const rawWeights = {};
  let total = 0;
  weightKeys.forEach((k) => {
    const v = parseInt($("w-" + k).value, 10) || 0;
    rawWeights[k] = v;
    total += v;
  });
  const normalized = {};
  weightKeys.forEach((k) => {
    normalized[k] = total > 0 ? rawWeights[k] / total : DEFAULT_SETTINGS.weights[k];
  });
  settings.weights = normalized;

  settings.thresholds = {
    green: parseInt($("t-green").value, 10),
    yellow: parseInt($("t-yellow").value, 10),
    orange: parseInt($("t-orange").value, 10),
  };

  if (settings.thresholds.yellow >= settings.thresholds.green) {
    settings.thresholds.yellow = settings.thresholds.green - 1;
  }
  if (settings.thresholds.orange >= settings.thresholds.yellow) {
    settings.thresholds.orange = settings.thresholds.yellow - 1;
  }

  settings.hideBelowScore = parseInt($("hideBelowScore").value, 10);

  if ($("blockedKeywords")) {
    settings.blockedKeywords = parseListField($("blockedKeywords").value, 100, 80);
  }
  if ($("blockedTopics")) {
    settings.blockedTopics = parseListField($("blockedTopics").value, 50, 64);
  }
  const catBoxes = document.querySelectorAll("#autoSkipCategoriesGrid input[data-skip-cat]");
  if (catBoxes.length > 0) {
    settings.autoSkipCategories = [...catBoxes].filter((cb) => cb.checked).map((cb) => cb.dataset.skipCat);
  }

  // Valley speed rates — sanitize both to a sensible playbackRate range.
  if ($("valleyAutoSpeedRate")) {
    const r = parseFloat($("valleyAutoSpeedRate").value);
    settings.valleyAutoSpeedRate = Number.isFinite(r) && r >= 1 && r <= 4 ? r : DEFAULT_SETTINGS.valleyAutoSpeedRate;
  }
  if ($("seekSeconds")) {
    const s = parseInt($("seekSeconds").value, 10);
    settings.seekSeconds = Number.isFinite(s) && s >= 1 && s <= 30 ? s : DEFAULT_SETTINGS.seekSeconds;
  }
  if ($("valleyAutoSpeedNormalRate")) {
    const r = parseFloat($("valleyAutoSpeedNormalRate").value);
    settings.valleyAutoSpeedNormalRate = Number.isFinite(r) && r >= 1 && r <= 4 ? r : DEFAULT_SETTINGS.valleyAutoSpeedNormalRate;
  }

  // Badge appearance
  if ($("badgeBgOpacity")) {
    const op = parseInt($("badgeBgOpacity").value, 10);
    settings.badgeBgOpacity = Number.isFinite(op) && op >= 20 && op <= 100 ? op / 100 : DEFAULT_SETTINGS.badgeBgOpacity;
  }
  if ($("badgeTextColor")) {
    const c = $("badgeTextColor").value;
    settings.badgeTextColor = /^#[0-9a-f]{6}$/i.test(c) ? c : DEFAULT_SETTINGS.badgeTextColor;
  }
  if ($("badgeTextSize")) {
    const s = parseInt($("badgeTextSize").value, 10);
    settings.badgeTextSize = Number.isFinite(s) && s >= 10 && s <= 20 ? s : DEFAULT_SETTINGS.badgeTextSize;
  }

  // Custom subtitle
  if ($("subtitleFontFamily")) {
    const v = $("subtitleFontFamily").value;
    settings.subtitleFontFamily = ["system","sans","humanist","neogrotesque","serif","mono","condensed","rounded","accessible"].includes(v) ? v : "system";
  }
  if ($("subtitleFontWeight")) {
    const w = parseInt($("subtitleFontWeight").value, 10);
    settings.subtitleFontWeight = [400, 600, 700].includes(w) ? w : 600;
  }
  if ($("subtitleFontSize")) {
    const s = parseInt($("subtitleFontSize").value, 10);
    settings.subtitleFontSize = Number.isFinite(s) && s >= 12 && s <= 56 ? s : DEFAULT_SETTINGS.subtitleFontSize;
  }
  if ($("subtitleTextColor")) {
    const c = $("subtitleTextColor").value;
    settings.subtitleTextColor = /^#[0-9a-f]{6}$/i.test(c) ? c : DEFAULT_SETTINGS.subtitleTextColor;
  }
  if ($("subtitleBgColor")) {
    const c = $("subtitleBgColor").value;
    settings.subtitleBgColor = /^#[0-9a-f]{6}$/i.test(c) ? c : DEFAULT_SETTINGS.subtitleBgColor;
  }
  if ($("subtitleBgOpacity")) {
    const op = parseInt($("subtitleBgOpacity").value, 10);
    settings.subtitleBgOpacity = Number.isFinite(op) && op >= 0 && op <= 100 ? op / 100 : DEFAULT_SETTINGS.subtitleBgOpacity;
  }
  if ($("subtitleMaxWidth")) {
    const mw = parseInt($("subtitleMaxWidth").value, 10);
    settings.subtitleMaxWidth = Number.isFinite(mw) && mw >= 30 && mw <= 100 ? mw : DEFAULT_SETTINGS.subtitleMaxWidth;
  }
  if ($("subtitleStyle")) {
    const s = $("subtitleStyle").value;
    const valid = ["box","pill","line","glass","gradient","outlined","floor-shadow"];
    settings.subtitleStyle = valid.includes(s) ? s : "box";
  }
  if ($("subtitleEdgeType")) {
    const t = $("subtitleEdgeType").value;
    const valid = ["none","thin-outline","thick-outline","drop-shadow","glow","dual-shadow","engraved"];
    settings.subtitleEdgeType = valid.includes(t) ? t : "drop-shadow";
    // Migrate: once the user touches the new control, legacy subtitleShadow
    // is no longer meaningful — fix it to true so the resolver doesn't second-
    // guess their choice (resolver only overrides drop-shadow when shadow=false).
    settings.subtitleShadow = settings.subtitleEdgeType !== "none";
  }
  if ($("subtitleEdgeColor")) {
    const c = $("subtitleEdgeColor").value;
    settings.subtitleEdgeColor = /^#[0-9a-f]{6}$/i.test(c) ? c : DEFAULT_SETTINGS.subtitleEdgeColor;
  }
  if ($("subtitleEdgeSize")) {
    const sz = parseInt($("subtitleEdgeSize").value, 10);
    settings.subtitleEdgeSize = Number.isFinite(sz) && sz >= 1 && sz <= 8 ? sz : DEFAULT_SETTINGS.subtitleEdgeSize;
  }
  // Preserve current position — set by drag, not by this form. If user clicked
  // the reset button it was already written to storage; just carry forward
  // whatever's there (or default).
  // Get current value from a hidden read or carry from prior settings.

  // ===== Theme tab fields =====
  // themeMode is the source of truth for extension UI (light/dark/auto). We
  // keep the localStorage copy alive for the head-inline FOUC bootstrap, but
  // also mirror it to sync settings so JSON export/import carries it.
  settings.themeMode = getStoredTheme();
  if ($("ytPalette-selected")) {
    const v = $("ytPalette-selected").value;
    settings.ytPalette = (v in PRESETS || v === "custom") ? v : "system";
  }
  if ($("ytAccent")) {
    const v = $("ytAccent").value;
    settings.ytAccent = ACCENT_NAMES.includes(v) ? v : "default";
  }
  if ($("applyPaletteOnYouTube")) {
    settings.applyPaletteOnYouTube = $("applyPaletteOnYouTube").checked;
  }
  // Custom colors — only collect when palette === "custom" so we don't
  // overwrite a previously saved custom set when the user is on a preset.
  if (settings.ytPalette === "custom") {
    const slots = ["bg", "surface", "raised", "text", "textSecondary", "accent", "border"];
    const out = {};
    for (const s of slots) {
      const el = $("ytcc-" + s);
      out[s] = el && /^#[0-9a-f]{6}$/i.test(el.value) ? el.value : DEFAULT_CUSTOM_COLORS[s];
    }
    settings.ytPaletteCustom = out;
  } else if (!settings.ytPaletteCustom) {
    // First-touch seed so re-opening the form has sensible colors
    settings.ytPaletteCustom = { ...DEFAULT_CUSTOM_COLORS };
  }

  return settings;
}

// ===== Autosave (STATUS K11) =====
// Every control saves itself. The page listens for "change" (a toggle or a
// select clicked, a slider let go, a color or a text field committed) and
// writes the settings that changed; see autosave.js. The theme buttons write
// themeMode themselves, so the form diff leaves it out.
const autosave = createAutosave({
  snapshot: collectSettings,
  save: writeFormChanges,
  onState: showSaveState,
  ignore: ["themeMode"],
  defaults: DEFAULT_SETTINGS,
});

async function writeFormChanges(keys, form) {
  const stored = await getSettings();
  await saveSettings(mergeChanged(stored, form, keys));
  if (keys.includes("apiKey")) {
    if (form.apiKey) {
      validateApiKey(form.apiKey);
    } else {
      $("apiKeyStatus").textContent = "";
      $("apiKeyStatus").className = "status";
    }
  }
}

function showSaveState(state, detail) {
  if (state === "saved" && formStale) queueFormReload();
  const el = $("saveStatus");
  el.className = "status save-status is-" + state;
  $("saveRetry").hidden = state !== "error";
  if (state === "saving") {
    const icon = svgIcon("loader");
    icon.classList.add("is-spinning");
    el.replaceChildren(icon, document.createTextNode("Kaydediliyor…"));
  } else if (state === "saved") {
    const time = new Date().toLocaleTimeString("tr-TR", { hour: "2-digit", minute: "2-digit" });
    el.replaceChildren(svgIcon("check"), document.createTextNode(`Kaydedildi · ${time}`));
  } else {
    el.replaceChildren(svgIcon("alert"), document.createTextNode("Kaydedilemedi: " + saveErrorText(detail?.error)));
  }
}

// chrome.storage.sync quota errors in words; other errors as they come.
function saveErrorText(error) {
  const msg = error?.message || "";
  if (msg.includes("MAX_WRITE_OPERATIONS")) return "Chrome'un yazma sınırı doldu. Biraz bekleyip tekrar dene.";
  if (msg.includes("QUOTA_BYTES")) return "Chrome'un senkron depolama alanı doldu.";
  return msg || "bilinmeyen hata";
}

// Puts the stored settings into the form (load() fills every tab but Tema,
// loadThemeTab fills Tema) and takes them as the saved state.
async function reloadForm() {
  await load();
  ["subtitleTextColor", "subtitleBgColor", "subtitleEdgeColor"].forEach((id) => {
    document.getElementById(id)?.dispatchEvent(new Event("change"));
  });
  updateSubtitlePreview();
  const settings = await getSettings();
  if (settings.themeMode && THEME_VALUES.includes(settings.themeMode) && settings.themeMode !== getStoredTheme()) {
    applyTheme(settings.themeMode);
  }
  loadThemeTab(settings);
  autosave.reset(settings);
}

// A setting written elsewhere while this page is open (popup, player
// toolbar, another options tab) shows up in the form. A change waiting here
// is written first; if that write fails, the form keeps the user's values
// and reloads after the next save.
let formReload = Promise.resolve();
let formStale = false;
function queueFormReload() {
  formReload = formReload
    .then(async () => {
      await autosave.flush();
      formStale = autosave.hasUnsaved();
      if (!formStale) await reloadForm();
    })
    .catch((err) => console.warn("[yqs] form reload failed:", err));
}

function onStoredSettingsChanged(changes, area) {
  const change = changes[STORAGE_KEYS.settings];
  if (area !== "sync" || !change) return;
  if (autosave.staleKeys(change.oldValue, change.newValue).length) queueFormReload();
}

function initAutosave() {
  document.querySelector("main").addEventListener("change", () => autosave.schedule());
  chrome.storage.onChanged.addListener(onStoredSettingsChanged);
  $("saveRetry").addEventListener("click", () => autosave.flush());
  // Switching to a YouTube tab writes a waiting change at once.
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") autosave.flush();
  });
  // A write cannot finish while the page unloads: ask before closing.
  window.addEventListener("beforeunload", (e) => {
    if (!autosave.hasUnsaved()) return;
    autosave.flush();
    e.preventDefault();
    e.returnValue = "";
  });
}

async function validateApiKey(apiKey) {
  const el = $("apiKeyStatus");
  el.className = "status";
  el.textContent = "Doğrulanıyor…";
  try {
    const result = await chrome.runtime.sendMessage({ type: "VALIDATE_API_KEY", apiKey });
    if (result && result.ok) {
      el.className = "status ok";
      el.textContent = "✓ Geçerli API key";
    } else {
      el.className = "status err";
      el.textContent = "✗ Geçersiz: " + (result?.error || "bilinmeyen hata");
    }
  } catch (err) {
    el.className = "status err";
    el.textContent = "✗ Doğrulama başarısız: " + err.message;
  }
}

async function onClearCache() {
  await chrome.runtime.sendMessage({ type: MESSAGES.CLEAR_CACHE });
  const info = $("quotaInfo");
  info.textContent = "Cache temizlendi.";
  setTimeout(refreshQuotaInfo, 1200);
}

async function onResetDefaults() {
  if (!confirm("Tüm ayarlar varsayılana dönsün mü? (API key korunur)")) return;
  await autosave.flush();
  const current = await getSettings();
  const next = { ...DEFAULT_SETTINGS, apiKey: current.apiKey };
  await saveSettings(next);
  // Reset has always emptied the channel lists too; they are stored apart now.
  await saveChannelLists({ blockedChannels: [], favoriteChannels: [] });
  await reloadForm();
}

function onToggleApiKeyVisibility() {
  const input = $("apiKey");
  const btn = $("toggleApiKeyVisibility");
  if (input.type === "password") {
    input.type = "text";
    btn.textContent = "Gizle";
  } else {
    input.type = "password";
    btn.textContent = "Göster";
  }
}

// ===== Export / Import (full backup v2, see backup.js) =====

function ioStatus(msg, kind) {
  const el = $("ioStatus");
  el.className = "status" + (kind ? " " + kind : "");
  el.textContent = msg;
}

async function onExportSettings() {
  try {
    const includeApiKey = $("includeApiKey").checked;
    const [settings, channelLists, local] = await Promise.all([
      getSettings(),
      getChannelLists(),
      chrome.storage.local.get([STORAGE_KEYS.scoreReports, STORAGE_KEYS.timeSaved]),
    ]);
    const now = new Date();
    const file = buildBackup({
      settings,
      channelLists,
      scoreReports: local[STORAGE_KEYS.scoreReports] || { v: 1, items: [] },
      timeSaved: normalizeTimeSaved(local[STORAGE_KEYS.timeSaved]),
      includeApiKey,
      now,
    });
    const blob = new Blob([JSON.stringify(file, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = backupFileName(now);
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    ioStatus(`✓ ${a.download} indirildi${includeApiKey ? " (API key dahil)" : " (API key hariç)"}`, "ok");
  } catch (err) {
    ioStatus("Hata: " + err.message, "err");
  }
}

function onImportClick() {
  $("importFile").click();
}

async function onImportFileChosen(event) {
  const file = event.target.files && event.target.files[0];
  if (!file) return;
  event.target.value = ""; // reset so same file can be re-picked later
  try {
    if (file.size > MAX_BACKUP_BYTES) {
      throw new Error("Dosya çok büyük (en çok 20 MB)");
    }
    const text = await file.text();
    const data = JSON.parse(text);
    // Write a waiting form change first so it cannot land after the import.
    await autosave.flush();
    // Validate and sanitize every section against the current settings.
    const current = await getSettings();
    const parsed = parseBackup(data, current);
    if (!confirm(confirmMessage(parsed))) {
      ioStatus("İçe aktarma iptal edildi.", "");
      return;
    }

    if (parsed.settings) await saveSettings(parsed.settings);
    // saveSettings leaves the channel lists out. v1: a list the file does not
    // carry keeps its current value; v2: the section replaces both lists.
    if (parsed.channelLists) await saveChannelLists(parsed.channelLists);
    // One-time migration writes these directly; the SW queue is bypassed (K53).
    const local = {};
    if (parsed.scoreReports) local[STORAGE_KEYS.scoreReports] = parsed.scoreReports;
    if (parsed.timeSaved) local[STORAGE_KEYS.timeSaved] = parsed.timeSaved;
    if (Object.keys(local).length > 0) await chrome.storage.local.set(local);
    await reloadForm();
    const source = typeof data._exportedAt === "string" && !Number.isNaN(new Date(data._exportedAt).getTime())
      ? "kaynak tarih: " + new Date(data._exportedAt).toLocaleString()
      : "tarihsiz";
    const skipped = parsed.skipped.length > 0 ? ` · atlanan bölüm: ${parsed.skipped.join(", ")}` : "";
    ioStatus(`✓ İçeri aktarıldı (${source})${skipped}`, parsed.skipped.length > 0 ? "err" : "ok");
  } catch (err) {
    ioStatus("Hata: " + err.message, "err");
  }
}

async function refreshQuotaInfo() {
  try {
    const resp = await chrome.runtime.sendMessage({ type: MESSAGES.GET_QUOTA });
    if (resp && resp.ok) {
      $("quotaInfo").textContent = `API kullanımı bugün: ${resp.used} / ${resp.limit || DAILY_QUOTA_LIMIT}`;
    }
  } catch {
    $("quotaInfo").textContent = "Quota bilgisi alınamadı.";
  }
}

async function onResetSubtitlePosition() {
  await autosave.flush();
  const current = await getSettings();
  const next = { ...current, subtitlePosition: { x: 0.5, y: 0.88 } };
  await saveSettings(next);
  ioStatus("✓ Altyazı pozisyonu sıfırlandı (alt-orta)", "ok");
}

// ===== Channels card (blocked / favorite lists) =====
// Lists come from shared/channel-lists.js; names from the local channel index
// and API cache (see channel-rows.js). Removing goes through
// updateChannelList, the same path the hover card's buttons use. Changes made
// elsewhere (hover card, another options tab, import, reset) arrive through
// storage.onChanged.
const CHANNEL_PANELS = {
  blockedChannels: {
    listId: "channelBlockedList",
    countId: "channelBlockedCount",
    icon: "ban",
    action: "unblock",
    removeLabel: "Engeli kaldır",
    removedText: (name) => `${name} engel listesinden çıkarıldı. Videoları yeniden görünür.`,
    emptyTitle: "Engellenmiş kanal yok",
    emptyText: "Bir kanal adının üzerine gel, açılan kartta Engelle'ye bas. O kanalın videoları gizlenir ve kanal burada listelenir.",
  },
  favoriteChannels: {
    listId: "channelFavoriteList",
    countId: "channelFavoriteCount",
    icon: "star",
    action: "unfav",
    removeLabel: "Favoriden çıkar",
    removedText: (name) => `${name} favorilerden çıkarıldı.`,
    emptyTitle: "Favori kanal yok",
    emptyText: "Kanal kartındaki Favorile butonuyla eklediğin kanallar burada listelenir.",
  },
};

const channelState = {
  lists: { blockedChannels: [], favoriteChannels: [] },
  index: {},
  cache: {},
};
let channelRefreshToken = 0;
let channelRefreshTimer = null;
// updateChannelList reads, changes and writes both lists. Two removals that
// overlap would each write back the row the other just removed, so this page
// runs them one after another.
let channelUpdateQueue = Promise.resolve();

function svgIcon(name) {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("class", "icon");
  svg.setAttribute("aria-hidden", "true");
  const use = document.createElementNS("http://www.w3.org/2000/svg", "use");
  use.setAttribute("href", `#yqs-i-${name}`);
  svg.appendChild(use);
  return svg;
}

function channelEmptyItem(panel, query) {
  const li = document.createElement("li");
  li.className = "channel-empty";
  const title = document.createElement("strong");
  const text = document.createElement("span");
  if (query) {
    li.appendChild(svgIcon("search"));
    title.textContent = `"${query}" ile eşleşen kanal yok`;
    text.textContent = "Arama kanal adına ve kanal ID'sine bakar.";
  } else {
    li.appendChild(svgIcon(panel.icon));
    title.textContent = panel.emptyTitle;
    text.textContent = panel.emptyText;
  }
  li.append(title, text);
  return li;
}

function channelRowItem(row, listName, panel) {
  const li = document.createElement("li");
  li.className = "channel-row";

  const link = document.createElement("a");
  link.className = "channel-link";
  link.href = row.url;
  link.target = "_blank";
  link.rel = "noopener noreferrer";
  link.title = `YouTube'da aç: ${row.id}`;
  const name = document.createElement("span");
  name.className = row.title ? "channel-name" : "channel-name is-unknown";
  const nameText = document.createElement("span");
  nameText.className = "channel-name-text";
  nameText.textContent = row.label;
  name.append(nameText, svgIcon("external"));
  const id = document.createElement("span");
  id.className = "channel-id";
  id.textContent = row.shortId;
  link.append(name, id);

  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "ghost channel-remove";
  btn.dataset.list = listName;
  btn.dataset.channelId = row.id;
  btn.setAttribute("aria-label", `${panel.removeLabel}: ${row.label}`);
  btn.append(svgIcon("x"), document.createTextNode("Kaldır"));

  li.append(link, btn);
  return li;
}

// Re-rendering replaces the rows; keep the list's scroll position and the
// focused button (when its row is still there).
function renderChannelLists() {
  const query = $("channelSearch").value.trim();
  const active = document.activeElement;
  const focusId = active?.classList?.contains("channel-remove") ? active.dataset.channelId : null;
  for (const [listName, panel] of Object.entries(CHANNEL_PANELS)) {
    const ids = channelState.lists[listName] || [];
    const rows = buildChannelRows(ids, { index: channelState.index, cache: channelState.cache, query });
    const list = $(panel.listId);
    const scrollTop = list.scrollTop;
    list.replaceChildren(...(rows.length > 0
      ? rows.map((row) => channelRowItem(row, listName, panel))
      : [channelEmptyItem(panel, ids.length > 0 ? query : "")]));
    list.scrollTop = scrollTop;
    if (focusId && active.dataset.list === listName) {
      list.querySelector(`.channel-remove[data-channel-id="${CSS.escape(focusId)}"]`)?.focus();
    }
    const count = $(panel.countId);
    count.textContent = query ? `${rows.length} / ${ids.length}` : String(ids.length);
    count.title = query ? `${ids.length} kanaldan ${rows.length} tanesi eşleşiyor` : `${ids.length} kanal`;
  }
}

function channelStatus(msg, kind) {
  const el = $("channelStatus");
  el.className = "status" + (kind ? " " + kind : "");
  el.replaceChildren(svgIcon(kind === "err" ? "alert" : "check"), document.createTextNode(msg));
}

async function refreshChannelLists() {
  const token = ++channelRefreshToken;
  try {
    const [lists, local] = await Promise.all([
      getChannelLists(),
      chrome.storage.local.get([STORAGE_KEYS.channelIndex, ...ALL_CACHE_STORAGE_KEYS]),
    ]);
    if (token !== channelRefreshToken) return;
    channelState.lists = lists;
    channelState.index = local[STORAGE_KEYS.channelIndex] || {};
    channelState.cache = mergeCacheBuckets(local);
    renderChannelLists();
  } catch (err) {
    channelStatus("Kanal listeleri okunamadı: " + err.message, "err");
  }
}

// set() and remove() of one save each fire an event; refresh once.
function scheduleChannelRefresh() {
  clearTimeout(channelRefreshTimer);
  channelRefreshTimer = setTimeout(refreshChannelLists, 60);
}

async function onChannelListClick(event) {
  const btn = event.target.closest(".channel-remove");
  if (!btn || btn.disabled) return;
  const listName = btn.dataset.list;
  const panel = CHANNEL_PANELS[listName];
  const channelId = btn.dataset.channelId;
  const list = $(panel.listId);
  const position = [...list.querySelectorAll(".channel-remove")].indexOf(btn);
  const name = buildChannelRows([channelId], channelState)[0]?.label || channelId;
  btn.disabled = true;
  try {
    const update = channelUpdateQueue.then(() => updateChannelList(channelId, panel.action));
    channelUpdateQueue = update.catch(() => {});
    channelState.lists = await update;
    renderChannelLists();
    channelStatus(panel.removedText(name), "ok");
    // Keep keyboard focus in the list after the row goes away.
    const buttons = list.querySelectorAll(".channel-remove");
    const next = buttons[Math.min(position, buttons.length - 1)];
    (next || $("channelSearch")).focus();
  } catch (err) {
    btn.disabled = false;
    channelStatus("Kaldırılamadı: " + err.message, "err");
  }
}

function initChannelsCard() {
  $("channelSearch").addEventListener("input", renderChannelLists);
  for (const panel of Object.values(CHANNEL_PANELS)) {
    $(panel.listId).addEventListener("click", onChannelListClick);
  }
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "sync" && Object.keys(changes).some(isChannelListKey)) scheduleChannelRefresh();
  });
  refreshChannelLists();
}

// ===== Score reports card =====
// Lists the "Skor yanlış" reports the service worker keeps in local storage.
// This page only reads them; removal goes through the SW (single writer).
const reportState = { items: [] };
let reportRefreshToken = 0;
let reportRefreshTimer = null;

function reportEmptyItem() {
  const li = document.createElement("li");
  li.className = "report-empty";
  const title = document.createElement("strong");
  title.textContent = "Henüz skor itirazı yok";
  const text = document.createElement("span");
  text.textContent = "İzleme sayfasındaki panelden bir videoyu \"Skor yüksek\" ya da \"Skor düşük\" diye işaretle.";
  li.append(svgIcon("check"), title, text);
  return li;
}

function reportRowItem(row) {
  const li = document.createElement("li");
  li.className = "report-row";

  const body = document.createElement("div");
  body.className = "report-body";

  const link = document.createElement("a");
  link.className = "report-link";
  link.href = row.url;
  link.target = "_blank";
  link.rel = "noopener noreferrer";
  link.title = `YouTube'da aç: ${row.videoId}`;
  const titleText = document.createElement("span");
  titleText.className = "report-title";
  titleText.textContent = row.title;
  link.append(titleText, svgIcon("external"));

  const meta = document.createElement("div");
  meta.className = "report-meta";
  const score = document.createElement("span");
  score.className = "report-score";
  score.dataset.tier = row.tier;
  score.textContent = String(row.score);
  const direction = document.createElement("span");
  direction.className = "report-direction";
  direction.dataset.direction = row.direction;
  direction.textContent = row.directionLabel;
  meta.append(score, direction);
  if (row.channel) {
    const channel = document.createElement("span");
    channel.className = "report-channel";
    channel.textContent = row.channel;
    meta.appendChild(channel);
  }
  const date = document.createElement("span");
  date.className = "report-date";
  date.textContent = row.dateText;
  meta.appendChild(date);

  body.append(link, meta);
  if (row.note) {
    const note = document.createElement("p");
    note.className = "report-note";
    note.textContent = row.note;
    body.appendChild(note);
  }

  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "ghost report-remove";
  btn.dataset.videoId = row.videoId;
  btn.setAttribute("aria-label", `Skor itirazını kaldır: ${row.title}`);
  btn.append(svgIcon("x"), document.createTextNode("Kaldır"));

  li.append(body, btn);
  return li;
}

function renderReports() {
  const items = reportState.items;
  const rows = buildReportRows(items);
  const list = $("reportList");
  const scrollTop = list.scrollTop;
  list.replaceChildren(...(rows.length > 0 ? rows.map(reportRowItem) : [reportEmptyItem()]));
  list.scrollTop = scrollTop;
  const count = $("reportCount");
  count.textContent = String(items.length);
  count.title = `${items.length} kayıt`;
  $("reportsExport").disabled = items.length === 0;
}

function reportStatus(msg, kind) {
  const el = $("reportStatus");
  el.className = "status" + (kind ? " " + kind : "");
  el.replaceChildren(svgIcon(kind === "err" ? "alert" : "check"), document.createTextNode(msg));
}

async function refreshReports() {
  const token = ++reportRefreshToken;
  try {
    const local = await chrome.storage.local.get(STORAGE_KEYS.scoreReports);
    if (token !== reportRefreshToken) return;
    const v = local[STORAGE_KEYS.scoreReports];
    reportState.items = Array.isArray(v?.items) ? v.items : [];
    renderReports();
  } catch (err) {
    reportStatus("Skor itirazları okunamadı: " + err.message, "err");
  }
}

function scheduleReportRefresh() {
  clearTimeout(reportRefreshTimer);
  reportRefreshTimer = setTimeout(refreshReports, 60);
}

async function onReportListClick(event) {
  const btn = event.target.closest(".report-remove");
  if (!btn || btn.disabled) return;
  const videoId = btn.dataset.videoId;
  const list = $("reportList");
  const position = [...list.querySelectorAll(".report-remove")].indexOf(btn);
  btn.disabled = true;
  let res;
  try {
    res = await chrome.runtime.sendMessage({ type: MESSAGES.SCORE_REPORT_REMOVE, videoId });
  } catch (err) {
    res = { ok: false, error: err.message };
  }
  if (res?.ok) {
    reportState.items = reportState.items.filter((r) => r && r.videoId !== videoId);
    renderReports();
    reportStatus("Kayıt silindi", "ok");
    // Keep keyboard focus in the list after the row goes away.
    const buttons = list.querySelectorAll(".report-remove");
    const next = buttons[Math.min(position, buttons.length - 1)];
    (next || $("reportsExport")).focus();
  } else {
    btn.disabled = false;
    reportStatus("Silinemedi: " + (res?.error || "bilinmeyen hata"), "err");
  }
}

function onReportsExport() {
  try {
    const now = new Date();
    const file = buildExport(reportState.items, { now, extVersion: chrome.runtime.getManifest().version });
    const blob = new Blob([JSON.stringify(file, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = exportFileName(now);
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    reportStatus(`${a.download} indirildi (${file.count} kayıt)`, "ok");
  } catch (err) {
    reportStatus("Hata: " + err.message, "err");
  }
}

function initReportsCard() {
  $("reportList").addEventListener("click", onReportListClick);
  $("reportsExport").addEventListener("click", onReportsExport);
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && changes[STORAGE_KEYS.scoreReports]) scheduleReportRefresh();
  });
  refreshReports();
}

// ===== Theme toggle (light / dark / auto) =====
// Mirrors the head-inline bootstrap, but also wires up the segmented control
// in the header. Persists choice in localStorage so the inline bootstrap
// can apply it before the stylesheet evaluates (avoids FOUC).
const THEME_KEY = "yqs:options:theme";
const THEME_VALUES = ["light", "dark", "auto"];

function getStoredTheme() {
  try {
    const v = localStorage.getItem(THEME_KEY);
    return THEME_VALUES.includes(v) ? v : "auto";
  } catch { return "auto"; }
}

function applyTheme(value) {
  if (!THEME_VALUES.includes(value)) value = "auto";
  document.documentElement.setAttribute("data-theme", value);
  try { localStorage.setItem(THEME_KEY, value); } catch {}
  // Reflect in segmented control UI
  document.querySelectorAll(".theme-btn").forEach((b) => {
    b.classList.toggle("active", b.dataset.themeValue === value);
  });
  // Mirror into chrome.storage.sync so settings JSON export carries it and
  // other extension surfaces (popup, stats) can read it later. Fire-and-forget.
  try {
    chrome.storage.sync.get("yqs_settings", (res) => {
      const cur = res?.yqs_settings || {};
      if (cur.themeMode === value) return;
      chrome.storage.sync.set({ yqs_settings: { ...cur, themeMode: value } });
    });
  } catch {}
}

function initThemeToggle() {
  applyTheme(getStoredTheme());
  document.querySelectorAll(".theme-btn").forEach((btn) => {
    btn.addEventListener("click", () => applyTheme(btn.dataset.themeValue));
  });
}

// ===== Subtitle one-click style presets =====
// Each preset writes a full bundle of subtitle settings. Applying a preset
// updates the form inputs and dispatches change events, which autosave
// writes as one save.

const SUBTITLE_PRESETS = {
  "netflix": {
    label: "Netflix",
    subtitleFontFamily: "sans",
    subtitleFontWeight: 600,
    subtitleFontSize: 26,
    subtitleTextColor: "#ffffff",
    subtitleBgColor: "#000000",
    subtitleBgOpacity: 0,
    subtitleStyle: "line",
    subtitleEdgeType: "thin-outline",
    subtitleEdgeColor: "#000000",
    subtitleEdgeSize: 2,
    subtitleMaxWidth: 70,
  },
  "yt-classic": {
    label: "YouTube classic",
    subtitleFontFamily: "system",
    subtitleFontWeight: 600,
    subtitleFontSize: 22,
    subtitleTextColor: "#ffffff",
    subtitleBgColor: "#000000",
    subtitleBgOpacity: 0.75,
    subtitleStyle: "box",
    subtitleEdgeType: "drop-shadow",
    subtitleEdgeColor: "#000000",
    subtitleEdgeSize: 2,
    subtitleMaxWidth: 84,
  },
  "cinema": {
    label: "Cinema",
    subtitleFontFamily: "humanist",
    subtitleFontWeight: 600,
    subtitleFontSize: 28,
    subtitleTextColor: "#ffffff",
    subtitleBgColor: "#000000",
    subtitleBgOpacity: 0,
    subtitleStyle: "line",
    subtitleEdgeType: "glow",
    subtitleEdgeColor: "#000000",
    subtitleEdgeSize: 3,
    subtitleMaxWidth: 80,
  },
  "fansub": {
    label: "Anime fansub",
    subtitleFontFamily: "rounded",
    subtitleFontWeight: 700,
    subtitleFontSize: 26,
    subtitleTextColor: "#ffeb3b",
    subtitleBgColor: "#000000",
    subtitleBgOpacity: 0,
    subtitleStyle: "line",
    subtitleEdgeType: "thick-outline",
    subtitleEdgeColor: "#000000",
    subtitleEdgeSize: 3,
    subtitleMaxWidth: 80,
  },
  "minimalist": {
    label: "Minimalist (glass)",
    subtitleFontFamily: "sans",
    subtitleFontWeight: 400,
    subtitleFontSize: 22,
    subtitleTextColor: "#ffffff",
    subtitleBgColor: "#000000",
    subtitleBgOpacity: 0.35,
    subtitleStyle: "glass",
    subtitleEdgeType: "none",
    subtitleEdgeColor: "#000000",
    subtitleEdgeSize: 1,
    subtitleMaxWidth: 70,
  },
  "newspaper": {
    label: "Newspaper",
    subtitleFontFamily: "serif",
    subtitleFontWeight: 600,
    subtitleFontSize: 24,
    subtitleTextColor: "#1a1a1a",
    subtitleBgColor: "#fff5e0",
    subtitleBgOpacity: 0.95,
    subtitleStyle: "outlined",
    subtitleEdgeType: "none",
    subtitleEdgeColor: "#1a1a1a",
    subtitleEdgeSize: 2,
    subtitleMaxWidth: 78,
  },
  "high-contrast": {
    label: "High contrast",
    subtitleFontFamily: "accessible",
    subtitleFontWeight: 700,
    subtitleFontSize: 28,
    subtitleTextColor: "#ffeb3b",
    subtitleBgColor: "#000000",
    subtitleBgOpacity: 1.0,
    subtitleStyle: "box",
    subtitleEdgeType: "thin-outline",
    subtitleEdgeColor: "#000000",
    subtitleEdgeSize: 1,
    subtitleMaxWidth: 84,
  },
  "floor": {
    label: "Floor shadow (cinematic)",
    subtitleFontFamily: "humanist",
    subtitleFontWeight: 600,
    subtitleFontSize: 26,
    subtitleTextColor: "#ffffff",
    subtitleBgColor: "#000000",
    subtitleBgOpacity: 0.85,
    subtitleStyle: "floor-shadow",
    subtitleEdgeType: "drop-shadow",
    subtitleEdgeColor: "#000000",
    subtitleEdgeSize: 2,
    subtitleMaxWidth: 80,
  },
};

function applySubtitlePreset(key) {
  const preset = SUBTITLE_PRESETS[key];
  if (!preset) return;
  // Write each field into the form. Sliders also need their label refreshed —
  // dispatching "input" triggers bindLiveLabels.
  for (const [k, v] of Object.entries(preset)) {
    if (k === "label") continue;
    const el = document.getElementById(k);
    if (!el) continue;
    if (el.type === "checkbox") {
      el.checked = !!v;
    } else if (el.tagName === "SELECT") {
      el.value = String(v);
    } else if (el.type === "range" || el.type === "number") {
      // For badge/subtitle opacity (stored 0-1, form 0-100) the form-level
      // representation is what we set. Most presets already use form scale.
      // subtitleBgOpacity: stored 0..1, form 0..100
      if (k === "subtitleBgOpacity") {
        el.value = Math.round(v * 100);
      } else {
        el.value = String(v);
      }
    } else if (el.type === "color") {
      el.value = v;
    } else {
      el.value = String(v);
    }
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
  }
  // Refresh preview explicitly in case nothing fired its handler.
  if (typeof updateSubtitlePreview === "function") updateSubtitlePreview();
}

// ===== Modern color picker widget =====
// Wraps a native <input type="color"> with a curated palette popover so users
// don't have to launch the OS color dialog for common subtitle picks. The
// underlying <input id="X"> is still the source of truth (so collectSettings
// can read .value off it) — we just hide it visually and proxy clicks/changes.

const SUBTITLE_PALETTE = [
  // Row 1: classic readable whites/grays
  "#ffffff", "#f5f5f5", "#cccccc", "#888888",
  "#333333", "#1a1a1a", "#000000",
  // Row 1 continued: cinema beige
  "#fff5e0",
  // Row 2: subtitle yellows
  "#ffeb3b", "#ffd54f", "#ffc107", "#ffa726",
  // Row 2 continued: warm reds/oranges
  "#ff7043", "#e53935", "#c2185b", "#ad1457",
  // Row 3: greens / cyan (clarity)
  "#00e676", "#00c853", "#26c6da", "#00bcd4",
  // Row 3 continued: blues
  "#42a5f5", "#1e88e5", "#3949ab", "#5e35b1",
];

function isHex6(s) { return /^#[0-9a-f]{6}$/i.test(s || ""); }
function normalizeHex(s) {
  if (!s) return null;
  let v = s.trim();
  if (!v.startsWith("#")) v = "#" + v;
  return isHex6(v) ? v.toLowerCase() : null;
}

// Wraps inputId (an <input type="color">) with a popover-based picker. Idempotent.
function attachColorPicker(inputId) {
  const input = document.getElementById(inputId);
  if (!input) return;
  if (input.dataset.yqsCpWrapped === "1") return;
  input.dataset.yqsCpWrapped = "1";

  // Hide original input but keep it in the DOM as source-of-truth value carrier.
  input.style.display = "none";

  const wrap = document.createElement("div");
  wrap.className = "yqs-cp";
  input.parentElement.insertBefore(wrap, input);
  wrap.appendChild(input);

  // Swatch button
  const swatch = document.createElement("button");
  swatch.type = "button";
  swatch.className = "yqs-cp-swatch";
  swatch.setAttribute("aria-label", "Renk seç");
  wrap.appendChild(swatch);

  // Popover
  const popover = document.createElement("div");
  popover.className = "yqs-cp-popover";
  popover.innerHTML = `
    <div class="yqs-cp-section-label">Palet</div>
    <div class="yqs-cp-palette" role="listbox"></div>
    <div class="yqs-cp-section-label">Hex</div>
    <div class="yqs-cp-hex-row">
      <span class="yqs-cp-hex-prefix">#</span>
      <input class="yqs-cp-hex" type="text" maxlength="7" inputmode="text" autocomplete="off" />
      <input class="yqs-cp-hex-pick" type="color" />
    </div>
  `;
  wrap.appendChild(popover);

  const paletteEl = popover.querySelector(".yqs-cp-palette");
  const hexInput = popover.querySelector(".yqs-cp-hex");
  const nativePick = popover.querySelector(".yqs-cp-hex-pick");

  // Render palette cells
  SUBTITLE_PALETTE.forEach((color) => {
    const cell = document.createElement("button");
    cell.type = "button";
    cell.className = "yqs-cp-cell";
    cell.style.setProperty("--cell-color", color);
    cell.dataset.color = color;
    cell.setAttribute("aria-label", color);
    cell.setAttribute("role", "option");
    cell.addEventListener("click", (e) => {
      e.preventDefault();
      setValue(color);
      closePopover();
    });
    paletteEl.appendChild(cell);
  });

  function refreshSwatch() {
    const v = input.value || "#000000";
    swatch.style.setProperty("--swatch-color", v);
    hexInput.value = (v.startsWith("#") ? v.slice(1) : v).toUpperCase();
    nativePick.value = v;
    paletteEl.querySelectorAll(".yqs-cp-cell").forEach((c) => {
      c.setAttribute("aria-selected", c.dataset.color.toLowerCase() === v.toLowerCase() ? "true" : "false");
    });
  }

  function setValue(v) {
    const norm = normalizeHex(v);
    if (!norm) return;
    input.value = norm;
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
    refreshSwatch();
  }

  function openPopover() {
    wrap.classList.add("is-open");
    setTimeout(() => document.addEventListener("click", onOutsideClick, true), 0);
  }
  function closePopover() {
    wrap.classList.remove("is-open");
    document.removeEventListener("click", onOutsideClick, true);
  }
  function onOutsideClick(e) {
    if (!wrap.contains(e.target)) closePopover();
  }

  swatch.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
    wrap.classList.contains("is-open") ? closePopover() : openPopover();
  });
  hexInput.addEventListener("input", () => {
    const v = "#" + hexInput.value;
    const norm = normalizeHex(v);
    if (norm) setValue(norm);
  });
  nativePick.addEventListener("input", () => setValue(nativePick.value));

  // Programmatic .value writes (load()) don't fire native events. We dispatch
  // "change" on those inputs after load() completes (see DOMContentLoaded
  // setup at the bottom of this file), so this listener catches them.
  input.addEventListener("change", refreshSwatch);
  input.addEventListener("input", refreshSwatch);

  refreshSwatch();
}

// ===== Tab navigation =====
// Clicking a .tab button activates the matching .tab-panel. Remembers the
// last-viewed tab in sessionStorage so the user lands back where they were
// after a page reload.
const TAB_KEY = "yqs:options:lastTab";

function switchTab(tabId) {
  document.querySelectorAll(".tab").forEach((t) => {
    t.classList.toggle("active", t.dataset.tab === tabId);
  });
  document.querySelectorAll(".tab-panel").forEach((p) => {
    p.classList.toggle("active", p.dataset.tab === tabId);
  });
  try { sessionStorage.setItem(TAB_KEY, tabId); } catch {}
}

function initTabs() {
  document.querySelectorAll(".tab").forEach((btn) => {
    btn.addEventListener("click", () => switchTab(btn.dataset.tab));
  });
  let last = null;
  try { last = sessionStorage.getItem(TAB_KEY); } catch {}
  if (last && document.querySelector(`.tab[data-tab="${last}"]`)) {
    switchTab(last);
  }
}

// ===== Subtitle live preview =====
// Reuses the shared subtitle-style.js helper (loaded via <script> in
// options.html) so the live preview matches YouTube's overlay 1:1.

function updateSubtitlePreview() {
  const el = $("subtitlePreviewText");
  if (!el || !globalThis.yqsSubtitleStyle) return;
  const { SUBTITLE_FONT_STACKS, computeSubtitleEdgeCSS, applySubtitleBackground } = globalThis.yqsSubtitleStyle;
  const family = $("subtitleFontFamily")?.value || "system";
  const weight = $("subtitleFontWeight")?.value || "600";
  const size = Number($("subtitleFontSize")?.value || 24);
  const textColor = $("subtitleTextColor")?.value || "#ffffff";
  const bgColor = $("subtitleBgColor")?.value || "#000000";
  const bgOpacity = (Number($("subtitleBgOpacity")?.value || 75)) / 100;
  const style = $("subtitleStyle")?.value || "box";
  const edgeType = $("subtitleEdgeType")?.value || "drop-shadow";
  const edgeColor = $("subtitleEdgeColor")?.value || "#000000";
  const edgeSize = Number($("subtitleEdgeSize")?.value || 2);
  const maxW = Math.max(30, Math.min(100, Number($("subtitleMaxWidth")?.value || 84)));

  el.style.maxWidth = maxW + "%";
  el.style.fontFamily = SUBTITLE_FONT_STACKS[family] || SUBTITLE_FONT_STACKS.system;
  el.style.fontWeight = weight;
  el.style.fontSize = size + "px";
  el.style.color = textColor;
  el.style.textShadow = computeSubtitleEdgeCSS(edgeType, edgeColor, edgeSize);
  applySubtitleBackground(el, style, bgColor, bgOpacity);
}

function bindSubtitlePreview() {
  const ids = [
    "subtitleFontFamily", "subtitleFontWeight", "subtitleFontSize",
    "subtitleTextColor", "subtitleBgColor", "subtitleBgOpacity",
    "subtitleMaxWidth", "subtitleStyle",
    "subtitleEdgeType", "subtitleEdgeColor", "subtitleEdgeSize",
  ];
  for (const id of ids) {
    const el = $(id);
    if (!el) continue;
    el.addEventListener("input", updateSubtitlePreview);
    el.addEventListener("change", updateSubtitlePreview);
  }
}

// ===== Theme tab (YouTube palette) =====
// The Theme tab lets the user pick a preset palette (or "custom"), optionally
// override the accent color, and preview both in a mini YT mockup. The
// selected key is stored in a hidden <input id="ytPalette-selected"> so
// collectSettings can read it without scanning the radio cards. Live preview
// applies palette colors directly to the mockup via inline CSS variables —
// it doesn't touch YouTube itself; that happens via the content script when
// settings are saved.

const PALETTE_SLOTS = ["bg", "surface", "raised", "text", "textSecondary", "accent", "border"];

function ensurePaletteSelectedInput() {
  // Hidden input that holds the current palette key. Created if missing so
  // we don't have to thread it through the HTML.
  let el = $("ytPalette-selected");
  if (!el) {
    el = document.createElement("input");
    el.type = "hidden";
    el.id = "ytPalette-selected";
    el.value = "system";
    document.body.appendChild(el);
  }
  return el;
}

function buildPresetGrid() {
  const grid = $("themePresetGrid");
  if (!grid) return;
  grid.innerHTML = "";
  for (const key of PRESET_ORDER) {
    const preset = PRESETS[key];
    const card = document.createElement("button");
    card.type = "button";
    card.className = "preset-card";
    card.dataset.preset = key;
    card.setAttribute("role", "radio");
    const label = preset ? preset.label : "YouTube (varsayılan)";
    const colors = preset ? preset.colors : null;
    if (colors) {
      card.innerHTML = `
        <div class="preset-swatches" style="background:${colors.bg}">
          <span class="ps-dot" style="background:${colors.surface}"></span>
          <span class="ps-dot" style="background:${colors.accent}"></span>
          <span class="ps-dot" style="background:${colors.text}"></span>
        </div>
        <div class="preset-label">${label}</div>
      `;
    } else {
      card.innerHTML = `
        <div class="preset-swatches preset-system">
          <span>—</span>
        </div>
        <div class="preset-label">${label}</div>
      `;
    }
    card.addEventListener("click", () => { selectPalette(key); autosave.schedule(); });
    grid.appendChild(card);
  }
  // Custom card at the end
  const custom = document.createElement("button");
  custom.type = "button";
  custom.className = "preset-card preset-custom";
  custom.dataset.preset = "custom";
  custom.setAttribute("role", "radio");
  custom.innerHTML = `
    <div class="preset-swatches preset-rainbow"></div>
    <div class="preset-label">Custom</div>
  `;
  custom.addEventListener("click", () => { selectPalette("custom"); autosave.schedule(); });
  grid.appendChild(custom);
}

function buildAccentDropdown() {
  const sel = $("ytAccent");
  if (!sel) return;
  sel.innerHTML = "";
  for (const name of ACCENT_NAMES) {
    const opt = document.createElement("option");
    opt.value = name;
    opt.textContent = name === "default" ? "Default (preset accent)" : name;
    if (name !== "default") {
      const css = name.replace(/\s+/g, "").toLowerCase();
      opt.style.color = css;
    }
    sel.appendChild(opt);
  }
}

function selectPalette(key) {
  const input = ensurePaletteSelectedInput();
  input.value = key;
  document.querySelectorAll(".preset-card").forEach((c) => {
    c.classList.toggle("active", c.dataset.preset === key);
    c.setAttribute("aria-checked", c.dataset.preset === key ? "true" : "false");
  });
  const customCard = $("customPaletteCard");
  if (customCard) customCard.hidden = key !== "custom";
  updateThemePreview();
}

function getCurrentPaletteColors() {
  const key = $("ytPalette-selected")?.value || "system";
  if (key === "system") return null;
  let colors;
  if (key === "custom") {
    const out = {};
    for (const s of PALETTE_SLOTS) {
      const el = $("ytcc-" + s);
      out[s] = el && /^#[0-9a-f]{6}$/i.test(el.value) ? el.value : DEFAULT_CUSTOM_COLORS[s];
    }
    colors = out;
  } else {
    const preset = PRESETS[key];
    if (!preset || !preset.colors) return null;
    colors = { ...preset.colors };
  }
  const accent = $("ytAccent")?.value;
  if (accent && accent !== "default") {
    colors = { ...colors, accent: accent.replace(/\s+/g, "").toLowerCase() };
  }
  return colors;
}

function updateThemePreview() {
  const root = $("themePreview");
  if (!root) return;
  const colors = getCurrentPaletteColors();
  if (!colors) {
    // System → reset to neutral default look so the preview communicates
    // "no override".
    root.removeAttribute("style");
    root.classList.add("tp-system");
    return;
  }
  root.classList.remove("tp-system");
  for (const slot of PALETTE_SLOTS) {
    root.style.setProperty("--tp-" + slot, colors[slot]);
  }
}

function bindCustomColorInputs() {
  for (const s of PALETTE_SLOTS) {
    const el = $("ytcc-" + s);
    if (!el) continue;
    el.addEventListener("input", updateThemePreview);
    el.addEventListener("change", updateThemePreview);
  }
}

// Builds the Tema tab's cards and accent list and binds their listeners; once.
function initThemeTab() {
  buildPresetGrid();
  buildAccentDropdown();
  bindCustomColorInputs();
  $("ytAccent")?.addEventListener("change", updateThemePreview);
}

// Puts the stored palette settings into the Tema tab; safe to call again.
function loadThemeTab(settings) {
  if ($("applyPaletteOnYouTube")) {
    $("applyPaletteOnYouTube").checked = settings.applyPaletteOnYouTube !== false;
  }

  const palette = settings.ytPalette || "system";
  selectPalette(palette in PRESETS || palette === "custom" ? palette : "system");

  if ($("ytAccent")) {
    $("ytAccent").value = ACCENT_NAMES.includes(settings.ytAccent) ? settings.ytAccent : "default";
  }

  // Seed custom color pickers from saved custom colors (or default seed)
  const custom = settings.ytPaletteCustom || DEFAULT_CUSTOM_COLORS;
  for (const s of PALETTE_SLOTS) {
    const el = $("ytcc-" + s);
    if (!el) continue;
    // Color inputs only accept #rrggbb. Convert/skip non-hex (e.g. rgba border).
    const v = custom[s];
    if (typeof v === "string" && /^#[0-9a-f]{6}$/i.test(v)) {
      el.value = v;
    } else {
      // Fallback to default seed for the slot so picker has a sane value.
      el.value = DEFAULT_CUSTOM_COLORS[s] && /^#[0-9a-f]{6}$/i.test(DEFAULT_CUSTOM_COLORS[s])
        ? DEFAULT_CUSTOM_COLORS[s] : "#000000";
    }
  }

  updateThemePreview();
}

document.addEventListener("DOMContentLoaded", () => {
  initThemeToggle();
  initTabs();
  initPhase3Controls();
  bindLiveLabels();
  initChannelsCard();
  initReportsCard();
  // Upgrade native color inputs into the curated picker. Subtitle: text/bg/edge.
  // Badge: number color. (badgeTextColor stays native — not subtitle-related;
  // can be migrated later if we want consistency.)
  ["subtitleTextColor", "subtitleBgColor", "subtitleEdgeColor"]
    .forEach(attachColorPicker);
  bindSubtitlePreview();
  initAutosave();
  $("clearCache").addEventListener("click", onClearCache);
  $("resetDefaults").addEventListener("click", onResetDefaults);
  $("toggleApiKeyVisibility").addEventListener("click", onToggleApiKeyVisibility);
  $("exportSettings").addEventListener("click", onExportSettings);
  $("importSettings").addEventListener("click", onImportClick);
  $("importFile").addEventListener("change", onImportFileChosen);
  if ($("resetSubtitlePosition")) {
    $("resetSubtitlePosition").addEventListener("click", onResetSubtitlePosition);
  }
  if ($("applySubtitlePreset")) {
    $("applySubtitlePreset").addEventListener("click", () => {
      const key = $("subtitlePreset")?.value;
      if (!key) {
        ioStatus("Önce bir şablon seç.", "err");
        setTimeout(() => ioStatus(""), 2000);
        return;
      }
      applySubtitlePreset(key);
      ioStatus(`✓ "${SUBTITLE_PRESETS[key].label}" şablonu uygulandı.`, "ok");
      setTimeout(() => ioStatus(""), 3000);
    });
  }
  load().then(async () => {
    // Surface load()'s programmatic .value writes to our color-picker
    // refresh listener (which only fires on real events).
    ["subtitleTextColor", "subtitleBgColor", "subtitleEdgeColor"].forEach((id) => {
      document.getElementById(id)?.dispatchEvent(new Event("change"));
    });
    updateSubtitlePreview();
    // Theme tab loads from settings, so wait for load() to populate the cache.
    const settings = await getSettings();
    // If settings.themeMode disagrees with localStorage (e.g. just imported a
    // JSON), sync local and re-apply so the next page load doesn't flicker.
    if (settings.themeMode && THEME_VALUES.includes(settings.themeMode)) {
      const local = getStoredTheme();
      if (settings.themeMode !== local) applyTheme(settings.themeMode);
    }
    initThemeTab();
    loadThemeTab(settings);
    autosave.reset(settings);
  });
});
