import { getSettings, saveSettings } from "../shared/storage.js";
import { DEFAULT_SETTINGS, MESSAGES, DAILY_QUOTA_LIMIT } from "../shared/constants.js";

const $ = (id) => document.getElementById(id);

const weightKeys = ["engagement", "sentiment", "discussion", "channelPerf", "channelTrust", "replayValue", "descriptionQuality"];
const thresholdKeys = ["green", "yellow", "orange"];

const showKeys = ["showOnHome", "showOnSearch", "showOnWatch", "showOnSidebar", "showOnChannel"];
const toggleKeys = ["enabled", "useReturnYouTubeDislike", "useSponsorBlock", "useMostReplayed", "useDeArrow", "hideFilterEnabled", "hideLowConfidence", "hideWatched", "dimWatched", "enableSponsorTimeline", ...showKeys];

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

  thresholdKeys.forEach((k) => {
    $("t-" + k).value = settings.thresholds[k];
    $("t-" + k + "-val").textContent = String(settings.thresholds[k]);
  });

  $("hideBelowScore").value = settings.hideBelowScore;
  $("hideBelowScore-val").textContent = String(settings.hideBelowScore);

  refreshQuotaInfo();
}

function bindLiveLabels() {
  weightKeys.forEach((k) => {
    $("w-" + k).addEventListener("input", (e) => {
      $("w-" + k + "-val").textContent = e.target.value + "%";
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
}

function collectSettings() {
  const settings = { ...DEFAULT_SETTINGS };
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

  return settings;
}

async function onSave() {
  const status = $("saveStatus");
  status.className = "status";
  status.textContent = "Kaydediliyor…";
  try {
    const settings = collectSettings();
    await saveSettings(settings);
    status.className = "status ok";
    status.textContent = "✓ Kaydedildi";
    setTimeout(() => (status.textContent = ""), 2000);

    if (settings.apiKey) {
      validateApiKey(settings.apiKey);
    } else {
      $("apiKeyStatus").textContent = "";
      $("apiKeyStatus").className = "status";
    }
  } catch (err) {
    status.className = "status err";
    status.textContent = "Hata: " + err.message;
  }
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
  const current = await getSettings();
  const next = { ...DEFAULT_SETTINGS, apiKey: current.apiKey };
  await saveSettings(next);
  await load();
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

document.addEventListener("DOMContentLoaded", () => {
  bindLiveLabels();
  $("save").addEventListener("click", onSave);
  $("clearCache").addEventListener("click", onClearCache);
  $("resetDefaults").addEventListener("click", onResetDefaults);
  $("toggleApiKeyVisibility").addEventListener("click", onToggleApiKeyVisibility);
  load();
});
