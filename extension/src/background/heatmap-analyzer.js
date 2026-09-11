// Pure module: Most Replayed marker array -> derived stats.
// Heatmap intensity is self-normalized per video (peak ≈ 1.0), so peak/mean
// are useless across videos. We use std-dev (spikiness) and peak count
// (distinct hotspots), combined into a single rawSignal mapped to [0,100].

function mean(arr) {
  let s = 0;
  for (const x of arr) s += x;
  return s / arr.length;
}

function stdDev(arr) {
  const m = mean(arr);
  let v = 0;
  for (const x of arr) v += (x - m) * (x - m);
  return Math.sqrt(v / arr.length);
}

// Count peak regions (contiguous runs above threshold) with a 1-bucket
// separation so a single wide plateau still counts as one peak.
function countPeaks(arr, threshold) {
  let count = 0;
  let i = 0;
  while (i < arr.length) {
    if (arr[i] >= threshold) {
      let j = i;
      while (j < arr.length && arr[j] >= threshold) j++;
      count++;
      i = j + 1;
    } else {
      i++;
    }
  }
  return count;
}

// Same walk as countPeaks but also returns the bucket index where each peak
// reaches its max value — used to map peaks back to a video timestamp.
function findPeakRanges(arr, threshold) {
  const ranges = [];
  let i = 0;
  while (i < arr.length) {
    if (arr[i] >= threshold) {
      let j = i;
      let peakIdx = i;
      let peakVal = arr[i];
      while (j < arr.length && arr[j] >= threshold) {
        if (arr[j] > peakVal) { peakVal = arr[j]; peakIdx = j; }
        j++;
      }
      ranges.push({ peakIdx, peakValue: peakVal });
      i = j + 1;
    } else {
      i++;
    }
  }
  return ranges;
}

// Inverse of findPeakRanges: contiguous bucket runs BELOW threshold, long
// enough (≥ minBuckets) to be worth fast-forwarding through. Powers the
// valley auto-speed feature.
function findValleyRanges(arr, threshold, minBuckets) {
  const ranges = [];
  let i = 0;
  while (i < arr.length) {
    if (arr[i] < threshold) {
      let j = i;
      while (j < arr.length && arr[j] < threshold) j++;
      const len = j - i;
      if (len >= minBuckets) ranges.push({ startIdx: i, endIdx: j - 1, length: len });
      i = j;
    } else {
      i++;
    }
  }
  return ranges;
}

function piecewiseLinear(value, points) {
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

export function analyzeMarkers(markers) {
  if (!Array.isArray(markers) || markers.length < 10) {
    return { hasHeatmap: false };
  }
  const values = [];
  const startMsArr = [];
  for (const m of markers) {
    // heatmap-extractor unwraps heatMarkerRenderer before sending, but we keep
    // the nested-shape fallback so analyzeMarkers stays robust to raw input
    // (defensive — useful for tests and any future direct caller).
    const r = m && m.heatMarkerRenderer ? m.heatMarkerRenderer : m;
    const v = Number(
      m?.value ??
      r?.heatMarkerIntensityScoreNormalized ??
      r?.intensityScoreNormalized ??
      0
    );
    if (!Number.isFinite(v)) continue;
    values.push(v);
    const sm = Number(
      m?.startMs ??
      r?.timeRangeStartMillis ??
      r?.startMillis ??
      0
    );
    startMsArr.push(Number.isFinite(sm) ? sm : 0);
  }
  if (values.length < 10) return { hasHeatmap: false };

  const sd = stdDev(values);
  const peaks = countPeaks(values, 0.7);
  const rawSignal = sd * Math.log(1 + peaks);
  const score = Math.round(piecewiseLinear(rawSignal, [
    [0, 0],
    [0.05, 15],
    [0.10, 35],
    [0.20, 55],
    [0.35, 75],
    [0.55, 90],
    [0.80, 100],
  ]));

  // Pick the top peaks by intensity (cap at 8 so we don't bloat the cache or
  // overload the UI), then sort chronologically for display. Each entry maps a
  // peak bucket index back to a video timestamp via the marker's startMs.
  const ranges = findPeakRanges(values, 0.7);
  const peakTimestamps = ranges
    .map((r) => {
      const ms = startMsArr[r.peakIdx] || 0;
      return {
        timeSec: Math.max(0, Math.floor(ms / 1000)),
        intensity: Math.round(r.peakValue * 1000) / 1000,
      };
    })
    .filter((p) => p.timeSec > 0)
    .sort((a, b) => b.intensity - a.intensity)
    .slice(0, 8)
    .sort((a, b) => a.timeSec - b.timeSec);

  // Valley ranges = contiguous low-intensity runs the viewer is most likely
  // to skim. We require at least 10% of buckets to be a single low run before
  // calling it a valley (guards against tiny dips). Used by valley auto-speed.
  const minValleyBuckets = Math.max(5, Math.floor(values.length * 0.1));
  const bucketMs = values.length > 1
    ? Math.max(1000, (startMsArr[values.length - 1] - startMsArr[0]) / (values.length - 1))
    : 1000;
  const valleyTimestamps = findValleyRanges(values, 0.35, minValleyBuckets)
    .map((r) => {
      const startMs = startMsArr[r.startIdx] || 0;
      const endMs = (startMsArr[r.endIdx] || startMs) + bucketMs;
      return {
        startSec: Math.max(0, Math.floor(startMs / 1000)),
        endSec: Math.max(0, Math.floor(endMs / 1000)),
      };
    })
    .filter((v) => v.endSec - v.startSec >= 10);  // at least 10s saved

  return {
    hasHeatmap: true,
    bucketCount: values.length,
    stdDev: Math.round(sd * 1000) / 1000,
    peakCount: peaks,
    rawSignal: Math.round(rawSignal * 1000) / 1000,
    score,
    peakTimestamps,
    valleyTimestamps,
  };
}

export function computeReplayValueScore(heatmapStats) {
  if (!heatmapStats || !heatmapStats.hasHeatmap) return null;
  const score = heatmapStats.score;
  if (score === null || score === undefined) return null;
  return {
    score,
    stdDev: heatmapStats.stdDev,
    peakCount: heatmapStats.peakCount,
    bucketCount: heatmapStats.bucketCount,
  };
}
