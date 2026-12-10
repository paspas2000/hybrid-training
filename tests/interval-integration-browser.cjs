'use strict';
const { waitForAsync } = require('./storage-wait.cjs');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs/promises');
const http = require('node:http');
const path = require('node:path');
const { chromium } = require('playwright');

const root = path.resolve(__dirname, '..');
const baseline = 'ba3b416aed13505885375a391e76a25f4fa3c854';
const legacyNames = ['data.js', 'timing.js', 'storage-model.js', 'model.js', 'db.js', 'backup.js', 'full-backup.js'];
const legacy = new Map(legacyNames.map(name => [name,
  execFileSync('git', ['show', baseline + ':' + name], { cwd: root })]));
const mime = { '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.html': 'text/html' };
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  if (url.pathname === '/probe/') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end('<!doctype html><base href="/workout/">' +
      legacyNames.map(name => '<script src="/probe/' + name + '"></script>').join('') +
      '<script>window.opened = Hybrid.db.open().then(async version => {' +
      'Hybrid.db.adoptRevision((await Hybrid.db.read()).revision); return version; }, error => error.message);' +
      'window.probeClosed = false; addEventListener("hybrid-db-closed", () => window.probeClosed = true);</script>');
    return;
  }
  const old = url.pathname.startsWith('/probe/') && legacy.get(url.pathname.slice(7));
  if (old) { res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8' }).end(old); return; }
  try {
    if (!url.pathname.startsWith('/workout/')) throw Error('Invalid path');
    const file = path.resolve(root, url.pathname.slice(9) || 'index.html');
    if (!file.startsWith(root + path.sep)) throw Error('Invalid path');
    const body = await fs.readFile(file);
    res.writeHead(200, { 'Content-Type': mime[path.extname(file)] || 'application/octet-stream' }).end(body);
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
      globalThis.timerClock = { mono: 0, wall: Date.parse('2026-12-03T10:00:00Z') };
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
  const workerReady = page => page.waitForFunction(() => navigator.serviceWorker.controller);
  const command = (page, type, config) => page.evaluate(([type, config]) =>
    Hybrid.intervals.command(Hybrid.intervals.read().token, type, config), [type, config]);
  const advance = (page, ms) => page.evaluate(ms => {
    timerClock.mono += ms;
    timerClock.wall += ms;
    document.dispatchEvent(new Event('visibilitychange'));
  }, ms);
  const plan = { mode: 'sequential', exercises: [
    { exerciseId: 'burpee', workMs: 2000, restMs: 1000, rounds: 2 },
    { exerciseId: 'jumping-jack', workMs: 2000, restMs: 0, rounds: 1 }
  ] };
  try {
    const ctx = await context();
    const old = await ctx.newPage();
    await old.goto(origin + '/probe/');
    assert.equal(await old.evaluate(() => opened), 3);
    const page = await ctx.newPage();
    await page.goto(app);
    await ready(page);
    await workerReady(page);
    const before = await read(page);
    const concurrent = await ctx.newPage();
    await concurrent.goto(app);
    await ready(concurrent);
    assert(await command(page, 'start', plan));
    const started = await read(page);
    assert.equal(started.revision, before.revision + 2);
    assert.equal(await page.evaluate(() => Hybrid.db.version()), 7);
    assert.equal(started.draft.lifecycle.activeBlock, 'anaerobic');
    await old.waitForFunction(() => probeClosed);
    await concurrent.locator('#storage-error').waitFor();
    assert.match(await old.evaluate(() => Hybrid.db.draft(Hybrid.model.empty()).catch(error => error.message)), /закрыто|Ревизия/);
    const rollback = await ctx.newPage();
    await rollback.goto(origin + '/probe/');
    assert.match(await rollback.evaluate(() => opened), /версия хранилища не поддерживается/);
    assert.match(await rollback.evaluate(() => Hybrid.db.open({recovery:true}).catch(error => error.message)), /не поддерживается/);
    assert.deepEqual(await read(page), started);
    const peer = await ctx.newPage();
    await peer.goto(app);
    await ready(peer);
    assert.equal(await peer.evaluate(() => Hybrid.db.version()), 7);

    await advance(page, 1000);
    assert.equal((await read(page)).revision, started.revision);
    await advance(page, 4000);
    await waitForAsync(page, async () => (await Hybrid.db.read()).draft?.intervalRuns?.[0]?.phaseId === '1');
    const savedInterval = await page.evaluate(async () => (await Hybrid.db.read()).draft.intervalRuns[0]);
    assert.equal(savedInterval.phaseId, '1');
    assert.equal(savedInterval.status, 'running');
    assert.deepEqual(savedInterval.results[0], { phaseId: '0', status: 'completed', durationMs: 5000 });
    assert.equal(await peer.evaluate(async () => {
      try { await Hybrid.db.draft(Hybrid.model.empty()); }
      catch (error) { return error.code; }
    }), 'REVISION_CONFLICT');
    await advance(page, 500);
    const stale = await page.evaluate(async () => {
      const { token } = Hybrid.intervals.read();
      await Hybrid.intervals.command(token, 'pause');
      return Hybrid.intervals.command(token, 'resume').catch(error => error.message);
    });
    assert.match(stale, /устарела/);
    const paused = (await read(page)).draft;
    assert.equal(paused.intervalRuns[0].openElapsedMs, 500);
    assert.equal(paused.lifecycle.elapsedMs, 5500);
    assert(await command(page, 'resume'));
    await page.reload();
    await ready(page);
    await page.locator('#timer-recovery').waitFor();
    assert.equal(await page.evaluate(() => Hybrid.intervals.read().run.status), 'recoveryRequired');
    await page.locator('#discard-gap').click();
    await ready(page);
    assert.equal((await read(page)).draft.intervalRuns[0].openElapsedMs, 500);
    assert(await command(page, 'resume'));
    await advance(page, 250);
    assert(await command(page, 'skip'));

    const draftDownload = page.waitForEvent('download');
    await page.locator('[data-view=data]').click();
    await page.locator('#export').click();
    const draftFile = await fs.readFile(await (await draftDownload).path());
    const draftBackup = JSON.parse(draftFile);
    assert.equal(draftBackup.storageVersion, 7);
    assert.equal(draftBackup.settings.draft.intervalRuns[0].results.at(-1).durationMs, 750);
    assert.match(await rollback.evaluate(text => {
      try { Hybrid.fullBackup.parse(text); } catch (error) { return error.message; }
    }, draftFile.toString()), /состав полей/);
    await page.locator('[data-view=today]').click();
    const beforeAbort = await read(page);
    await page.evaluate(() => {
      const remove = IDBObjectStore.prototype.delete;
      IDBObjectStore.prototype.delete = function (key) {
        if (this.name === 'settings' && key === 'draft') throw new DOMException('Synthetic quota failure', 'QuotaExceededError');
        return remove.call(this, key);
      };
    });
    await page.locator('#finish').click();
    await page.locator('#storage-error').waitFor();
    assert.deepEqual(await read(page), beforeAbort, 'history, draft and revision survive an aborted finish');
    await page.reload();
    await ready(page);
    await page.locator('#timer-recovery').waitFor();
    await page.locator('#discard-gap').click();
    await ready(page);
    await page.locator('#finish').click();
    await page.locator('#history-view').waitFor();
    const finished = await read(page);
    assert.equal(finished.draft, undefined);
    assert.equal(finished.history.length, 1);
    assert.equal(finished.history[0].id, started.draft.lifecycle.sessionId);
    assert.equal(finished.history[0].lifecycle.elapsedMs, 5750);
    assert.equal(finished.history[0].intervalRuns[0].status, 'finished');
    assert.equal(finished.history[0].intervalRuns[0].results.at(-1).durationMs, 0);

    await ctx.setOffline(true);
    const recovery = await ctx.newPage();
    await recovery.goto(app + 'recovery.html');
    const exported = recovery.waitForEvent('download');
    await recovery.locator('#recovery-export').click();
    const historyFile = await fs.readFile(await (await exported).path());
    assert.deepEqual(JSON.parse(historyFile).history, finished.history);
    assert.equal(JSON.parse(historyFile).storageVersion, 7);
    assert.match(await recovery.evaluate(() => Hybrid.db.deleteWorkout('ignored').catch(error => error.message)), /Режим восстановления/);
    await ctx.close();

    for (const [kind, file] of [['draft', draftFile], ['history', historyFile]]) {
      const target = await context();
      const restored = await target.newPage();
      await restored.goto(app);
      await ready(restored);
      await workerReady(restored);
      assert.equal(await restored.evaluate(() => Hybrid.db.version()), 3);
      await restored.locator('[data-view=data]').click();
      await restored.locator('#import-file').setInputFiles({ name: kind + '.json', mimeType: 'application/json', buffer: file });
      await restored.locator('#confirm-import').click();
      await restored.getByText('Полный снимок восстановлен.', { exact: false }).waitFor();
      assert.equal(await restored.evaluate(() => Hybrid.db.version()), 7);
      const data = await read(restored);
      if (kind === 'draft') {
        assert.deepEqual(data.draft, draftBackup.settings.draft);
        assert.equal(await restored.evaluate(() => Hybrid.intervals.read().recoveryRequired), true);
      } else assert.deepEqual(data.history, finished.history);
      await target.close();
    }
    const occupied = await context();
    const importer = await occupied.newPage();
    await importer.goto(app);
    await ready(importer);
    await workerReady(importer);
    await importer.evaluate(() => Hybrid.db.draft({ ...Hybrid.model.empty(), note: 'Already present' }));
    const occupiedState = await read(importer);
    const stillOld = await occupied.newPage();
    await stillOld.goto(origin + '/probe/');
    assert.equal(await stillOld.evaluate(() => opened), 3);
    await importer.locator('[data-view=data]').click();
    await importer.locator('#import-file').setInputFiles({ name: 'mixed.json', mimeType: 'application/json', buffer: draftFile });
    await importer.locator('#confirm-import').click();
    await importer.getByText('Полное восстановление доступно только в пустой базе.', { exact: true }).waitFor();
    assert.equal(await importer.evaluate(() => Hybrid.db.version()), 3);
    assert.equal(await stillOld.evaluate(() => probeClosed), false);
    assert.deepEqual(await read(stillOld), occupiedState);
    await occupied.close();

    const race = await context();
    const stalePage = await race.newPage();
    await stalePage.goto(app);
    await ready(stalePage);
    await workerReady(stalePage);
    const writer = await race.newPage();
    await writer.goto(origin + '/probe/');
    assert.equal(await writer.evaluate(() => opened), 3);
    await writer.evaluate(() => Hybrid.db.draft({ ...Hybrid.model.empty(), note: 'Later v3 revision' }));
    assert.equal(await command(stalePage, 'start', plan), false);
    await stalePage.locator('#storage-error').waitFor();
    const verifier = await race.newPage();
    await verifier.goto(origin + '/probe/');
    assert.equal(await verifier.evaluate(() => opened), 3, 'stale promotion aborts the version upgrade');
    assert.equal((await read(verifier)).draft.note, 'Later v3 revision');
    await race.close();
    assert.deepEqual(errors, []);
    console.log('PASS: E and W2 entry points, stale commands, v3 → v7, rollback fencing, offline recovery, and full v9 restore.');
  } finally { await browser.close(); }
}

main().catch(error => { console.error(error); process.exitCode = 1; }).finally(() => server.close());
