// Shared pure helpers for background modules: piecewise linear interpolation,
// bounded-concurrency async pool, fetch timeout signal, and SHA-256 prefixing.

export function piecewiseLinear(value, points) {
  if (value <= points[0][0]) return points[0][1];
  if (value >= points[points.length - 1][0]) return points[points.length - 1][1];
  for (let i = 0; i < points.length - 1; i++) {
    const [x0, y0] = points[i];
    const [x1, y1] = points[i + 1];
    if (value >= x0 && value <= x1) {
      const t = (value - x0) / (x1 - x0);
      return y0 + t * (y1 - y0);
    }
  }
  return points[points.length - 1][1];
}

export async function pool(items, worker, limit) {
  const results = {};
  let i = 0;
  async function next() {
    while (i < items.length) {
      const idx = i++;
      const id = items[idx];
      results[id] = await worker(id);
    }
  }
  const workers = Array.from({ length: Math.min(limit, items.length) }, () => next());
  await Promise.all(workers);
  return results;
}

export function timeoutSignal(ms) {
  if (typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function") {
    return AbortSignal.timeout(ms);
  }
  const ac = new AbortController();
  setTimeout(() => ac.abort(), ms);
  return ac.signal;
}

const textEncoder = new TextEncoder();

export async function sha256HexPrefix(input, chars = 4) {
  const bytes = textEncoder.encode(String(input));
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  const view = new Uint8Array(digest);
  const byteCount = Math.ceil(chars / 2);
  let hex = "";
  for (let i = 0; i < byteCount && i < view.length; i++) {
    hex += view[i].toString(16).padStart(2, "0");
  }
  return hex.slice(0, chars);
}
