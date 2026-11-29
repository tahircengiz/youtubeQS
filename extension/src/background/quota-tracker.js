import { STORAGE_KEYS, DAILY_QUOTA_LIMIT } from "../shared/constants.js";

function getPacificDateKey(date = new Date()) {
  const fmt = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Los_Angeles",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  return fmt.format(date);
}

export async function getQuota() {
  const today = getPacificDateKey();
  const result = await chrome.storage.local.get(STORAGE_KEYS.quota);
  const stored = result[STORAGE_KEYS.quota];

  if (!stored || stored.date !== today) {
    return { date: today, used: 0, limit: DAILY_QUOTA_LIMIT };
  }
  return { date: today, used: stored.used, limit: DAILY_QUOTA_LIMIT };
}

let quotaChain = Promise.resolve();

function serializeQuota(fn) {
  const next = quotaChain.then(fn, fn);
  quotaChain = next.catch(() => {});
  return next;
}

export function consumeQuota(units) {
  return serializeQuota(async () => {
    const current = await getQuota();
    const next = { date: current.date, used: current.used + units };
    await chrome.storage.local.set({ [STORAGE_KEYS.quota]: next });
    return { ...next, limit: DAILY_QUOTA_LIMIT };
  });
}

export function markQuotaExhausted() {
  return serializeQuota(async () => {
    const current = await getQuota();
    const next = { date: current.date, used: Math.max(current.used, DAILY_QUOTA_LIMIT) };
    await chrome.storage.local.set({ [STORAGE_KEYS.quota]: next });
    return { ...next, limit: DAILY_QUOTA_LIMIT };
  });
}

export async function hasQuota(units = 1) {
  const q = await getQuota();
  return q.used + units <= q.limit;
}
