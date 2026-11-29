// Options page autosave (STATUS K11): form diff, merge onto storage, write
// timing and error handling.
import { describe, test } from "node:test";
import assert from "node:assert/strict";

import { changedKeys, mergeChanged, createAutosave } from "../../extension/src/options/autosave.js";

const settle = () => new Promise((resolve) => setImmediate(resolve));

// Timers the test moves by hand; advance() runs due callbacks in order.
function fakeTimers() {
  let now = 0;
  let seq = 0;
  const due = new Map();
  return {
    now: () => now,
    setTimeout(fn, ms) { due.set(++seq, { at: now + ms, fn }); return seq; },
    clearTimeout(id) { due.delete(id); },
    pending: () => due.size,
    async advance(ms) {
      const end = now + ms;
      for (;;) {
        let next = null;
        for (const [id, entry] of due) {
          if (entry.at <= end && (!next || entry.at < next.entry.at)) next = { id, entry };
        }
        if (!next) break;
        due.delete(next.id);
        now = next.entry.at;
        next.entry.fn();
        await settle();
      }
      now = end;
      await settle();
    },
  };
}

// A form with three controls; `carried` is a setting the form does not show.
function setup({ save } = {}) {
  const timers = fakeTimers();
  const form = { enabled: true, score: 40, weights: { a: 0.5, b: 0.5 } };
  const writes = [];
  const states = [];
  const autosave = createAutosave({
    snapshot: (base) => ({ ...base, ...structuredClone(form) }),
    save: save || (async (keys, snap) => { writes.push({ at: timers.now(), keys, snap }); }),
    onState: (state, detail) => states.push(detail?.error ? `${state}:${detail.error.message}` : state),
    ignore: ["themeMode"],
    timers,
  });
  autosave.reset({ carried: "x", themeMode: "auto", ...structuredClone(form) });
  return { timers, form, writes, states, autosave };
}

describe("changedKeys", () => {
  test("lists only the keys whose value differs", () => {
    const before = { a: 1, b: "x", w: { g: 0.5, y: 0.5 } };
    const after = { a: 2, b: "x", w: { g: 0.5, y: 0.5 } };
    assert.deepEqual(changedKeys(before, after), ["a"]);
  });

  test("compares nested objects by value", () => {
    assert.deepEqual(changedKeys({ w: { g: 0.4 } }, { w: { g: 0.6 } }), ["w"]);
  });

  test("a key on one side only counts as changed", () => {
    assert.deepEqual(changedKeys({ a: 1 }, { a: 1, b: false }), ["b"]);
  });

  test("leaves out ignored keys", () => {
    assert.deepEqual(changedKeys({ a: 1, themeMode: "auto" }, { a: 2, themeMode: "dark" }, ["themeMode"]), ["a"]);
  });

  test("empty or missing objects", () => {
    assert.deepEqual(changedKeys(null, {}), []);
    assert.deepEqual(changedKeys({}, undefined), []);
  });
});

describe("mergeChanged", () => {
  test("writes only the changed keys over the stored settings", () => {
    // Subtitles were turned on in the player toolbar while the page was open;
    // the form still shows them off.
    const stored = { subtitleEnabled: true, showOnHome: true };
    const form = { subtitleEnabled: false, showOnHome: false };
    assert.deepEqual(mergeChanged(stored, form, ["showOnHome"]), { subtitleEnabled: true, showOnHome: false });
  });

  test("does not change its inputs", () => {
    const stored = { a: 1 };
    const form = { a: 2 };
    mergeChanged(stored, form, ["a"]);
    assert.deepEqual(stored, { a: 1 });
    assert.deepEqual(form, { a: 2 });
  });
});

describe("createAutosave", () => {
  test("changes within the delay are written once, with every changed key", async () => {
    const { timers, form, writes, autosave } = setup();
    form.enabled = false;
    autosave.schedule();
    await timers.advance(200);
    form.score = 55;
    autosave.schedule();
    await timers.advance(399);
    assert.equal(writes.length, 0);
    await timers.advance(1);
    assert.equal(writes.length, 1);
    assert.deepEqual(writes[0].keys.sort(), ["enabled", "score"]);
  });

  test("does not write when the form matches the last write", async () => {
    const { timers, form, writes, autosave } = setup();
    form.enabled = false;
    autosave.schedule();
    form.enabled = true;
    await timers.advance(1000);
    assert.equal(writes.length, 0);
  });

  test("the next write carries only what changed since the last one", async () => {
    const { timers, form, writes, autosave } = setup();
    form.enabled = false;
    autosave.schedule();
    await timers.advance(1000);
    form.weights = { a: 0.7, b: 0.3 };
    autosave.schedule();
    await timers.advance(1000);
    assert.deepEqual(writes.map((w) => w.keys), [["enabled"], ["weights"]]);
  });

  test("settings the form does not show come from the saved state", async () => {
    const { timers, form, writes, autosave } = setup();
    form.score = 70;
    autosave.schedule();
    await timers.advance(1000);
    assert.equal(writes[0].snap.carried, "x");
  });

  test("ignored keys never cause a write", async () => {
    const timers = fakeTimers();
    let theme = "auto";
    const writes = [];
    const autosave = createAutosave({
      snapshot: (base) => ({ ...base, themeMode: theme }),
      save: async (keys) => { writes.push(keys); },
      ignore: ["themeMode"],
      timers,
    });
    autosave.reset({});
    theme = "dark";
    autosave.schedule();
    await timers.advance(1000);
    assert.equal(writes.length, 0);
    assert.equal(autosave.hasUnsaved(), false);
  });

  test("writes start at least minGap apart", async () => {
    const { timers, form, writes, autosave } = setup();
    form.score = 41;
    autosave.schedule();
    await timers.advance(400);
    form.score = 42;
    autosave.schedule();
    await timers.advance(1000);
    assert.equal(writes.length, 2);
    assert.ok(writes[1].at - writes[0].at >= 600, `gap ${writes[1].at - writes[0].at} ms`);
  });

  test("a steady stream of changes stays under the per-minute quota", async () => {
    const { timers, form, writes, autosave } = setup();
    for (let i = 0; i < 240; i++) {
      form.score = i % 2 ? 41 : 42;
      autosave.schedule();
      await timers.advance(401);
    }
    const lastMinute = writes.filter((w) => w.at > timers.now() - 60000).length;
    assert.ok(lastMinute <= 100, `${lastMinute} writes in a minute`);
  });

  test("schedule before reset does nothing", async () => {
    const timers = fakeTimers();
    const writes = [];
    const autosave = createAutosave({ snapshot: () => ({ a: 1 }), save: async (k) => writes.push(k), timers });
    autosave.schedule();
    assert.equal(timers.pending(), 0);
    assert.equal(autosave.hasUnsaved(), false);
    await autosave.flush();
    assert.equal(writes.length, 0);
  });

  test("flush writes at once and waits for the write", async () => {
    const { timers, form, writes, autosave } = setup();
    form.enabled = false;
    autosave.schedule();
    await autosave.flush();
    assert.equal(writes.length, 1);
    assert.equal(timers.pending(), 0);
  });

  test("a write waits for the one before it", async () => {
    let release;
    const order = [];
    const { form, autosave } = setup({
      save: (keys) => {
        order.push("start " + keys.join());
        if (order.length === 1) return new Promise((r) => { release = () => { order.push("end " + keys.join()); r(); }; });
        order.push("end " + keys.join());
        return Promise.resolve();
      },
    });
    form.enabled = false;
    const first = autosave.flush();
    await settle();
    form.score = 99;
    const second = autosave.flush();
    await settle();
    assert.deepEqual(order, ["start enabled"]);
    release();
    await first;
    await second;
    assert.deepEqual(order, ["start enabled", "end enabled", "start score", "end score"]);
  });

  test("reports saving, then saved", async () => {
    const { timers, form, states, autosave } = setup();
    form.enabled = false;
    autosave.schedule();
    await timers.advance(1000);
    assert.deepEqual(states, ["saving", "saved"]);
  });

  test("a failed write stays unsaved and the next flush retries it", async () => {
    let fail = true;
    const writes = [];
    const { timers, form, states, autosave } = setup({
      save: async (keys) => {
        if (fail) throw new Error("MAX_WRITE_OPERATIONS_PER_MINUTE quota exceeded");
        writes.push(keys);
      },
    });
    form.enabled = false;
    autosave.schedule();
    await timers.advance(1000);
    assert.deepEqual(states, ["saving", "error:MAX_WRITE_OPERATIONS_PER_MINUTE quota exceeded"]);
    assert.equal(autosave.hasUnsaved(), true);
    fail = false;
    await autosave.flush();
    assert.deepEqual(writes, [["enabled"]]);
    assert.equal(autosave.hasUnsaved(), false);
    assert.equal(states.at(-1), "saved");
  });

  test("undoing a change after a failed write clears the error without writing", async () => {
    const writes = [];
    const { timers, form, states, autosave } = setup({
      save: async (keys) => { writes.push(keys); throw new Error("offline"); },
    });
    form.enabled = false;
    autosave.schedule();
    await timers.advance(1000);
    form.enabled = true;
    autosave.schedule();
    await timers.advance(1000);
    assert.equal(writes.length, 1);
    assert.equal(states.at(-1), "saved");
    assert.equal(autosave.hasUnsaved(), false);
  });

  test("hasUnsaved is true from the change until its write ends", async () => {
    let release;
    const { form, autosave } = setup({ save: () => new Promise((r) => { release = r; }) });
    assert.equal(autosave.hasUnsaved(), false);
    form.enabled = false;
    autosave.schedule();
    assert.equal(autosave.hasUnsaved(), true);
    const done = autosave.flush();
    await settle();
    assert.equal(autosave.hasUnsaved(), true);
    release();
    await done;
    assert.equal(autosave.hasUnsaved(), false);
  });

  test("reset drops a waiting change and takes the new state", async () => {
    const { timers, form, writes, autosave } = setup();
    form.enabled = false;
    autosave.schedule();
    autosave.reset({ ...structuredClone(form) });
    await timers.advance(1000);
    assert.equal(writes.length, 0);
    assert.equal(autosave.hasUnsaved(), false);
  });

  test("a write that ends after reset does not replace the new state", async () => {
    let release;
    const { form, autosave } = setup({ save: () => new Promise((r) => { release = r; }) });
    form.enabled = false;
    const done = autosave.flush();
    await settle();
    // An import loads score 80 into the form while the write is running.
    form.score = 80;
    autosave.reset({ ...structuredClone(form) });
    release();
    await done;
    assert.equal(autosave.hasUnsaved(), false);
    form.score = 81;
    assert.equal(autosave.hasUnsaved(), true);
  });
});

// staleKeys: what an outside write (popup, player toolbar, another options
// tab) changed that the form does not show yet.
describe("createAutosave staleKeys", () => {
  // The form shows enabled, score and weights; carried and themeMode are kept
  // in storage only (carried from the saved state, like subtitlePosition).
  const stored = (patch = {}) => ({ carried: "x", themeMode: "auto", enabled: true, score: 40, weights: { a: 0.5, b: 0.5 }, ...patch });

  test("a form setting changed elsewhere is stale", () => {
    const { autosave } = setup();
    assert.deepEqual(autosave.staleKeys(stored(), stored({ enabled: false, score: 70 })).sort(), ["enabled", "score"]);
  });

  test("this page's own write is not stale", async () => {
    const { timers, form, autosave } = setup();
    form.score = 55;
    autosave.schedule();
    await timers.advance(1000);
    assert.deepEqual(autosave.staleKeys(stored(), stored({ score: 55 })), []);
  });

  test("a change the form already shows is not stale", () => {
    const { form, autosave } = setup();
    form.enabled = false;
    assert.deepEqual(autosave.staleKeys(stored(), stored({ enabled: false })), []);
  });

  test("a setting the form does not show is not stale", () => {
    const { autosave } = setup();
    assert.deepEqual(autosave.staleKeys(stored(), stored({ carried: "moved" })), []);
  });

  test("ignored keys are not stale", () => {
    // Like collectSettings, the snapshot reads themeMode from the page.
    const autosave = createAutosave({
      snapshot: (base) => ({ ...base, themeMode: "auto" }),
      save: async () => {},
      ignore: ["themeMode"],
    });
    autosave.reset({});
    assert.deepEqual(autosave.staleKeys({ themeMode: "auto" }, { themeMode: "dark" }), []);
  });

  test("a first write (no old value) compares every key", () => {
    const { autosave } = setup();
    assert.deepEqual(autosave.staleKeys(undefined, stored({ enabled: false })), ["enabled"]);
  });

  test("default keys a write adds to the item are not stale", async () => {
    // Like ytPaletteCustom: the default is null and the form fills in seed
    // colors. The first write stores every default key the item lacked.
    const timers = fakeTimers();
    const form = { score: 40 };
    const defaults = { score: 40, custom: null };
    const autosave = createAutosave({
      snapshot: (base) => ({ ...defaults, ...base, ...form, custom: base.custom ?? { seed: true } }),
      save: async () => {},
      defaults,
      timers,
    });
    autosave.reset({});
    form.score = 55;
    autosave.schedule();
    await timers.advance(1000);
    assert.deepEqual(autosave.staleKeys({ themeMode: "auto" }, { ...defaults, themeMode: "auto", score: 55 }), []);
  });

  test("nothing is stale before reset", () => {
    const autosave = createAutosave({ snapshot: (base) => ({ ...base, a: 1 }), save: async () => {} });
    assert.deepEqual(autosave.staleKeys({}, { a: 2 }), []);
  });
});
