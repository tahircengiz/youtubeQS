// Autosave for the options form (STATUS K11). The page compares snapshots of
// the form (the settings object collectSettings builds) and writes only the
// keys that changed, on top of a fresh read of storage. A setting changed
// elsewhere while the page is open (popup, player toolbar) is therefore not
// overwritten with the form's stale value.

// Keys whose value differs between two settings objects.
export function changedKeys(before, after, ignore = []) {
  const keys = new Set([...Object.keys(before || {}), ...Object.keys(after || {})]);
  return [...keys].filter((k) =>
    !ignore.includes(k) && JSON.stringify(before?.[k]) !== JSON.stringify(after?.[k]));
}

// The stored settings with the changed form keys written over them.
export function mergeChanged(stored, form, keys) {
  const next = { ...stored };
  for (const k of keys) next[k] = form[k];
  return next;
}

// snapshot(base): the form as a settings object; fields the form does not
// show are taken from base. save(keys, snap): writes those keys, may throw.
// onState(state, detail): "saving", "saved" ({ keys }) or "error" ({ error }).
// Changes inside `delay` ms are written once, and writes start at least
// `minGap` ms apart: 600 ms keeps the page under 100 writes a minute
// (chrome.storage.sync allows 120 a minute, 1,800 an hour). `defaults` fill
// in keys a stored item lacks when staleKeys compares two of them.
export function createAutosave({ snapshot, save, onState = () => {}, delay = 400, minGap = 600, ignore = [], defaults = {}, timers = globalThis }) {
  let baseline = null;
  let generation = 0;
  let timer = null;
  let running = 0;
  let lastWriteAt = -Infinity;
  let failed = false;
  let chain = Promise.resolve();
  const now = () => (timers.now ? timers.now() : Date.now());

  function cancel() {
    if (timer !== null) timers.clearTimeout(timer);
    timer = null;
  }

  async function run() {
    if (baseline === null) return;
    const gen = generation;
    const snap = snapshot(baseline);
    const keys = changedKeys(baseline, snap, ignore);
    if (!keys.length) {
      // The form is back to what was last written: nothing is unsaved.
      if (failed) { failed = false; onState("saved", { keys }); }
      return;
    }
    running++;
    lastWriteAt = now();
    onState("saving");
    try {
      await save(keys, snap);
      if (gen === generation) baseline = snap;
      failed = false;
      onState("saved", { keys });
    } catch (error) {
      failed = true;
      onState("error", { error });
    } finally {
      running--;
    }
  }

  // Write now; resolves once every earlier write has finished.
  function flush() {
    cancel();
    chain = chain.then(run);
    return chain;
  }

  return {
    // Take `base` (settings just read from storage) as the saved state.
    // Pending changes are dropped; call flush() first to keep them.
    reset(base) {
      cancel();
      generation++;
      failed = false;
      baseline = snapshot(base);
    },
    // A control changed: write after `delay` ms without further changes.
    schedule() {
      if (baseline === null) return;
      cancel();
      const wait = Math.max(delay, lastWriteAt + minGap - now());
      timer = timers.setTimeout(() => { timer = null; flush(); }, wait);
    },
    flush,
    // Keys a storage change (oldValue to newValue of the settings item) set to
    // a value the form does not show. This page's own writes give none, and
    // neither do settings the form does not show (snapshot takes them from
    // its base), so the page reloads the form only for outside writes.
    // Default keys a write adds to the item are not changes.
    staleKeys(oldValue, newValue) {
      if (baseline === null) return [];
      const before = { ...defaults, ...oldValue };
      const after = { ...defaults, ...newValue };
      const form = snapshot(baseline);
      const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
      return changedKeys(before, after, ignore).filter((k) =>
        !same(form[k], after[k]) && !same(snapshot({ ...baseline, [k]: after[k] })[k], after[k]));
    },
    // True while a change is waiting, being written, or failed to write.
    hasUnsaved() {
      if (baseline === null) return false;
      return running > 0 || changedKeys(baseline, snapshot(baseline), ignore).length > 0;
    },
  };
}
