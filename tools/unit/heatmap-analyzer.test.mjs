// Node port of the analyzeMarkers cases in tools/smoke/smoke-test.html.
import { describe, test } from "node:test";
import assert from "node:assert/strict";

import { analyzeMarkers, computeReplayValueScore } from "../../extension/src/background/heatmap-analyzer.js";

// `count` buckets of `bucketMs`, all at `baseValue`, with selected peaks.
function buildMarkers({ peakIndices = [], peakValues = [], baseValue = 0.3, count = 100, bucketMs = 1000 } = {}) {
  const arr = [];
  for (let i = 0; i < count; i++) arr.push({ startMs: i * bucketMs, durMs: bucketMs, value: baseValue });
  peakIndices.forEach((idx, j) => {
    if (idx >= 0 && idx < count) arr[idx].value = peakValues[j] ?? 0.95;
  });
  return arr;
}

function markersFromValues(valueAt, count, bucketMs = 1000) {
  return Array.from({ length: count }, (_, i) => ({ startMs: i * bucketMs, value: valueAt(i) }));
}

describe("analyzeMarkers: input guards", () => {
  test("empty, null and non-array input has no heatmap", () => {
    assert.deepEqual(analyzeMarkers([]), { hasHeatmap: false });
    assert.deepEqual(analyzeMarkers(null), { hasHeatmap: false });
    assert.deepEqual(analyzeMarkers({ length: 20 }), { hasHeatmap: false });
  });

  test("at least 10 markers are required", () => {
    assert.equal(analyzeMarkers(buildMarkers({ count: 9 })).hasHeatmap, false);
    assert.equal(analyzeMarkers(buildMarkers({ count: 10 })).hasHeatmap, true);
  });

  test("non-numeric values are skipped before the 10-marker check", () => {
    const markers = buildMarkers({ count: 10 });
    markers[4] = { startMs: 4000, value: "n/a" };
    assert.equal(analyzeMarkers(markers).hasHeatmap, false);
  });
});

describe("analyzeMarkers: flat heatmap", () => {
  test("no spread and no peaks gives neutral floor score 45", () => {
    const r = analyzeMarkers(buildMarkers({ baseValue: 0.3 }));
    assert.equal(r.hasHeatmap, true);
    assert.equal(r.bucketCount, 100);
    assert.equal(r.stdDev, 0);
    assert.equal(r.peakCount, 0);
    assert.equal(r.rawSignal, 0);
    assert.equal(r.score, 45);
    assert.deepEqual(r.peakTimestamps, []);
  });
});

describe("analyzeMarkers: peaks", () => {
  test("distinct peaks are recovered at the right seconds, in time order", () => {
    const r = analyzeMarkers(buildMarkers({ peakIndices: [12, 47, 83], peakValues: [0.95, 0.85, 0.92] }));
    assert.equal(r.peakCount, 3);
    assert.deepEqual(r.peakTimestamps, [
      { timeSec: 12, intensity: 0.95 },
      { timeSec: 47, intensity: 0.85 },
      { timeSec: 83, intensity: 0.92 },
    ]);
    assert.ok(r.score > 0 && r.score <= 100, `score ${r.score}`);
  });

  test("keeps the 8 most intense peaks, then sorts them by time", () => {
    const peakIndices = [10, 15, 20, 25, 30, 35, 40, 45, 50, 55, 60, 65];
    const peakValues = [0.71, 0.72, 0.73, 0.74, 0.75, 0.76, 0.77, 0.78, 0.79, 0.80, 0.81, 0.82];
    const r = analyzeMarkers(buildMarkers({ peakIndices, peakValues }));
    assert.equal(r.peakCount, 12);
    assert.deepEqual(r.peakTimestamps.map((p) => p.timeSec), [30, 35, 40, 45, 50, 55, 60, 65]);
  });

  test("a peak at 0 s is counted but not listed", () => {
    const r = analyzeMarkers(buildMarkers({ peakIndices: [0, 50], peakValues: [0.95, 0.95] }));
    assert.equal(r.peakCount, 2);
    assert.deepEqual(r.peakTimestamps.map((p) => p.timeSec), [50]);
  });

  test("a wide plateau is one peak", () => {
    const r = analyzeMarkers(markersFromValues((i) => (i >= 40 && i < 60 ? 0.9 : 0.3), 100));
    assert.equal(r.peakCount, 1);
  });
});

describe("analyzeMarkers: raw heatMarkerRenderer shape", () => {
  test("nested intensity and start time are read", () => {
    const markers = [];
    for (let i = 0; i < 50; i++) {
      markers.push({
        heatMarkerRenderer: {
          heatMarkerIntensityScoreNormalized: i === 25 ? 0.95 : 0.3,
          timeRangeStartMillis: i * 2000,
          markerDurationMillis: 2000,
        },
      });
    }
    const r = analyzeMarkers(markers);
    assert.equal(r.hasHeatmap, true);
    assert.deepEqual(r.peakTimestamps.map((p) => p.timeSec), [50]);
  });
});

describe("analyzeMarkers: valleys", () => {
  test("a low run is reported as a valley", () => {
    const r = analyzeMarkers(markersFromValues((i) => (i >= 30 && i <= 50 ? 0.1 : 0.8), 100));
    // endSec = start of the last low bucket (50 s) + one bucket (1 s)
    assert.deepEqual(r.valleyTimestamps, [{ startSec: 30, endSec: 51 }]);
  });

  test("a flat heatmap above 0.35 has no valley", () => {
    assert.deepEqual(analyzeMarkers(markersFromValues(() => 0.5, 100)).valleyTimestamps, []);
  });

  test("an all-low heatmap is one valley over the whole video", () => {
    assert.deepEqual(analyzeMarkers(markersFromValues(() => 0.1, 50)).valleyTimestamps, [
      { startSec: 0, endSec: 50 },
    ]);
  });

  test("a dip shorter than 10% of the buckets is ignored", () => {
    const r = analyzeMarkers(markersFromValues((i) => (i >= 40 && i <= 42 ? 0.1 : 0.8), 100));
    assert.deepEqual(r.valleyTimestamps, []);
  });

  test("SVG-derived evenly spaced buckets map to video seconds", () => {
    // 20 min video, 100 buckets of 12 s; low between buckets 30 and 69.
    const bucketMs = (1200 * 1000) / 100;
    const r = analyzeMarkers(markersFromValues((i) => (i >= 30 && i < 70 ? 0.15 : 0.8), 100, bucketMs));
    assert.deepEqual(r.valleyTimestamps, [{ startSec: 360, endSec: 840 }]);
  });
});

describe("computeReplayValueScore", () => {
  test("passes the heatmap score through", () => {
    assert.equal(computeReplayValueScore(null), null);
    assert.equal(computeReplayValueScore({ hasHeatmap: false }), null);
    assert.deepEqual(
      computeReplayValueScore({ hasHeatmap: true, score: 42, stdDev: 0.1, peakCount: 2, bucketCount: 100 }),
      { score: 42, stdDev: 0.1, peakCount: 2, bucketCount: 100 },
    );
  });
});
