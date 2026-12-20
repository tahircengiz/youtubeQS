// One-click update: pure logic shared by the service worker and the popup.
// No chrome.* here; callers inject storage, native messaging and reload.
// Contracts: docs/delix/SPEC.md REQ-1/REQ-2, docs/delix/contracts/native-host.md.

export const NATIVE_HOST = "com.youtubeqs.updater";
export const CHECK_TTL_MS = 6 * 60 * 60 * 1000;

const VERSION_RE = /^(\d+)\.(\d+)\.(\d+)$/;
const HOST_NOT_FOUND = "Specified native messaging host not found";
const HOST_FORBIDDEN = "Access to the specified native messaging host is forbidden";

const ERROR_TEXTS = {
  bad_request: "Geçersiz istek",
  not_installed: "Kurulum bulunamadı",
  network: "GitHub'a ulaşılamadı",
  bad_release: "Release kaydı beklenen biçimde değil",
  not_newer: "Kurulu sürüm zaten güncel",
  too_large: "Dosya boyut sınırını aşıyor",
  bad_redirect: "İndirme beklenmeyen bir adrese yönlendi",
  digest_mismatch: "İndirilen dosya doğrulanamadı",
  bad_zip: "Paket bozuk ya da güvenli değil",
  version_mismatch: "Paket sürümü etiketle uyuşmuyor",
  permission_change: "Bu sürüm yeni izin istiyor; kurulum betiğiyle kur",
  forbidden_origin: "Güncelleyici bu kurulum için değil",
  busy: "Başka bir güncelleme sürüyor",
  io: "Dosya sistemi hatası",
  internal: "Güncelleyicide beklenmeyen hata",
  native_error: "Güncelleyiciyle iletişim kurulamadı",
  bad_response: "Güncelleyiciden beklenmeyen cevap",
  host_missing: "Güncelleyici kurulu değil (README › Tek tıkla güncelleme)",
  host_forbidden: "Güncelleyici bu kurulum için değil",
  forbidden_sender: "Bu sayfadan güncelleme yapılamaz",
};
const UNKNOWN_TEXT = "Beklenmeyen hata";

function parseVersion(v) {
  const m = typeof v === "string" ? VERSION_RE.exec(v) : null;
  return m ? m.slice(1).map(Number) : null;
}

export function compareVersions(a, b) {
  const pa = parseVersion(a) || [0, 0, 0];
  const pb = parseVersion(b) || [0, 0, 0];
  for (let i = 0; i < 3; i++) {
    if (pa[i] !== pb[i]) return pa[i] > pb[i] ? 1 : -1;
  }
  return 0;
}

export function isFresh(checkedAt, now) {
  if (!Number.isFinite(checkedAt)) return false;
  const age = now - checkedAt;
  return age >= 0 && age < CHECK_TTL_MS;
}

// K57: only extension pages; a content script's sender.url is the web page.
export function isTrustedSender(sender, runtimeId, rootUrl) {
  return !!sender && sender.id === runtimeId && typeof sender.url === "string" && sender.url.startsWith(rootUrl);
}

export function nativeErrorCode(message) {
  if (typeof message !== "string") return null;
  if (message.includes(HOST_NOT_FOUND)) return "host_missing";
  if (message.includes(HOST_FORBIDDEN)) return "host_forbidden";
  return null;
}

export function stateFromHost(resp, now) {
  if (resp && resp.ok === true && parseVersion(resp.installed) && parseVersion(resp.latest)) {
    return {
      ok: true,
      checkedAt: now,
      installed: resp.installed,
      latest: resp.latest,
      newer: compareVersions(resp.latest, resp.installed) > 0,
    };
  }
  if (resp && resp.ok === false && typeof resp.error === "string") {
    return { ok: false, error: resp.error };
  }
  return { ok: false, error: "bad_response" };
}

export function errorText(code) {
  return Object.prototype.hasOwnProperty.call(ERROR_TEXTS, code) ? ERROR_TEXTS[code] : UNKNOWN_TEXT;
}

// What the popup's version row shows. The row label already reads "Sürüm".
export function checkView(resp, runningVersion) {
  if (resp && resp.ok === true) {
    if (resp.newer) {
      return { text: `${resp.installed} · v${resp.latest} hazır`, tone: "warn", canInstall: true };
    }
    return { text: `${resp.installed} · Güncel`, tone: "ok", canInstall: false };
  }
  const code = resp && typeof resp.error === "string" ? resp.error : "bad_response";
  if (code === "host_missing" || code === "host_forbidden") {
    return { text: errorText(code), tone: "", canInstall: false };
  }
  return { text: `${runningVersion} · Denetlenemedi: ${errorText(code)} (${code})`, tone: "err", canInstall: false };
}

export async function runCheck({ storageGet, storageSet, sendNative, now, runningVersion }) {
  const cached = await storageGet();
  if (
    cached &&
    isFresh(cached.checkedAt, now) &&
    parseVersion(cached.installed) &&
    parseVersion(cached.latest) &&
    cached.installed === runningVersion // K59
  ) {
    return {
      ok: true,
      checkedAt: cached.checkedAt,
      installed: cached.installed,
      latest: cached.latest,
      newer: compareVersions(cached.latest, cached.installed) > 0,
    };
  }
  let resp;
  try {
    resp = await sendNative({ cmd: "check" });
  } catch (err) {
    return { ok: false, error: nativeErrorCode(err && err.message) || "native_error" };
  }
  const state = stateFromHost(resp, now);
  if (state.ok) {
    const { checkedAt, installed, latest, newer } = state;
    await storageSet({ checkedAt, installed, latest, newer });
  }
  return state;
}

// update goes over a connectNative port: an open port keeps the service worker
// alive while the host downloads and swaps (K45).
export function runInstall({ connect, lastErrorMessage, storageRemove, reload }) {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (result) => {
      if (settled) return false;
      settled = true;
      resolve(result);
      return true;
    };
    let port;
    try {
      port = connect();
    } catch (err) {
      finish({ ok: false, error: nativeErrorCode(err && err.message) || "native_error" });
      return;
    }
    port.onMessage.addListener(async (msg) => {
      try { port.disconnect(); } catch { /* already closed */ }
      if (settled) return;
      if (msg && msg.ok === true) {
        settled = true;
        try { await storageRemove(); } catch { /* cache only */ }
        resolve({ ok: true });
        reload();
      } else {
        finish({ ok: false, error: msg && typeof msg.error === "string" ? msg.error : "bad_response" });
      }
    });
    port.onDisconnect.addListener(() => {
      finish({ ok: false, error: nativeErrorCode(lastErrorMessage()) || "native_error" });
    });
    port.postMessage({ cmd: "update" });
  });
}
