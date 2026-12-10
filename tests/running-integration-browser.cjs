'use strict';
const { waitForAsync } = require('./storage-wait.cjs');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs/promises');
const http = require('node:http');
const path = require('node:path');
const { chromium } = require('playwright');

const root = path.resolve(__dirname, '..');
const baseline = '41ff7bba81030320bb79f2e3fc8d2501968d4927';
const oldDb = execFileSync('git', ['show', baseline + ':db.js'], { cwd: root });
const mime = { '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.html': 'text/html' };
const server = http.createServer(async (req, res) => {
  const { pathname } = new URL(req.url, 'http://localhost');
  if (pathname === '/old/') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(
      '<!doctype html><base href="/workout/"><script>window.Hybrid = {};</script><script src="/old/db.js"></script><script>' +
      'window.closedByUpgrade = false; addEventListener("hybrid-db-closed", () => window.closedByUpgrade = true);' +
      'window.opened = Hybrid.db.open({protocol:4}).catch(error => error.message);</script>');
    return;
  }
  if (pathname === '/old/db.js') { res.writeHead(200, { 'Content-Type': 'text/javascript' }).end(oldDb); return; }
  try {
    if (!pathname.startsWith('/workout/')) throw Error('Invalid path');
    const file = path.resolve(root, pathname.slice(9) || 'index.html');
    if (!file.startsWith(root + path.sep)) throw Error('Invalid path');
    res.writeHead(200, { 'Content-Type': mime[path.extname(file)] || 'application/octet-stream' }).end(await fs.readFile(file));
  } catch { res.writeHead(404).end(); }
});

async function main() {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = 'http://127.0.0.1:' + server.address().port;
  const app = origin + '/workout/';
  const browser = await chromium.launch({ channel: process.env.HYBRID_BROWSER || 'chrome', headless: true, chromiumSandbox: true });
  const errors = [];
  async function context() {
    const ctx = await browser.newContext({ acceptDownloads: true });
    ctx.setDefaultTimeout(7500);
    await ctx.addInitScript(() => {
      globalThis.timerClock = { mono: 0, wall: Date.parse('2026-12-04T10:00:00Z') };
      Date.now = () => timerClock.wall;
      Object.defineProperty(performance, 'now', { configurable: true, value: () => timerClock.mono });
      Object.defineProperty(document, 'hidden', { value: false, configurable: true });
    });
    ctx.on('page', page => {
      page.on('pageerror', error => errors.push(error.message));
      page.on('dialog', dialog => dialog.accept());
    });
    return ctx;
  }
  const read = page => page.evaluate(() => Hybrid.db.read());
  const ready = page => page.waitForFunction(() => !document.querySelector('#workout-date').disabled);
  const controlled = page => page.waitForFunction(() => navigator.serviceWorker.controller);
  const command = (page, type, config) => page.evaluate(([type, config]) =>
    Hybrid.running.command(Hybrid.running.read().token, type, config), [type, config]);
  const advance = (page, duration) => page.evaluate(ms => {
    timerClock.mono += ms;
    timerClock.wall += ms;
    document.dispatchEvent(new Event('visibilitychange'));
  }, duration);
  try {
    const ctx = await context();
    const page = await ctx.newPage();
    await page.goto(app);
    await ready(page);
    await controlled(page);
    await page.evaluate(async () => {
      const plan = { mode: 'sequential', exercises: [{ exerciseId: 'burpee', workMs: 1000, restMs: 0, rounds: 1 }] };
      const sample = { mono: 0, wall: Date.now() };
      const start = Hybrid.timerSession.intervalCommand(Hybrid.model.empty(), null, 'start', sample, () => 'legacy-e', plan);
      const finish = Hybrid.timerSession.intervalCommand(start.workout, start.runtime, 'finish', sample);
      for (const phase of finish.workout.intervalRuns[0].phases) delete phase.restMs;
      await Hybrid.db.enableProtocol(4);
      await Hybrid.db.draft(Hybrid.timerSession.resolve(Hybrid.timerSession.recoveredDraft(finish.workout), 0, sample));
    });
    await page.reload();
    await ready(page);
    const baselineE = (await read(page)).draft.intervalRuns;
    assert.equal(await page.evaluate(() => Hybrid.db.version()), 4);
    const old = await ctx.newPage();
    await old.goto(origin + '/old/');
    assert.equal(await old.evaluate(() => opened), 4);
    assert(await command(page, 'start', { speedKmh: 7.2 }));
    await old.waitForFunction(() => closedByUpgrade);
    await old.reload();
    assert.match(await old.evaluate(() => opened), /версия хранилища не поддерживается/);
    const started = await read(page);
    assert.deepEqual(started.draft.intervalRuns, baselineE);
    assert.equal(await page.evaluate(() => Hybrid.db.version()), 5);
    await advance(page, 1000);
    assert.equal((await read(page)).revision, started.revision);
    assert.equal(await page.evaluate(() => Hybrid.running.read().view.calculated.distanceM), 2);

    await page.evaluate(() => {
      const put = IDBObjectStore.prototype.put;
      IDBObjectStore.prototype.put = function (value, key) {
        const request = put.call(this, value, key);
        if (key === 'draft' && value.runningRuns?.at(-1).speedKmh === 10.8) {
          IDBObjectStore.prototype.put = put;
          let release = false;
          window.releaseWrite = () => { release = true; };
          const keepAlive = () => { if (!release) this.count().onsuccess = keepAlive; };
          request.onsuccess = keepAlive;
        }
        return request;
      };
      const token = Hybrid.running.read().token;
      const duplicate = Hybrid.running.read().token;
      window.changeSpeed = Hybrid.running.command(token, 'setSpeed', { speedKmh: 10.8 });
      window.concurrent = Hybrid.running.command(duplicate, 'pause').catch(error => error.message);
    });
    await page.waitForFunction(() => window.releaseWrite);
    await advance(page, 2500);
    assert.equal(await page.evaluate(() => Hybrid.running.read()), null);
    assert.match(await page.evaluate(() => concurrent), /устарела/);
    await page.evaluate(() => releaseWrite());
    assert(await page.evaluate(() => changeSpeed));
    const afterSpeed = await read(page);
    assert.equal(afterSpeed.draft.runningRuns[0].segments[0].durationMs, 1000);
    assert.equal(afterSpeed.draft.runningRuns[0].openElapsedMs, 0);
    assert.equal(await page.evaluate(() => Hybrid.running.read().view.calculated.distanceM), 2);
    await advance(page, 1000);

    const draftDownload = page.waitForEvent('download');
    await page.locator('[data-view=data]').click();
    await page.locator('#export').click();
    const draftFile = await fs.readFile(await (await draftDownload).path());
    const draftBackup = JSON.parse(draftFile);
    assert.equal(draftBackup.storageVersion, 5);
    assert.equal(draftBackup.settings.draft.runningRuns[0].openElapsedMs, 1000);
    assert.equal(draftBackup.settings.draft.lifecycle.elapsedMs, 4500);

    const peer = await ctx.newPage();
    await peer.goto(app);
    await ready(peer);
    assert(await command(page, 'pause'));
    const paused = await read(page);
    assert.equal(paused.draft.runningRuns[0].segments.at(-1).durationMs, 1000);
    assert.equal(await peer.evaluate(() => Hybrid.db.draft(Hybrid.model.empty()).catch(error => error.code)), 'REVISION_CONFLICT');
    assert(await command(page, 'resume'));
    await advance(page, 1000);

    const beforeAbort = await read(page);
    await page.evaluate(() => {
      const remove = IDBObjectStore.prototype.delete;
      IDBObjectStore.prototype.delete = function (key) {
        if (this.name === 'settings' && key === 'draft') throw new DOMException('Synthetic quota failure', 'QuotaExceededError');
        return remove.call(this, key);
      };
    });
    await page.locator('[data-view=today]').click();
    await page.locator('#finish').click();
    await page.locator('#storage-error').waitFor();
    assert.deepEqual(await read(page), beforeAbort, 'history and draft survive an aborted finish');
    await page.reload();
    await ready(page);
    assert.equal(await page.evaluate(() => Hybrid.running.read().view.calculated.distanceM), 5);
    assert.equal(await page.evaluate(() => Hybrid.running.read().view.incomplete), true);
    await page.locator('#discard-gap').click();
    await ready(page);
    assert(await command(page, 'finish'));
    assert(await command(page, 'correct', { distanceM: 6, activeMs: null }));
    await page.locator('#finish').click();
    await page.locator('#history-view').waitFor();
    const finished = await read(page);
    assert.equal(finished.draft, undefined);
    assert.equal(finished.history.length, 1);
    assert.equal(finished.history[0].lifecycle.elapsedMs, 4500);
    assert.deepEqual(finished.history[0].intervalRuns, baselineE);
    assert.deepEqual(finished.history[0].runningRuns[0].corrections, { activeMs: null, distanceM: 6 });
    assert.match(await page.evaluate(async () => {
      const { history: [workout] } = await Hybrid.db.read();
      delete workout.runningVersion;
      delete workout.runningRuns;
      return Hybrid.db.updateWorkout(workout).catch(error => error.message);
    }), /Завершённые сегменты/);
    assert.deepEqual(await read(page), finished);

    await page.evaluate(async () => {
      const registration = await navigator.serviceWorker.register('./recovery-service-worker.js');
      await new Promise(resolve => {
        if (registration.waiting) return resolve();
        const worker = registration.installing;
        worker.addEventListener('statechange', () => { if (worker.state === 'installed') resolve(); });
        if (worker.state === 'installed') resolve();
      });
      registration.waiting.postMessage({ type: 'SKIP_WAITING' });
    });
    await page.waitForFunction(() => navigator.serviceWorker.controller?.scriptURL.endsWith('/recovery-service-worker.js'));
    await ctx.setOffline(true);
    const recovery = await ctx.newPage();
    await recovery.goto(app + 'recovery.html');
    const recoveryDownload = recovery.waitForEvent('download');
    await recovery.locator('#recovery-export').click();
    const historyFile = await fs.readFile(await (await recoveryDownload).path());
    assert.deepEqual(JSON.parse(historyFile).history, finished.history);
    assert.equal(JSON.parse(historyFile).storageVersion, 5);
    assert.match(await recovery.evaluate(() => Hybrid.db.deleteWorkout('ignored').catch(error => error.message)), /Режим восстановления/);
    await ctx.close();

    for (const [kind, file] of [['draft', draftFile], ['history', historyFile]]) {
      const target = await context();
      const restored = await target.newPage();
      await restored.goto(app);
      await ready(restored);
      await controlled(restored);
      assert.equal(await restored.evaluate(() => Hybrid.db.version()), 3);
      await restored.locator('[data-view=data]').click();
      await restored.locator('#import-file').setInputFiles({ name: kind + '.json', mimeType: 'application/json', buffer: file });
      await restored.locator('#confirm-import').click();
      await restored.getByText('Полный снимок восстановлен.', { exact: false }).waitFor();
      assert.equal(await restored.evaluate(() => Hybrid.db.version()), 5);
      const data = await read(restored);
      if (kind === 'draft') {
        assert.deepEqual(data.draft, draftBackup.settings.draft);
        assert.equal(await restored.evaluate(() => Hybrid.running.read().view.calculated.distanceM), 5);
        assert.equal(await restored.evaluate(() => Hybrid.running.read().recoveryRequired), true);
      } else assert.deepEqual(data.history, finished.history);
      await target.close();
    }

    const bfcache = await context();
    const returning = await bfcache.newPage();
    await returning.goto(app);
    await ready(returning);
    await controlled(returning);
    assert(await command(returning, 'start', { speedKmh: 7.2 }));
    await advance(returning, 1000);
    await returning.evaluate(() => {
      window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true }));
      timerClock.mono += 1800000;
      timerClock.wall += 1800000;
      window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
    });
    await waitForAsync(returning, async () => (await Hybrid.db.read()).draft?.runningRuns?.[0]?.status === 'recoveryRequired');
    let restored = await read(returning);
    assert.equal(restored.draft.runningRuns[0].status, 'recoveryRequired');
    assert.equal(restored.draft.lifecycle.elapsedMs, 1000);
    assert.equal(restored.draft.runningRuns[0].segments[0].durationMs, 1000);
    assert.equal(await returning.evaluate(() => Hybrid.running.read().view.calculated.distanceM), 2);
    await returning.locator('#discard-gap').click();
    await ready(returning);
    assert(await command(returning, 'resume'));
    await returning.evaluate(() => {
      window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true }));
      timerClock.mono += 1800000;
      timerClock.wall += 1800000;
      window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
    });
    await waitForAsync(returning, async () => (await Hybrid.db.read()).draft?.runningRuns?.[0]?.status === 'recoveryRequired');
    restored = await read(returning);
    assert.equal(restored.draft.runningRuns[0].status, 'recoveryRequired');
    assert.equal(restored.draft.lifecycle.elapsedMs, 1000);
    assert.equal(restored.draft.runningRuns[0].segments.length, 1);
    assert.equal(await returning.evaluate(() => Hybrid.running.read().view.calculated.distanceM), 2);
    await bfcache.close();
    assert.deepEqual(errors, []);
    console.log('PASS: W2/F IndexedDB delay, OCC, aborted finish, rollback fencing, offline recovery and v9 restore.');
  } finally { await browser.close(); }
}

main().catch(error => { console.error(error); process.exitCode = 1; }).finally(() => server.close());
