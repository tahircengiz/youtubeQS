import { getSettings, saveSettings } from "../shared/storage.js";
import { MESSAGES, DAILY_QUOTA_LIMIT } from "../shared/constants.js";

const $ = (id) => document.getElementById(id);

let saveTimer = null;
let pendingPartial = {};
let saveChain = Promise.resolve();

function flushSave() {
  if (saveTimer) {
    clearTimeout(saveTimer);
    saveTimer = null;
  }
  const patch = pendingPartial;
  pendingPartial = {};
  if (Object.keys(patch).length === 0) return saveChain;
  saveChain = saveChain
    .then(async () => {
      const current = await getSettings();
      await saveSettings({ ...current, ...patch });
    })
    .catch((err) => console.warn("[yqs:popup] save failed:", err));
  return saveChain;
}

function queueSave(partial, immediate = false) {
  Object.assign(pendingPartial, partial);
  if (immediate) {
    flushSave();
    return;
  }
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(flushSave, 150);
}

function applyFilterEnabled(enabled) {
  $("filterSliderBlock").classList.toggle("disabled", !enabled);
  $("lowConfWrap").classList.toggle("disabled", !enabled);
  $("hideLowConfidence").disabled = !enabled;
  $("hideBelowScore").disabled = !enabled;
}

async function init() {
  const settings = await getSettings();

  if (settings.themeMode && ["light", "dark", "auto"].includes(settings.themeMode)) {
    document.documentElement.setAttribute("data-theme", settings.themeMode);
    try { localStorage.setItem("yqs:options:theme", settings.themeMode); } catch {}
  }

  $("enabled").checked = !!settings.enabled;

  $("hideFilterEnabled").checked = !!settings.hideFilterEnabled;
  $("hideBelowScore").value = settings.hideBelowScore;
  $("hideBelowScore-val").textContent = String(settings.hideBelowScore);
  $("hideLowConfidence").checked = !!settings.hideLowConfidence;
  applyFilterEnabled(!!settings.hideFilterEnabled);

  $("apiKeyStatus").textContent = settings.apiKey ? "✓ ayarlı" : "girilmedi";
  $("apiKeyStatus").className = settings.apiKey ? "status ok" : "status warn";

  try {
    const resp = await chrome.runtime.sendMessage({ type: MESSAGES.GET_QUOTA });
    if (resp && resp.ok) {
      $("quotaStatus").textContent = `${resp.used} / ${resp.limit || DAILY_QUOTA_LIMIT}`;
    }
  } catch {
    $("quotaStatus").textContent = "—";
  }
}

$("enabled").addEventListener("change", (e) => {
  queueSave({ enabled: e.target.checked }, true);
});

$("hideFilterEnabled").addEventListener("change", (e) => {
  applyFilterEnabled(e.target.checked);
  queueSave({ hideFilterEnabled: e.target.checked }, true);
});

$("hideBelowScore").addEventListener("input", (e) => {
  $("hideBelowScore-val").textContent = e.target.value;
  queueSave({ hideBelowScore: parseInt(e.target.value, 10) }, false);
});

$("hideBelowScore").addEventListener("change", (e) => {
  $("hideBelowScore-val").textContent = e.target.value;
  queueSave({ hideBelowScore: parseInt(e.target.value, 10) }, true);
});

$("hideLowConfidence").addEventListener("change", (e) => {
  queueSave({ hideLowConfidence: e.target.checked }, true);
});

document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "hidden") flushSave();
});
window.addEventListener("pagehide", flushSave);

$("openOptions").addEventListener("click", () => {
  chrome.runtime.openOptionsPage();
});

document.addEventListener("DOMContentLoaded", init);
