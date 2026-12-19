import { getSettings, saveSettings } from "../shared/storage.js";
import { MESSAGES, DAILY_QUOTA_LIMIT } from "../shared/constants.js";
import { formatSavedDuration } from "../background/time-saved.js";
import { checkView, errorText } from "../shared/updater.js";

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

  $("autoSkipSponsorSegments").checked = !!settings.autoSkipSponsorSegments;
  $("valleyAutoSpeedEnabled").checked = !!settings.valleyAutoSpeedEnabled;

  $("apiKeyStatus").textContent = settings.apiKey ? "✓ ayarlı" : "girilmedi";
  $("apiKeyStatus").className = settings.apiKey ? "status ok" : "status warn";

  try {
    const [quotaResp, savedResp] = await Promise.all([
      chrome.runtime.sendMessage({ type: MESSAGES.GET_QUOTA }).catch(() => null),
      chrome.runtime.sendMessage({ type: MESSAGES.GET_TIME_SAVED }).catch(() => null),
    ]);
    if (quotaResp && quotaResp.ok) {
      $("quotaStatus").textContent = `${quotaResp.used} / ${quotaResp.limit || DAILY_QUOTA_LIMIT}`;
    }
    if (savedResp && savedResp.ok && savedResp.stats) {
      const total = savedResp.stats.totalSec || 0;
      const month = savedResp.stats.thisMonthSec || 0;
      $("timeSavedStatus").textContent = total > 0
        ? `${formatSavedDuration(total)}${month > 0 && month !== total ? ` (bu ay ${formatSavedDuration(month)})` : ""}`
        : "0 sn";
      $("timeSavedStatus").className = total > 0 ? "status ok" : "status";
    }
  } catch {
    $("quotaStatus").textContent = "—";
  }

  await initUpdateRow();
}

function showUpdate(text, tone) {
  $("updateStatus").textContent = text;
  $("updateStatus").className = tone ? `status ${tone}` : "status";
}

async function initUpdateRow() {
  const running = chrome.runtime.getManifest().version;
  showUpdate(running, "");
  let resp;
  try {
    resp = await chrome.runtime.sendMessage({ type: MESSAGES.UPDATE_CHECK });
  } catch {
    resp = undefined;
  }
  const view = checkView(resp, running);
  showUpdate(view.text, view.tone);
  $("updateInstall").hidden = !view.canInstall;
  $("updateInstall").disabled = false;
}

$("updateInstall").addEventListener("click", async () => {
  $("updateInstall").disabled = true;
  showUpdate("Kuruluyor…", "");
  let resp;
  try {
    resp = await chrome.runtime.sendMessage({ type: MESSAGES.UPDATE_INSTALL });
  } catch {
    // The extension reloaded mid-call: Chrome closes this popup.
    return;
  }
  if (resp && resp.ok === false) {
    showUpdate(`${errorText(resp.error)} (${resp.error})`, "err");
    $("updateInstall").disabled = false;
  }
});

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

$("autoSkipSponsorSegments").addEventListener("change", (e) => {
  queueSave({ autoSkipSponsorSegments: e.target.checked }, true);
});

$("valleyAutoSpeedEnabled").addEventListener("change", (e) => {
  queueSave({ valleyAutoSpeedEnabled: e.target.checked }, true);
});

document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "hidden") flushSave();
});
window.addEventListener("pagehide", flushSave);

$("openOptions").addEventListener("click", () => {
  chrome.runtime.openOptionsPage();
});

$("openStats").addEventListener("click", () => {
  chrome.tabs.create({ url: chrome.runtime.getURL("src/stats/stats.html") });
});

document.addEventListener("DOMContentLoaded", init);
