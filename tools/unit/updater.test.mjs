import { describe, test } from "node:test";
import assert from "node:assert/strict";
import {
  NATIVE_HOST,
  CHECK_TTL_MS,
  compareVersions,
  isFresh,
  isTrustedSender,
  nativeErrorCode,
  stateFromHost,
  errorText,
  checkView,
  runCheck,
  runInstall,
} from "../../extension/src/shared/updater.js";
import { STORAGE_KEYS, MESSAGES } from "../../extension/src/shared/constants.js";

const ID = "abcdefghijklmnopabcdefghijklmnop";
const ROOT = `chrome-extension://${ID}/`;
const NOT_FOUND = "Specified native messaging host not found.";
const FORBIDDEN = "Access to the specified native messaging host is forbidden.";
const HOUR = 3600 * 1000;

describe("constants", () => {
  test("host name, ttl, storage key and messages", () => {
    assert.equal(NATIVE_HOST, "com.youtubeqs.updater");
    assert.equal(CHECK_TTL_MS, 6 * HOUR);
    assert.equal(STORAGE_KEYS.updateCheck, "yqs_update_check");
    assert.equal(MESSAGES.UPDATE_CHECK, "UPDATE_CHECK");
    assert.equal(MESSAGES.UPDATE_INSTALL, "UPDATE_INSTALL");
  });
});

describe("compareVersions", () => {
  test("numeric triple compare", () => {
    assert.equal(compareVersions("0.10.0", "0.9.9"), 1);
    assert.equal(compareVersions("0.9.9", "0.10.0"), -1);
    assert.equal(compareVersions("0.8.1", "0.8.1"), 0);
    assert.equal(compareVersions("1.0.0", "0.99.99"), 1);
  });
});

describe("isFresh", () => {
  test("2 h fresh, 7 h stale, missing stale", () => {
    const now = 100 * HOUR;
    assert.equal(isFresh(now - 2 * HOUR, now), true);
    assert.equal(isFresh(now - 7 * HOUR, now), false);
    assert.equal(isFresh(undefined, now), false);
    assert.equal(isFresh(now + HOUR, now), false);
  });
});

describe("isTrustedSender (K57)", () => {
  test("popup page is trusted", () => {
    assert.equal(isTrustedSender({ id: ID, url: `${ROOT}src/popup/popup.html` }, ID, ROOT), true);
  });
  test("popup opened in a tab is trusted", () => {
    assert.equal(isTrustedSender({ id: ID, url: `${ROOT}src/popup/popup.html`, tab: { id: 3 } }, ID, ROOT), true);
  });
  test("content script on youtube is rejected even with the right id", () => {
    assert.equal(isTrustedSender({ id: ID, url: "https://www.youtube.com/watch?v=x", tab: { id: 3 } }, ID, ROOT), false);
  });
  test("other extension is rejected", () => {
    assert.equal(isTrustedSender({ id: "x".repeat(32), url: `${ROOT}src/popup/popup.html` }, ID, ROOT), false);
  });
  test("missing sender or url is rejected", () => {
    assert.equal(isTrustedSender(undefined, ID, ROOT), false);
    assert.equal(isTrustedSender({ id: ID }, ID, ROOT), false);
  });
});

describe("nativeErrorCode", () => {
  test("maps the two Chrome error texts", () => {
    assert.equal(nativeErrorCode(NOT_FOUND), "host_missing");
    assert.equal(nativeErrorCode(FORBIDDEN), "host_forbidden");
    assert.equal(nativeErrorCode("Native host has exited."), null);
    assert.equal(nativeErrorCode(undefined), null);
  });
});

describe("stateFromHost", () => {
  test("ok reply becomes UpdateState", () => {
    assert.deepEqual(stateFromHost({ ok: true, installed: "0.8.0", latest: "0.9.0", newer: true }, 5), {
      ok: true, checkedAt: 5, installed: "0.8.0", latest: "0.9.0", newer: true,
    });
  });
  test("newer is computed from versions", () => {
    assert.equal(stateFromHost({ ok: true, installed: "0.9.0", latest: "0.9.0", newer: true }, 5).newer, false);
  });
  test("error reply keeps the code", () => {
    assert.deepEqual(stateFromHost({ ok: false, error: "network" }, 5), { ok: false, error: "network" });
  });
  test("malformed reply is an error", () => {
    assert.equal(stateFromHost({ ok: true, installed: "x" }, 5).ok, false);
    assert.equal(stateFromHost(null, 5).ok, false);
  });
});

describe("errorText and checkView (K52)", () => {
  test("every host code has a Turkish text; unknown falls back", () => {
    for (const code of ["bad_request", "not_installed", "network", "bad_release", "not_newer", "too_large",
      "bad_redirect", "digest_mismatch", "bad_zip", "version_mismatch", "permission_change",
      "forbidden_origin", "busy", "io", "internal", "forbidden_sender", "native_error", "bad_response"]) {
      assert.notEqual(errorText(code), errorText("no_such_code"), code);
    }
    assert.equal(errorText("no_such_code"), "Beklenmeyen hata");
    assert.equal(errorText("digest_mismatch"), "İndirilen dosya doğrulanamadı");
    assert.equal(errorText("permission_change"), "Bu sürüm yeni izin istiyor; kurulum betiğiyle kur");
    assert.equal(errorText("network"), "GitHub'a ulaşılamadı");
    assert.equal(errorText("native_error"), "Güncelleyiciyle iletişim kurulamadı");
    assert.equal(errorText("bad_response"), "Güncelleyiciden beklenmeyen cevap");
  });
  test("a reply without an error code is shown as bad_response, not io", () => {
    const v = checkView({ ok: false }, "0.9.1");
    assert.equal(v.text, "0.9.1 · Denetlenemedi: Güncelleyiciden beklenmeyen cevap (bad_response)");
  });
  test("new version available", () => {
    const v = checkView({ ok: true, installed: "0.8.0", latest: "0.9.0", newer: true }, "0.8.0");
    assert.equal(v.text, "0.8.0 · v0.9.0 hazır");
    assert.equal(v.canInstall, true);
  });
  test("up to date", () => {
    const v = checkView({ ok: true, installed: "0.8.0", latest: "0.8.0", newer: false }, "0.8.0");
    assert.equal(v.text, "0.8.0 · Güncel");
    assert.equal(v.canInstall, false);
  });
  test("host missing / forbidden", () => {
    assert.equal(checkView({ ok: false, error: "host_missing" }, "0.8.0").text,
      "Güncelleyici kurulu değil (README › Tek tıkla güncelleme)");
    assert.equal(checkView({ ok: false, error: "host_forbidden" }, "0.8.0").text,
      "Güncelleyici bu kurulum için değil");
    assert.equal(checkView({ ok: false, error: "host_missing" }, "0.8.0").canInstall, false);
  });
  test("other check error shows running version and code", () => {
    const v = checkView({ ok: false, error: "network" }, "0.8.1");
    assert.equal(v.text, "0.8.1 · Denetlenemedi: GitHub'a ulaşılamadı (network)");
    assert.equal(v.canInstall, false);
  });
  test("no reply at all (SW unavailable) does not throw", () => {
    assert.equal(checkView(undefined, "0.8.1").canInstall, false);
  });
});

function storage(initial) {
  let value = initial;
  const calls = { set: 0 };
  return {
    calls,
    get value() { return value; },
    storageGet: async () => value,
    storageSet: async (v) => { calls.set += 1; value = v; },
  };
}

describe("runCheck", () => {
  const now = 100 * HOUR;
  const okReply = { ok: true, installed: "0.8.0", latest: "0.9.0", newer: true };

  test("fresh matching cache skips the host", async () => {
    const s = storage({ checkedAt: now - 2 * HOUR, installed: "0.8.0", latest: "0.9.0", newer: true });
    let called = 0;
    const r = await runCheck({ ...s, sendNative: async () => { called += 1; return okReply; }, now, runningVersion: "0.8.0" });
    assert.equal(called, 0);
    assert.equal(r.ok, true);
    assert.equal(r.latest, "0.9.0");
  });

  test("stale cache calls the host and stores the result", async () => {
    const s = storage({ checkedAt: now - 7 * HOUR, installed: "0.8.0", latest: "0.8.0", newer: false });
    let sent;
    const r = await runCheck({ ...s, sendNative: async (m) => { sent = m; return okReply; }, now, runningVersion: "0.8.0" });
    assert.deepEqual(sent, { cmd: "check" });
    assert.equal(r.newer, true);
    assert.deepEqual(s.value, { checkedAt: now, installed: "0.8.0", latest: "0.9.0", newer: true });
  });

  test("K59: cached installed differs from running version forces a check", async () => {
    const s = storage({ checkedAt: now - HOUR, installed: "0.8.0", latest: "0.9.0", newer: true });
    let called = 0;
    await runCheck({
      ...s,
      sendNative: async () => { called += 1; return { ok: true, installed: "0.9.0", latest: "0.9.0", newer: false }; },
      now,
      runningVersion: "0.9.0",
    });
    assert.equal(called, 1);
    assert.equal(s.value.installed, "0.9.0");
  });

  test("host missing is reported and not stored", async () => {
    const s = storage(undefined);
    const r = await runCheck({ ...s, sendNative: async () => { throw new Error(NOT_FOUND); }, now, runningVersion: "0.8.0" });
    assert.deepEqual(r, { ok: false, error: "host_missing" });
    assert.equal(s.calls.set, 0);
  });

  test("other native messaging failure is native_error, not io", async () => {
    const s = storage(undefined);
    const r = await runCheck({ ...s, sendNative: async () => { throw new Error("Native host has exited."); }, now, runningVersion: "0.8.0" });
    assert.deepEqual(r, { ok: false, error: "native_error" });
    assert.equal(s.calls.set, 0);
  });

  test("host forbidden is reported and not stored", async () => {
    const s = storage(undefined);
    const r = await runCheck({ ...s, sendNative: async () => { throw new Error(FORBIDDEN); }, now, runningVersion: "0.8.0" });
    assert.deepEqual(r, { ok: false, error: "host_forbidden" });
    assert.equal(s.calls.set, 0);
  });

  test("host error reply is reported and not stored", async () => {
    const s = storage(undefined);
    const r = await runCheck({ ...s, sendNative: async () => ({ ok: false, error: "network" }), now, runningVersion: "0.8.0" });
    assert.deepEqual(r, { ok: false, error: "network" });
    assert.equal(s.calls.set, 0);
  });
});

function fakePort({ reply, disconnectError } = {}) {
  const msgListeners = [];
  const discListeners = [];
  const port = {
    posted: [],
    disconnected: false,
    onMessage: { addListener: (f) => msgListeners.push(f) },
    onDisconnect: { addListener: (f) => discListeners.push(f) },
    postMessage(m) {
      port.posted.push(m);
      queueMicrotask(() => {
        if (reply !== undefined) msgListeners.forEach((f) => f(reply, port));
        else discListeners.forEach((f) => f(port));
      });
    },
    disconnect() { port.disconnected = true; },
  };
  return { port, lastErrorMessage: () => disconnectError };
}

describe("runInstall", () => {
  test("ok reply clears the cache, then reloads", async () => {
    const { port, lastErrorMessage } = fakePort({ reply: { ok: true, from: "0.7.99", to: "0.8.1" } });
    const order = [];
    const r = await runInstall({
      connect: () => port,
      lastErrorMessage,
      storageRemove: async () => { order.push("remove"); },
      reload: () => { order.push("reload"); },
    });
    assert.deepEqual(r, { ok: true });
    assert.deepEqual(port.posted, [{ cmd: "update" }]);
    assert.equal(port.disconnected, true);
    assert.deepEqual(order, ["remove", "reload"]);
  });

  test("error reply does not reload", async () => {
    const { port, lastErrorMessage } = fakePort({ reply: { ok: false, error: "digest_mismatch" } });
    let reloaded = false;
    const r = await runInstall({ connect: () => port, lastErrorMessage, storageRemove: async () => {}, reload: () => { reloaded = true; } });
    assert.deepEqual(r, { ok: false, error: "digest_mismatch" });
    assert.equal(reloaded, false);
  });

  test("disconnect before a reply maps Chrome errors, else native_error", async () => {
    let p = fakePort({ disconnectError: NOT_FOUND });
    let r = await runInstall({ connect: () => p.port, lastErrorMessage: p.lastErrorMessage, storageRemove: async () => {}, reload: () => {} });
    assert.deepEqual(r, { ok: false, error: "host_missing" });
    p = fakePort({ disconnectError: "Native host has exited." });
    r = await runInstall({ connect: () => p.port, lastErrorMessage: p.lastErrorMessage, storageRemove: async () => {}, reload: () => {} });
    assert.deepEqual(r, { ok: false, error: "native_error" });
  });

  test("connect throwing is reported", async () => {
    let reloaded = false;
    const r = await runInstall({
      connect: () => { throw new Error(FORBIDDEN); },
      lastErrorMessage: () => undefined,
      storageRemove: async () => {},
      reload: () => { reloaded = true; },
    });
    assert.deepEqual(r, { ok: false, error: "host_forbidden" });
    assert.equal(reloaded, false);
  });
});
