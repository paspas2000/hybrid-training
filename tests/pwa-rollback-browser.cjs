'use strict';
const {openDetails}=require('./log-ui.cjs');

const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const { readFileSync } = require('node:fs');
const http = require('node:http');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const baseline = '7e395c1';
const workerPath = 'service-worker.js';
const versionPattern = /const VERSION = '([^']+)';/;
const mime = {
  '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css',
  '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png'
};

function readShell(read) {
  const worker = read(workerPath).toString();
  const version = worker.match(versionPattern)[1];
  const assets = [...worker.match(/const SHELL = \[([^\]]+)\];/)[1].matchAll(/'([^']+)'/g)]
    .map(match => match[1]);
  const files = new Map(assets.map(asset => [asset, read(asset === './' ? 'index.html' : asset.slice(2))]));
  const html = files.get('./index.html').toString();
  const manifest = JSON.parse(files.get('./manifest.json'));
  const scripts = [...html.matchAll(/<script\s+src="([^"]+)"/g)].map(match => match[1]);
  const dependencies = [...scripts, ...[...html.matchAll(/<link\b[^>]*\bhref="(\.\/[^"]+)"/g)]
    .map(match => match[1]), ...manifest.icons.map(icon => icon.src)];
  for (const dependency of dependencies) assert(files.has(dependency), 'Missing from SHELL: ' + dependency);
  assert.equal(assets.length, files.size, 'Duplicate SHELL entries');
  return { version, worker, files, scripts };
}

function fixtures() {
  const a = readShell(file => execFileSync('git', ['show', baseline + ':' + file], { cwd: root }));
  const b = readShell(file => readFileSync(path.join(root, file)));
  const rollbackVersion = a.version + '-rollback-test';
  assert.equal(new Set([a.version, b.version, rollbackVersion]).size, 3, 'Each deployment needs its own cache');
  const backupModule = './backup.js';
  assert.equal(a.files.has(backupModule), false);
  assert(b.files.has(backupModule));
  assert(b.scripts.indexOf(backupModule) < b.scripts.indexOf('./app.js'));
  const statsModule = './stats-view.js';
  assert.equal(a.files.has(statsModule), false);
  assert(b.files.has(statsModule));
  const factsIndex = b.scripts.indexOf('./history-facts.js');
  assert(factsIndex >= 0);
  assert(b.scripts.indexOf(statsModule) > factsIndex);
  assert(b.scripts.indexOf(statsModule) < b.scripts.indexOf('./app.js'));
  return [a, b, {
    ...a, version: rollbackVersion,
    worker: a.worker.replace(versionPattern, "const VERSION = '" + rollbackVersion + "';")
  }];
}

function digests(shell, origin) {
  return [...shell.files].map(([asset, bytes]) => [
    new URL(asset, origin).href, createHash('sha256').update(bytes).digest('hex')
  ]).sort();
}

async function assertCache(page, origin, shell) {
  const prefix = 'hybrid-training:' + origin + ':';
  const name = prefix + shell.version;
  await page.waitForFunction(({ prefix, name }) => caches.keys().then(keys => {
    const appKeys = keys.filter(key => key.startsWith(prefix));
    return appKeys.length === 1 && appKeys[0] === name;
  }), { prefix, name });
  const expected = digests(shell, origin);
  const cached = await page.evaluate(async name => {
    const cache = await caches.open(name);
    return Promise.all((await cache.keys()).map(async request => {
      const response = await cache.match(request);
      const sha = await crypto.subtle.digest('SHA-256', await response.arrayBuffer());
      return [request.url, Array.from(new Uint8Array(sha), byte => byte.toString(16).padStart(2, '0')).join('')];
    }));
  }, name);
  assert.deepEqual(cached.sort(), expected, shell.version + ' cached bytes');
}

async function assertOffline(context, page, origin, shell, expected) {
  await context.setOffline(true);
  await page.reload();
  await page.waitForFunction(() => navigator.serviceWorker.controller && !document.querySelector('#workout-date').disabled);
  assert.equal(await page.locator('#workout-note').inputValue(), expected.draft.note);
  const state = await page.evaluate(async () => ({
    data: await Hybrid.db.read(),
    hasBackup: typeof Hybrid.backup?.planImport === 'function',
    hasHistoryView: typeof Hybrid.historyView?.create === 'function',
    hasStatsView: typeof Hybrid.statsView?.create === 'function',
    version: await new Promise((resolve, reject) => {
      const request = indexedDB.open('hybrid-training:/');
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const db = request.result;
        const version = db.version;
        db.close();
        resolve(version);
      };
    })
  }));
  assert.equal(state.version, 2);
  assert.deepEqual(state.data, expected);
  assert.equal(state.hasBackup, shell.files.has('./backup.js'));
  assert.equal(state.hasHistoryView, shell.files.has('./history-view.js'));
  assert.equal(state.hasStatsView, shell.files.has('./stats-view.js'));
  await page.locator('[data-view=history]').click();
  await page.locator('.history-card[data-workout="shell-history"]').waitFor({ state: 'visible' });
  await page.locator('[data-view=stats]').click();
  if (await page.locator('#stats-week-panel').count()) {
    await openDetails(page,'#stats-exercises-panel');
    await page.locator('[data-lab-block=upper]').click();
  }
  await page.locator('#stats-exercise').selectOption('pullup');
  if (!await page.locator('#stats-week-panel').count()) {
    await page.locator('#stats-view .chart-settings summary').click();
    await page.locator('#exercise-period').selectOption('all');
  } else {
    await page.locator('[data-lab-period=year]').click();
    await page.locator('#stats-metric').selectOption('reps');
  }
  await page.locator('#stats-graph .chart-point').waitFor({ state: 'visible' });
  const assets = digests(shell, origin);
  const loaded = await page.evaluate(async urls => Promise.all(urls.map(async url => {
    const response = await fetch(url);
    if (!response.ok) throw new Error('Offline asset unavailable: ' + url);
    const sha = await crypto.subtle.digest('SHA-256', await response.arrayBuffer());
    return [url, Array.from(new Uint8Array(sha), byte => byte.toString(16).padStart(2, '0')).join('')];
  })), assets.map(([url]) => url));
  assert.deepEqual(loaded, assets, shell.version + ' served offline bytes');
  await context.setOffline(false);
}

async function main() {
  const [a, b, rollback] = fixtures();
  if (process.argv.includes('--fixtures-only')) {
    console.log('PASS: A, B and rollback shell fixtures, dependencies and versions.');
    return;
  }
  const { chromium } = require('playwright');
  let deployed = a;
  const server = http.createServer((request, response) => {
    const pathname = new URL(request.url, 'http://localhost').pathname;
    const worker = pathname === '/' + workerPath;
    const bytes = worker ? deployed.worker : deployed.files.get('.' + pathname);
    if (bytes === undefined) { response.writeHead(404).end(); return; }
    response.writeHead(200, {
      'Content-Type': mime[path.extname(pathname === '/' ? 'index.html' : pathname)],
      'Cache-Control': 'no-store'
    }).end(bytes);
  });
  let browser;
  try {
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', resolve);
    });
    const origin = 'http://127.0.0.1:' + server.address().port + '/';
    browser = await chromium.launch({ channel: process.env.HYBRID_BROWSER || 'chrome', headless: true, chromiumSandbox: true });
    const context = await browser.newContext();
    context.setDefaultTimeout(8000);
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(origin);
    await page.waitForFunction(() => navigator.serviceWorker.controller && !document.querySelector('#workout-date').disabled);
    const expected = await page.evaluate(async () => {
      const { model, db } = Hybrid;
      const draft = { ...model.empty(), note: 'Черновик для проверки отката' };
      const workout = {
        ...model.empty(), id: 'shell-history', date: '2026-11-01',
        completedAt: '2026-11-01T12:00:00.000Z', note: 'История для проверки отката'
      };
      workout.sections.find(section => section.id === 'upper').exercises.push({
        id: 'shell-exercise', exerciseId: 'pullup', name: 'Подтягивания', note: '',
        records: [{ id: 'shell-record', reps: 5 }]
      });
      const history = model.validate(workout, true);
      await db.import([history], draft, [], []);
      return db.read();
    });
    assert.equal(expected.history.length, 1);
    assert.equal(expected.revision, 1);
    await assertCache(page, origin, a);
    await assertOffline(context, page, origin, a, expected);

    for (const next of [b, rollback]) {
      deployed = next;
      await page.evaluate(async () => (await navigator.serviceWorker.getRegistration()).update());
      await page.locator('#update-banner').waitFor({ state: 'visible' });
      // Isolate shell activation from the update button's independent draft save.
      // The update-button flow is covered in simple-update-browser.cjs.
      await page.evaluate(async () => {
        const registration = await navigator.serviceWorker.getRegistration();
        window.previousController = navigator.serviceWorker.controller;
        registration.waiting.postMessage({ type: 'SKIP_WAITING' });
      });
      await page.waitForFunction(() => {
        const controller = navigator.serviceWorker.controller;
        return controller !== window.previousController && controller?.state === 'activated';
      });
      await assertCache(page, origin, next);
      await assertOffline(context, page, origin, next, expected);
    }
    assert.deepEqual(errors, []);
    console.log('PASS: same-origin A → B → A rollback, matching online cache and offline shell, IndexedDB v2 data and revision preserved.');
  } finally {
    if (browser) await browser.close();
    if (server.listening) await new Promise(resolve => server.close(resolve));
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
