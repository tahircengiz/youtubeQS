// caption-rollup.js is a classic content script (no exports), so it runs in a
// node:vm context here and the test reads what it puts on globalThis.
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const source = readFileSync(
  new URL("../../extension/src/content/caption-rollup.js", import.meta.url),
  "utf8",
);
const sandbox = {};
vm.runInNewContext(source, sandbox);
const { PAGE_LINES, rollupPageStart } = sandbox.yqsCaptionRollup;

// Feeds lines one at a time, the way YouTube adds them to the roll-up window,
// and records which lines would be on screen after each step.
function shownAfterEachLine(allLines) {
  const shown = [];
  let pageStart = null;
  for (let n = 1; n <= allLines.length; n++) {
    const lines = allLines.slice(0, n);
    const start = rollupPageStart(lines, pageStart);
    pageStart = lines[start];
    shown.push(lines.slice(start));
  }
  return shown;
}

describe("rollupPageStart", () => {
  test("pages hold two lines", () => {
    assert.equal(PAGE_LINES, 2);
  });

  test("no lines: nothing to show", () => {
    assert.equal(rollupPageStart([], null), -1);
    assert.equal(rollupPageStart([], "a"), -1);
  });

  test("lines fill a page, then the next line starts a fresh page", () => {
    assert.deepEqual(shownAfterEachLine(["a", "b", "c", "d", "e"]), [
      ["a"],
      ["a", "b"],
      ["c"],
      ["c", "d"],
      ["e"],
    ]);
  });

  test("the page never holds more than two lines, however long the window grows", () => {
    const lines = Array.from({ length: 25 }, (_, i) => `line ${i}`);
    for (const shown of shownAfterEachLine(lines)) {
      assert.ok(shown.length >= 1 && shown.length <= 2, String(shown.length));
    }
  });

  test("words added to the last line keep the page where it is", () => {
    // Same keys, same count: only the text inside the last line changed.
    assert.equal(rollupPageStart(["a", "b", "c"], "c"), 2);
    assert.equal(rollupPageStart(["a", "b", "c", "d"], "c"), 2);
  });

  test("several new lines at once land on a page boundary", () => {
    assert.equal(rollupPageStart(["a", "b", "c", "d"], "a"), 2);
    assert.equal(rollupPageStart(["a", "b", "c", "d", "e"], "a"), 4);
    assert.equal(rollupPageStart(["a", "b", "c", "d", "e", "f"], "c"), 4);
  });

  test("first look at a long window shows its newest two lines", () => {
    const lines = Array.from({ length: 25 }, (_, i) => `line ${i}`);
    assert.equal(rollupPageStart(lines, null), 23);
  });

  test("page start gone from the window (cleared, seek): newest lines that fit one page", () => {
    assert.equal(rollupPageStart(["x"], "c"), 0);
    assert.equal(rollupPageStart(["x", "y", "z"], "c"), 1);
  });

  test("keys are compared by identity, as DOM nodes are", () => {
    const a = { id: "a" };
    const b = { id: "b" };
    const c = { id: "c" };
    assert.equal(rollupPageStart([a, b, c], c), 2);
    assert.equal(rollupPageStart([a, b, c], { id: "c" }), 1);
  });
});
