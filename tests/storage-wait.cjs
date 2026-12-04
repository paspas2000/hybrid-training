'use strict';

async function waitForAsync(page, predicate, arg, options) {
  // The synchronous Playwright poller must inspect the settled result, not a Promise.
  const probe = await page.evaluateHandle(source => ({
    test: (0, eval)('(' + source + ')'), pending: false, value: undefined, error: null
  }), predicate.toString());
  try {
    return await page.waitForFunction(({ probe, arg }) => {
      if (probe.error) throw Error(probe.error);
      if (probe.value) return probe.value;
      if (!probe.pending) {
        probe.pending = true;
        Promise.resolve().then(() => probe.test(arg)).then(value => {
          probe.value = value;
        }, error => { probe.error = String(error); }).finally(() => { probe.pending = false; });
      }
      return false;
    }, { probe, arg }, options);
  } finally { await probe.dispose(); }
}

async function waitForStored(page, path, expected) {
  const matched = await waitForAsync(page, async ({ path, expected }) => {
    const data = await Hybrid.db.read();
    const value = path.reduce((entry, key) => entry?.[key], data);
    return (value ?? null) === (expected ?? null);
  }, { path, expected });
  await matched.dispose();
}

module.exports = { waitForAsync, waitForStored };
