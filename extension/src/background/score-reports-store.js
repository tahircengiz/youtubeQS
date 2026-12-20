// Single writer for score reports (STORAGE_KEYS.scoreReports in
// chrome.storage.local). Only the service worker calls this; writes are
// serialized through a promise chain (same pattern as time-saved.js) so two
// tabs reporting at once never lose an update.

import { STORAGE_KEYS } from "../shared/constants.js";
import { sanitizeReport, upsertReport, removeReport } from "../shared/score-reports.js";

const VIDEO_ID_RE = /^[A-Za-z0-9_-]{11}$/;
let writeQueue = Promise.resolve();

function enqueue(run) {
  const nextOp = writeQueue.then(run, run);
  writeQueue = nextOp.catch(() => {});
  return nextOp;
}

async function readItems() {
  const res = await chrome.storage.local.get(STORAGE_KEYS.scoreReports);
  const raw = res?.[STORAGE_KEYS.scoreReports];
  return Array.isArray(raw?.items) ? raw.items : [];
}

function writeItems(items) {
  return chrome.storage.local.set({ [STORAGE_KEYS.scoreReports]: { v: 1, items } });
}

export function saveReport(input, { now = new Date(), extVersion } = {}) {
  const report = sanitizeReport(input, { now, extVersion });
  if (!report) return Promise.resolve({ ok: false, error: "INVALID_REPORT" });
  return enqueue(async () => {
    const next = upsertReport(await readItems(), report);
    await writeItems(next);
    const stored = next.find((r) => r.videoId === report.videoId) || report;
    return { ok: true, report: stored };
  }).catch(() => ({ ok: false, error: "STORAGE_FAILED" }));
}

// The watch panel's read: storage.local is closed to content scripts (TRUSTED_CONTEXTS),
// so they ask the SW. Any failure reads as "not marked".
export async function getReport(videoId) {
  if (typeof videoId !== "string" || !VIDEO_ID_RE.test(videoId)) return null;
  try {
    return (await readItems()).find((r) => r && r.videoId === videoId) || null;
  } catch {
    return null;
  }
}

export function deleteReport(videoId) {
  if (typeof videoId !== "string" || !VIDEO_ID_RE.test(videoId)) {
    return Promise.resolve({ ok: false, error: "INVALID_REPORT" });
  }
  return enqueue(async () => {
    await writeItems(removeReport(await readItems(), videoId));
    return { ok: true };
  }).catch(() => ({ ok: false, error: "STORAGE_FAILED" }));
}
