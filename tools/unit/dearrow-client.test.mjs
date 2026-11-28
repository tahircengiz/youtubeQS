// Pure helper only; fetchDeArrow is never called, so no network.
import { describe, test } from "node:test";
import assert from "node:assert/strict";

import { summarizeBranding } from "../../extension/src/background/dearrow-client.js";

describe("summarizeBranding", () => {
  test("no data returns null", () => {
    assert.equal(summarizeBranding(null), null);
    assert.equal(summarizeBranding(undefined), null);
  });

  test("empty branding has no data", () => {
    assert.deepEqual(summarizeBranding({ titles: [], thumbnails: [] }), {
      hasData: false,
      alternativeTitle: null,
      alternativeThumbnail: null,
    });
  });

  test("community title: leading '>' is stripped", () => {
    const r = summarizeBranding({
      titles: [{ title: ">Real title of the video", votes: 3, locked: false, original: false }],
      thumbnails: [],
    });
    assert.equal(r.hasData, true);
    assert.deepEqual(r.alternativeTitle, { text: "Real title of the video", votes: 3, locked: false });
  });

  test("the original title is not an alternative", () => {
    const r = summarizeBranding({ titles: [{ title: "Same", votes: 10, original: true }], thumbnails: [] });
    assert.equal(r.alternativeTitle, null);
    assert.equal(r.hasData, false);
  });

  test("negative votes are rejected unless locked", () => {
    const down = summarizeBranding({ titles: [{ title: "x", votes: -1, locked: false }], thumbnails: [] });
    assert.equal(down.alternativeTitle, null);
    const locked = summarizeBranding({ titles: [{ title: "x", votes: -2, locked: true }], thumbnails: [] });
    assert.deepEqual(locked.alternativeTitle, { text: "x", votes: -2, locked: true });
  });

  test("a locked title without a vote count reports 0 votes", () => {
    const r = summarizeBranding({ titles: [{ title: "x", locked: true }], thumbnails: [] });
    assert.deepEqual(r.alternativeTitle, { text: "x", votes: 0, locked: true });
  });

  test("only the first entry is considered", () => {
    const r = summarizeBranding({
      titles: [{ title: "bad", votes: -5 }, { title: "good", votes: 50 }],
      thumbnails: [],
    });
    assert.equal(r.alternativeTitle, null);
  });

  test("thumbnail: keyframe timestamp or YouTube default", () => {
    const frame = summarizeBranding({ titles: [], thumbnails: [{ timestamp: 42.5, votes: 2, locked: false }] });
    assert.equal(frame.hasData, true);
    assert.deepEqual(frame.alternativeThumbnail, { timestamp: 42.5, votes: 2, locked: false });

    const original = summarizeBranding({ titles: [], thumbnails: [{ original: true, votes: 1, locked: true }] });
    assert.deepEqual(original.alternativeThumbnail, { useYouTubeDefault: true, votes: 1, locked: true });
  });
});
