'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const http = require('node:http');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { chromium } = require('playwright');
const { writeResult } = require('./log-ui.cjs');
const { adaptHistory } = require('../tools/adapt-history.cjs');
const { source } = require('./data-transition-fixture.cjs');

const root = path.resolve(__dirname, '..');
const baseline = 'e243bb810d756005cc38dc1416e2417e90b0eaa8';
const mime = { '.js': 'text/javascript', '.html': 'text/html', '.css': 'text/css',
  '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml' };

async function main() {
  const adapted = adaptHistory(JSON.stringify(source()));
  assert(adapted.snapshot);
  const buffer = Buffer.from(JSON.stringify(adapted.snapshot));
  const snapshot = JSON.parse(buffer);
  const server = http.createServer(async (req, res) => {
    const name = new URL(req.url, 'http://localhost').pathname;
    if (name === '/__old_tab') {
      res.writeHead(200, { 'Content-Type': 'text/html' });
      return res.end('<!doctype html><title>Old storage shell fixture</title>');
    }
    const file = path.resolve(root, '.' + (name === '/' ? '/index.html' : name));
    if (!file.startsWith(root + path.sep)) return res.writeHead(403).end();
    try {
      const data = await fs.readFile(file);
      res.writeHead(200, { 'Content-Type': mime[path.extname(file)] || 'application/octet-stream' });
      res.end(data);
    } catch { res.writeHead(404).end(); }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const url = 'http://127.0.0.1:' + server.address().port + '/';
  let browser;
  try {
    browser = await chromium.launch({ channel: process.env.HYBRID_BROWSER || 'chrome', headless: true, chromiumSandbox: true });
    const create = async () => {
      const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
      context.setDefaultTimeout(10000);
      const page = await context.newPage(), errors = [];
      page.on('pageerror', error => errors.push(error.message));
      await page.clock.install({ time: new Date('2026-12-04T11:00:00Z') });
      await page.goto(url);
      await page.waitForFunction(() => !document.querySelector('#workout-date').disabled && Boolean(navigator.serviceWorker.controller));
      return { context, page, errors };
    };
    const read = page => page.evaluate(() => Hybrid.db.snapshot());
    const nav = (page, name) => page.locator('[data-view=' + name + ']').click();
    const preview = (page, file) => page.locator('#import-file').setInputFiles({
      name: 'transition.json', mimeType: 'application/json', buffer: file
    });
    const restore = async (page, file) => {
      await nav(page, 'data');
      await preview(page, file);
      await page.locator('#confirm-import').click();
      await page.locator('#toast').getByText(/Полный снимок восстановлен/).waitFor();
    };
    const { context, page, errors } = await create();
    assert.equal(await page.evaluate(() => Hybrid.db.version()), 3);
    const before = await read(page);
    assert.deepEqual(before.history, []);
    assert.deepEqual(before.conflicts, []);
    await nav(page, 'data');

    const badFiles = [
      ['{', /Не удалось прочитать JSON/],
      [JSON.stringify({ ...snapshot, history: [snapshot.history[0], snapshot.history[0]] }), /повторяющийся ID/i],
      [JSON.stringify({ ...snapshot, history: snapshot.history.map((item, index) => index ? item : {
        ...item, runningRuns: [{ ...item.runningRuns[0], corrections: { activeMs: 1, distanceM: -1 } }]
      }) }), /коррекция дистанции/]
    ];
    for (const [file, message] of badFiles) {
      await preview(page, Buffer.from(file));
      await page.locator('#import-preview').getByText(message).waitFor();
      assert.equal(await page.locator('#confirm-import').count(), 0);
      assert.deepEqual(await read(page), before);
    }

    // Fail on the second add, after the first add has entered the upgrade transaction.
    const rejected = await page.evaluate(async data => {
      const add = IDBObjectStore.prototype.add;
      let writes = 0;
      IDBObjectStore.prototype.add = function(value, key) {
        if (this.name === 'history' && ++writes === 2) throw new DOMException('Synthetic quota failure', 'QuotaExceededError');
        return key === undefined ? add.call(this, value) : add.call(this, value, key);
      };
      try { await Hybrid.db.restore(data); return false; }
      catch (error) { return error.name === 'QuotaExceededError'; }
      finally { IDBObjectStore.prototype.add = add; }
    }, snapshot);
    assert.equal(rejected, true);
    assert.equal(await page.evaluate(() => Hybrid.db.open({ protocol: 5 })), 3);
    assert.deepEqual(await read(page), before);
    await page.reload();
    await page.waitForFunction(() => !document.querySelector('#workout-date').disabled);
    await restore(page, buffer);
    const imported = await read(page);
    assert.equal(await page.evaluate(() => Hybrid.db.version()), 5);
    assert.deepEqual(imported.history, snapshot.history);
    assert.equal(imported.plans, undefined);
    assert.equal(imported.draft, undefined);
    await nav(page, 'history');
    assert.equal(await page.locator('.history-card').count(), 2);
    await page.locator('.history-card').filter({ hasText: 'Переход: интервалы и бег' }).locator('summary').click();

    // Repeated and conflicting full restores are refused on a nonempty target.
    for (const copy of [snapshot, { ...snapshot, history: [{ ...snapshot.history[0], note:'conflicting replacement' }] }]) {
      await nav(page, 'data');
      await preview(page, Buffer.from(JSON.stringify(copy)));
      await page.locator('#confirm-import').click();
      await page.locator('#toast').getByText(/только в пустой базе/).waitFor();
      assert.deepEqual(await read(page), imported);
    }
    const calculations = await page.evaluate(async () => {
      const { history } = await Hybrid.db.read();
      const goals = [
        { block:'lower', exerciseId:'front-squat', metric:'reps', target:20, intensity:{weightKg:80,basis:'total'} },
        { block:'anaerobic', exerciseId:'burpee', metric:'activeMs', target:30000 },
        { block:'endurance', exerciseId:'run', metric:'distanceM', mode:'treadmill', target:250 }
      ];
      const execution = Hybrid.weeklyPlan.summarize('2026-11-30', { plannedSessions:2, goals }, history, []);
      const result = Hybrid.analytics.progress(history,{ block:'endurance',exerciseId:'run',metric:'speed',end:'2026-12-04' });
      const reps = Hybrid.analytics.progress(history,{ block:'anaerobic',exerciseId:'burpee',metric:'workRate',end:'2026-12-04' });
      return { volumes: execution.goals.map(goal=>goal.fact), speed:result.points[0]?.value, pace:reps.points[0]?.value };
    });
    assert.deepEqual(calculations, { volumes: [21,30000,250], speed:12.5, pace:24 });

    // Open the actual baseline database module in another same-origin tab.
    const old = await context.newPage();
    await old.goto(url + '__old_tab');
    for (const file of ['data.js', 'storage-model.js', 'full-backup.js', 'db.js']) {
      const content = execFileSync('git', ['show', baseline + ':' + file], { cwd: root, encoding: 'utf8' });
      await old.addScriptTag({ content });
    }
    assert.equal(await old.evaluate(async () => {
      const version = await Hybrid.db.open({ protocol: 5 });
      Hybrid.db.adoptRevision((await Hybrid.db.read()).revision);
      window.closedByUpgrade = false;
      window.addEventListener('hybrid-db-closed', () => { window.closedByUpgrade = true; });
      return version;
    }), 5);

    await nav(page, 'plan');
    await page.locator('#weekly-sessions').fill('2');
    await page.locator('#weekly-add').click();
    await page.locator('#weekly-goals-input select[required]').selectOption('front-squat');
    await page.locator('[data-goal-field=target]').fill('25');
    await page.locator('[data-goal-field=weight]').fill('80');
    await page.locator('#weekly-confirm').click();
    await page.waitForFunction(() => document.querySelector('#weekly-message').textContent === 'План подтверждён.');
    await old.waitForFunction(() => window.closedByUpgrade);
    assert.equal(await page.evaluate(() => Hybrid.db.version()), 6);
    await assert.rejects(old.evaluate(() => Hybrid.db.draft({ note:'stale overwrite attempt' })), /Ревизия/);
    await assert.rejects(old.evaluate(() => Hybrid.db.open({ protocol: 5 })), /версия хранилища не поддерживается/);
    assert.deepEqual((await read(page)).history, imported.history);
    assert.equal(await page.locator('.weekly-goal-group .weekly-line strong').first().textContent(), '21 / 25 · 84%');

    await nav(page, 'today');
    await page.locator('#quick-blocks [data-section=lower]').click();
    await page.locator('#add-exercise').click();
    await page.locator('.picker-option-row[data-exercise-id=front-squat] .exercise-option').first().click();
    await writeResult(page, { weightKg: 80, reps: 5 });
    await page.waitForFunction(() => !document.querySelector('#compact-entry').hasAttribute('data-saving'));
    const savedDraft = (await read(page)).draft;
    assert.equal(Number(savedDraft.sections.find(section => section.id === 'lower').exercises[0].records[0].reps), 5);
    const completionDialogs = [];
    page.on('dialog', async dialog => { completionDialogs.push(dialog.message()); await dialog.accept(); });
    const lastToast = await page.locator('#toast').textContent();
    await page.locator('#finish').click().catch(async error => {
      const current = (await read(page)).draft;
      throw Error(JSON.stringify({ state: current?.lifecycle?.state, activeBlock: current?.lifecycle?.activeBlock,
        toast: await page.locator('#toast').textContent(), editing: await page.locator('#save-state').textContent() }), { cause: error });
    });
    await page.waitForFunction(previous => !document.querySelector('#history-view').hidden ||
      !document.querySelector('#storage-error').hidden || document.querySelector('#toast').textContent !== previous, lastToast).catch(async error => {
      const state = await page.evaluate(() => ({
        save: document.querySelector('#save-state').textContent,
        toast: document.querySelector('#toast').textContent,
        invalid: [...document.querySelectorAll('#today-view input:invalid')].map(input => input.id),
        timerRecovery: !document.querySelector('#timer-recovery').hidden
      }));
      throw Error(JSON.stringify({ state, completionDialogs, errors }), { cause: error });
    });
    assert.equal(await page.locator('#history-view').isVisible(), true,
      (await page.locator('#toast').textContent()) + ' / ' + (await page.locator('#storage-error').textContent()));
    const current = await read(page);
    assert.equal(current.history.length, 3);
    assert.equal(current.history.find(workout=>!imported.history.some(oldWorkout=>oldWorkout.id===workout.id))
      .sections.find(section=>section.id==='lower').exercises[0].records[0].reps,5);

    await nav(page, 'data');
    const download = page.waitForEvent('download');
    await page.locator('#export').click();
    const exported = await fs.readFile(await (await download).path());
    const verified = JSON.parse(exported);
    assert.equal(verified.storageVersion, 6);
    assert.deepEqual(verified.history, current.history);
    assert.deepEqual(verified.settings.plans, current.plans);
    const target = await create();
    await restore(target.page, exported);
    const restored = await read(target.page);
    assert.equal(await target.page.evaluate(() => Hybrid.db.version()), 6);
    assert.deepEqual(restored.history, verified.history);
    assert.deepEqual(restored.plans, verified.settings.plans);
    assert.deepEqual(restored.references, verified.settings.references);
    assert.deepEqual(restored.draft, verified.settings.draft);
    await target.context.setOffline(true);
    await target.page.reload();
    await target.page.waitForFunction(() => !document.querySelector('#workout-date').disabled);
    await nav(target.page, 'history');
    assert.equal(await target.page.locator('.history-card').count(), 3);
    assert.deepEqual([...errors, ...target.errors], []);
    console.log('PASS: isolated v3 → v5 → v6, history adaptation, W5/W6, atomic failure, stale tab, backup and offline restore.');
  } finally {
    if (browser) await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
