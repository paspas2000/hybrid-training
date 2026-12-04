'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const http = require('node:http');
const path = require('node:path');
const { chromium } = require('playwright');

const root = path.resolve(__dirname, '..');
const mime = { '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.html': 'text/html' };
const server = http.createServer(async (req, res) => {
  const { pathname } = new URL(req.url, 'http://localhost');
  const file = path.resolve(root, pathname === '/' ? 'index.html' : '.' + pathname);
  try {
    if (!file.startsWith(root + path.sep)) throw Error('Invalid path');
    res.writeHead(200, { 'Content-Type': mime[path.extname(file)] || 'application/octet-stream' })
      .end(await fs.readFile(file));
  } catch { if (!res.headersSent) res.writeHead(404); res.end(); }
});

async function main() {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const url = 'http://127.0.0.1:' + server.address().port;
  const browser = await chromium.launch({ channel: process.env.HYBRID_BROWSER || 'chrome', headless: true, chromiumSandbox: true });
  const errors = [];
  const shots = process.env.HYBRID_RUNNING_SCREENSHOTS;
  if (shots) await fs.mkdir(shots, { recursive: true });

  async function load(width = 390) {
    const context = await browser.newContext({ viewport: { width, height: 844 } });
    context.setDefaultTimeout(7500);
    await context.addInitScript(() => {
      const wall = Date.parse('2026-12-04T10:00:00Z');
      window.runningClock = 0;
      Date.now = () => wall + runningClock;
      Object.defineProperty(performance, 'now', { value: () => runningClock });
    });
    const page = await context.newPage();
    page.on('pageerror', error => errors.push(error.message));
    page.on('dialog', dialog => dialog.accept());
    await page.goto(url);
    await ready(page);
    return page;
  }
  const $ = (page, id) => page.locator('#running-' + id);
  const ready = page => page.waitForFunction(() => !document.querySelector('#workout-date').disabled &&
    navigator.serviceWorker.controller);
  const open = page => page.locator('.block-tile[data-section=endurance]').click();
  const advance = (page, ms) => page.evaluate(duration => {
    window.runningClock += duration;
    document.dispatchEvent(new Event('visibilitychange'));
  }, ms);
  const run = page => page.evaluate(async () => (await Hybrid.db.read()).draft?.runningRuns?.at(-1));
  const waitFor = (page, status, speedKmh) => page.waitForFunction(([status, speedKmh]) => {
    const run = Hybrid.running.read()?.run;
    return run?.status === status && (speedKmh === undefined || run.speedKmh === speedKmh) &&
      document.querySelector('#running-wait').hidden;
  }, [status, speedKmh]);
  const screenshot = async (page, name) => {
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    if (shots) {
      await page.evaluate(() => window.scrollTo(0, 0));
      await page.screenshot({ path: path.join(shots, name + '.png'), animations: 'disabled' });
    }
  };
  const delayNextDraft = page => page.evaluate(() => {
    delete window.releaseWrite;
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (value, key) {
      const request = put.call(this, value, key);
      if (key === 'draft' && value.runningRuns?.length) {
        IDBObjectStore.prototype.put = put;
        let release = false;
        window.releaseWrite = () => { release = true; };
        const keepAlive = () => { if (!release) this.count().onsuccess = keepAlive; };
        request.addEventListener('success', keepAlive, { once: true });
      }
      return request;
    };
  });

  try {
    const page = await load();
    await open(page);
    await $(page, 'start-speed').fill('9,0');
    await page.reload();
    await ready(page);
    await open(page);
    assert.equal(await $(page, 'start-speed').inputValue(), '9,0');
    assert.equal(await run(page), undefined);
    await screenshot(page, '01-preparation');

    await $(page, 'start').click();
    await waitFor(page, 'running', 9);
    await advance(page, 720000);
    assert.equal(await $(page, 'time').textContent(), '12:00');
    assert.match(await $(page, 'distance').textContent(), /1[,.]8 км/);
    await screenshot(page, '02-running');

    await delayNextDraft(page);
    await page.locator('[data-delta="0.5"]').click();
    await page.waitForFunction(() => window.releaseWrite);
    await page.locator('[data-delta="0.1"]').click();
    await page.locator('[data-delta="-0.1"]').click();
    assert(await $(page, 'toggle').isDisabled());
    await advance(page, 4000);
    await page.evaluate(() => releaseWrite());
    await waitFor(page, 'running', 9.5);
    assert.deepEqual((await run(page)).segments, [{ speedKmh: 9, durationMs: 720000 }]);
    await advance(page, 120000);
    await $(page, 'toggle').click();
    await waitFor(page, 'paused', 9.5);
    const pausedAt = await $(page, 'time').textContent();
    await advance(page, 60000);
    assert.equal(await $(page, 'time').textContent(), pausedAt);
    assert(await page.locator('[data-delta="0.5"]').isDisabled());
    await screenshot(page, '03-paused');

    await page.reload();
    await ready(page);
    await waitFor(page, 'paused', 9.5);
    await page.locator('#discard-gap').click();
    await waitFor(page, 'paused', 9.5);
    assert.equal(await $(page, 'time').textContent(), pausedAt);
    await $(page, 'toggle').click();
    await waitFor(page, 'running', 9.5);
    await advance(page, 5000);
    await $(page, 'finish').click();
    await waitFor(page, 'finished', 9.5);

    const finished = await run(page);
    const calculated = await page.evaluate(() => Hybrid.running.read().view.calculated);
    await $(page, 'correct-time').fill('14:06');
    await $(page, 'correct-distance').fill('2140');
    await delayNextDraft(page);
    await $(page, 'save').click();
    await page.waitForFunction(() => window.releaseWrite);
    await $(page, 'correct-distance').fill('2170');
    await page.evaluate(() => releaseWrite());
    await waitFor(page, 'finished');
    assert.equal(await $(page, 'correct-distance').inputValue(), '2170');
    assert.deepEqual((await run(page)).corrections, { activeMs: 846000, distanceM: 2140 });
    assert.equal(await $(page, 'save-state').textContent(), 'Есть несохранённые поправки');
    await $(page, 'save').click();
    await waitFor(page, 'finished');
    assert.deepEqual((await run(page)).corrections, { activeMs: 846000, distanceM: 2170 });
    assert.deepEqual((await run(page)).segments, finished.segments);
    assert.deepEqual(await page.evaluate(() => Hybrid.running.read().view.calculated), calculated);
    await page.reload();
    await ready(page);
    await waitFor(page, 'finished');
    if (await page.locator('#timer-recovery').isVisible()) {
      await page.locator('#discard-gap').click();
      await waitFor(page, 'finished');
    }
    assert.equal(await $(page, 'correct-distance').inputValue(), '2170');
    await screenshot(page, '04-result');

    // On OCC recovery, merge freshly saved values into untouched fields only.
    const peer = await page.context().newPage();
    await peer.goto(url);
    await ready(peer);
    assert(await peer.evaluate(() => Hybrid.running.command(Hybrid.running.read().token, 'correct',
      { activeMs: 846000, distanceM: 2220 })));
    await peer.close();
    await $(page, 'correct-time').fill('14:07');
    await $(page, 'save').click();
    await page.locator('#storage-error').waitFor();
    await page.getByRole('button', { name: 'Загрузить актуальные данные' }).click();
    await page.locator('#storage-error').waitFor({ state: 'hidden' });
    assert.equal(await $(page, 'correct-time').inputValue(), '14:07');
    assert.equal(await $(page, 'correct-distance').inputValue(), '2220');
    await $(page, 'save').click();
    await waitFor(page, 'finished');
    assert.deepEqual((await run(page)).corrections, { activeMs: 847000, distanceM: 2220 });

    // Aborting a correction keeps the last committed result and the current form.
    await page.evaluate(() => {
      const put = IDBObjectStore.prototype.put;
      IDBObjectStore.prototype.put = function (value, key) {
        if (key === 'draft' && value.runningRuns?.at(-1)?.corrections?.distanceM === 2250) {
          IDBObjectStore.prototype.put = put;
          throw new DOMException('Synthetic quota failure', 'QuotaExceededError');
        }
        return put.call(this, value, key);
      };
    });
    await $(page, 'correct-distance').fill('2250');
    await $(page, 'save').click();
    await page.locator('#storage-error').waitFor();
    assert.equal(await $(page, 'correct-distance').inputValue(), '2250');
    assert.equal((await run(page)).corrections.distanceM, 2220);
    assert(await $(page, 'save').isDisabled());

    for (const width of [320, 1024]) {
      const layout = await load(width);
      await open(layout);
      await screenshot(layout, 'layout-' + width);
      await $(layout, 'start').click();
      await waitFor(layout, 'running', 8);
      await advance(layout, 100000);
      assert(await layout.evaluate(() => document.documentElement.scrollWidth <= innerWidth &&
        [...document.querySelectorAll('#running-speed-steps button')].every(button => button.getBoundingClientRect().height >= 44)));
      await layout.context().close();
    }
    const legacy = await load();
    await legacy.evaluate(async () => {
      const workout = { ...Hybrid.model.empty(), schemaVersion: 3,
        runningRuns: [{ id: 'legacy-run', status: 'finished',
          segments: [{ id: 'legacy-segment', speedKmh: 9, durationMs: 60000 }], correctedDistanceM: 150 }] };
      await Hybrid.db.draft(Hybrid.model.validate(workout, false, true));
    });
    await legacy.reload();
    await legacy.locator('#storage-error a[href="./recovery.html"]').waitFor();
    assert(!(await $(legacy, 'workspace').isVisible()));
    assert.equal((await run(legacy)).correctedDistanceM, 150);
    assert.deepEqual(errors, []);
    console.log('PASS: F setup, speed queue, pause/resume, corrections, OCC, aborted write, legacy and responsive layout.');
  } finally { await browser.close(); }
}

main().catch(error => { console.error(error); process.exitCode = 1; }).finally(() => server.close());
