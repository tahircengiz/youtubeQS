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
  for (const m of markers) {
    const v = Number(m?.value ?? m?.intensityScoreNormalized ?? 0);
    if (Number.isFinite(v)) values.push(v);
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

  return {
    hasHeatmap: true,
    bucketCount: values.length,
    stdDev: Math.round(sd * 1000) / 1000,
    peakCount: peaks,
    rawSignal: Math.round(rawSignal * 1000) / 1000,
    score,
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
