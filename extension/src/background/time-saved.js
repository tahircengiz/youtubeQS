// Local saved-time telemetry for SponsorBlock auto-skip and Valley auto-speed.
// Stored under STORAGE_KEYS.timeSaved in chrome.storage.local (never leaves the
// browser). Serialized via a promise chain so concurrent updates never clobber
// each other.

import { STORAGE_KEYS } from "../shared/constants.js";

const MAX_MONTHS = 24;
let writeQueue = Promise.resolve();

export function monthKey(date = new Date()) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  return `${y}-${m}`;
}

export function emptyTimeSaved() {
  return {
    sponsorSec: 0,
    sponsorCount: 0,
    valleySec: 0,
    valleyCount: 0,
    byMonth: {},
  };
}

export function normalizeTimeSaved(raw) {
  const base = emptyTimeSaved();
  if (!raw || typeof raw !== "object") return base;
  base.sponsorSec = Math.max(0, Number(raw.sponsorSec) || 0);
  base.sponsorCount = Math.max(0, Math.round(Number(raw.sponsorCount) || 0));
  base.valleySec = Math.max(0, Number(raw.valleySec) || 0);
  base.valleyCount = Math.max(0, Math.round(Number(raw.valleyCount) || 0));
  if (raw.byMonth && typeof raw.byMonth === "object") {
    for (const [k, v] of Object.entries(raw.byMonth)) {
      if (!/^\d{4}-\d{2}$/.test(k) || !v || typeof v !== "object") continue;
      base.byMonth[k] = {
        sponsorSec: Math.max(0, Number(v.sponsorSec) || 0),
        valleySec: Math.max(0, Number(v.valleySec) || 0),
      };
    }
  }
  return base;
}

export function applyTimeSavedDelta(current, { source, seconds, count }, date = new Date()) {
  const state = normalizeTimeSaved(current);
  const sec = Number(seconds);
  if (!Number.isFinite(sec) || sec === 0) return state;
  if (source !== "sponsor" && source !== "valley") return state;

  const deltaCount = Number.isFinite(Number(count))
    ? Math.round(Number(count))
    : (sec > 0 ? 1 : -1);
  const mk = monthKey(date);
  if (!state.byMonth[mk]) state.byMonth[mk] = { sponsorSec: 0, valleySec: 0 };

  if (source === "sponsor") {
    state.sponsorSec = Math.max(0, Math.round((state.sponsorSec + sec) * 10) / 10);
    state.sponsorCount = Math.max(0, state.sponsorCount + deltaCount);
    state.byMonth[mk].sponsorSec = Math.max(0, Math.round((state.byMonth[mk].sponsorSec + sec) * 10) / 10);
  } else {
    state.valleySec = Math.max(0, Math.round((state.valleySec + sec) * 10) / 10);
    state.valleyCount = Math.max(0, state.valleyCount + deltaCount);
    state.byMonth[mk].valleySec = Math.max(0, Math.round((state.byMonth[mk].valleySec + sec) * 10) / 10);
  }

  // Prune oldest months past retention window.
  const keys = Object.keys(state.byMonth).sort();
  while (keys.length > MAX_MONTHS) {
    delete state.byMonth[keys.shift()];
  }
  return state;
}

export async function getTimeSaved(date = new Date()) {
  const res = await chrome.storage.local.get(STORAGE_KEYS.timeSaved);
  const state = normalizeTimeSaved(res?.[STORAGE_KEYS.timeSaved]);
  const mk = monthKey(date);
  const thisMonth = state.byMonth[mk] || { sponsorSec: 0, valleySec: 0 };
  return {
    ...state,
    totalSec: Math.round(state.sponsorSec + state.valleySec),
    thisMonthKey: mk,
    thisMonthSec: Math.round(thisMonth.sponsorSec + thisMonth.valleySec),
    thisMonthSponsorSec: Math.round(thisMonth.sponsorSec),
    thisMonthValleySec: Math.round(thisMonth.valleySec),
  };
}

export function recordTimeSaved({ source, seconds, count } = {}, date = new Date()) {
  const run = async () => {
    const res = await chrome.storage.local.get(STORAGE_KEYS.timeSaved);
    const next = applyTimeSavedDelta(res?.[STORAGE_KEYS.timeSaved], { source, seconds, count }, date);
    await chrome.storage.local.set({ [STORAGE_KEYS.timeSaved]: next });
    return getTimeSaved(date);
  };
  const nextOp = writeQueue.then(run, run);
  writeQueue = nextOp.catch(() => {});
  return nextOp;
}

export function formatSavedDuration(sec) {
  const s = Math.max(0, Math.round(Number(sec) || 0));
  if (s < 60) return `${s} sn`;
  const totalMin = Math.floor(s / 60);
  if (totalMin < 60) {
    const remSec = s % 60;
    return totalMin < 5 && remSec > 0 ? `${totalMin} dk ${remSec} sn` : `${totalMin} dk`;
  }
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  return m > 0 ? `${h} sa ${m} dk` : `${h} sa`;
}
