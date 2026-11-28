import { getSettings } from "../shared/storage.js";
import { MESSAGES, DAILY_QUOTA_LIMIT } from "../shared/constants.js";

const $ = (id) => document.getElementById(id);

let saveTimer = null;
function debouncedSet(partial) {
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(async () => {
    saveTimer = null;
    const current = await getSettings();
    const next = { ...current, ...partial };
    await chrome.storage.sync.set({ yqs_settings: next });
  }, 150);
}

function applyFilterEnabled(enabled) {
  $("filterSliderBlock").classList.toggle("disabled", !enabled);
  $("lowConfWrap").classList.toggle("disabled", !enabled);
  $("hideLowConfidence").disabled = !enabled;
  $("hideBelowScore").disabled = !enabled;
}

async function init() {
  const settings = await getSettings();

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
  debouncedSet({ enabled: e.target.checked });
});

$("hideFilterEnabled").addEventListener("change", (e) => {
  applyFilterEnabled(e.target.checked);
  debouncedSet({ hideFilterEnabled: e.target.checked });
});

$("hideBelowScore").addEventListener("input", (e) => {
  $("hideBelowScore-val").textContent = e.target.value;
  debouncedSet({ hideBelowScore: parseInt(e.target.value, 10) });
});

$("hideLowConfidence").addEventListener("change", (e) => {
  debouncedSet({ hideLowConfidence: e.target.checked });
});

$("openOptions").addEventListener("click", () => {
  chrome.runtime.openOptionsPage();
});

document.addEventListener("DOMContentLoaded", init);
