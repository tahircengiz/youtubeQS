import { getSettings, saveSettings } from "../shared/storage.js";
import { DEFAULT_SETTINGS, MESSAGES, DAILY_QUOTA_LIMIT } from "../shared/constants.js";

const $ = (id) => document.getElementById(id);

const weightKeys = ["engagement", "sentiment", "discussion", "channelPerf", "channelTrust", "replayValue", "descriptionQuality"];
const thresholdKeys = ["green", "yellow", "orange"];

const showKeys = ["showOnHome", "showOnSearch", "showOnWatch", "showOnSidebar", "showOnChannel"];
const toggleKeys = ["enabled", "useReturnYouTubeDislike", "useSponsorBlock", "useMostReplayed", "useDeArrow", "useDeArrowThumbnails", "hideFilterEnabled", "hideLowConfidence", "hideWatched", "dimWatched", "enableSponsorTimeline", ...showKeys];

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

// ===== Export / Import settings =====

const EXPORT_FORMAT = "youtubeQS-settings";
const EXPORT_VERSION = 1;

function ioStatus(msg, kind) {
  const el = $("ioStatus");
  el.className = "status" + (kind ? " " + kind : "");
  el.textContent = msg;
}

async function onExportSettings() {
  try {
    const settings = await getSettings();
    const includeApiKey = $("includeApiKey").checked;
    const payload = { ...settings };
    if (!includeApiKey) delete payload.apiKey;

    const file = {
      _format: EXPORT_FORMAT,
      _version: EXPORT_VERSION,
      _exportedAt: new Date().toISOString(),
      settings: payload,
    };
    const blob = new Blob([JSON.stringify(file, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    const ts = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
    a.href = url;
    a.download = `youtubeQS-settings-${ts}.json`;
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
    const text = await file.text();
    const data = JSON.parse(text);
    if (data?._format !== EXPORT_FORMAT) {
      throw new Error("Geçersiz format: youtubeQS export dosyası değil");
    }
    if (typeof data._version !== "number" || data._version > EXPORT_VERSION) {
      throw new Error(`Desteklenmeyen versiyon: ${data._version}`);
    }
    if (!data.settings || typeof data.settings !== "object") {
      throw new Error("settings alanı eksik veya geçersiz");
    }
    // Merge with defaults so missing keys fill in from defaults.
    const current = await getSettings();
    const next = {
      ...DEFAULT_SETTINGS,
      ...current,
      ...data.settings,
      weights: { ...DEFAULT_SETTINGS.weights, ...(data.settings.weights || {}) },
      thresholds: { ...DEFAULT_SETTINGS.thresholds, ...(data.settings.thresholds || {}) },
    };
    // If the export didn't include apiKey, keep the current one.
    if (data.settings.apiKey === undefined) next.apiKey = current.apiKey;

    await saveSettings(next);
    await load();
    ioStatus(`✓ İçeri aktarıldı (${data._exportedAt ? "kaynak tarih: " + new Date(data._exportedAt).toLocaleString() : "tarihsiz"})`, "ok");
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

document.addEventListener("DOMContentLoaded", () => {
  bindLiveLabels();
  $("save").addEventListener("click", onSave);
  $("clearCache").addEventListener("click", onClearCache);
  $("resetDefaults").addEventListener("click", onResetDefaults);
  $("toggleApiKeyVisibility").addEventListener("click", onToggleApiKeyVisibility);
  $("exportSettings").addEventListener("click", onExportSettings);
  $("importSettings").addEventListener("click", onImportClick);
  $("importFile").addEventListener("change", onImportFileChosen);
  load();
});
