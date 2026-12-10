'use strict';
const { waitForAsync } = require('./storage-wait.cjs');

const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const http = require('node:http');
const path = require('node:path');
const { chromium } = require('playwright');

const mime = { '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.html': 'text/html' };
const root = path.resolve(__dirname, '..');
const server = http.createServer(async (req, res) => {
  const request = new URL(req.url, 'http://localhost').pathname;
  const file = path.resolve(root, '.' + (request === '/' ? '/index.html' : request));
  try {
    if (!file.startsWith(root + path.sep)) throw Error('Invalid path');
    const body = await fs.readFile(file);
    res.writeHead(200, { 'Content-Type': mime[path.extname(file)] || 'application/octet-stream' });
    res.end(body);
  } catch {
    res.writeHead(404).end();
  }
});

const read = page => page.evaluate(() => Hybrid.db.read());
const ready = page => page.waitForFunction(() => !document.querySelector('#workout-date').disabled);
const readAfter = (page, revision) => waitForAsync(page, async rev => (await Hybrid.db.read()).revision > rev, revision);
const state = (page, value) => waitForAsync(page, async expected =>
  (await Hybrid.db.read()).draft?.lifecycle?.state === expected, value);
const advance = (page, mono, wall = mono) => page.evaluate(([m, w]) => {
  timerClock.mono += m;
  timerClock.wall += w;
  document.dispatchEvent(new Event('visibilitychange'));
}, [mono, wall]);
const openBlock = async (page, block) => {
  if (await page.locator('#back-blocks').isVisible()) await page.locator('#back-blocks').click();
  await page.locator(`#quick-blocks [data-section="${block}"]`).click();
};

async function main() {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const url = 'http://127.0.0.1:' + server.address().port;
  const browser = await chromium.launch({ channel: process.env.HYBRID_BROWSER || 'chrome', headless: true, chromiumSandbox: true });
  const errors = [];
  async function context() {
    const ctx = await browser.newContext({ acceptDownloads: true });
    ctx.setDefaultTimeout(7500);
    await ctx.addInitScript(() => {
      window.timerClock = { mono: 0, wall: Date.parse('2026-12-03T10:00:00Z') };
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
  async function pageAt(ctx) {
    const page = await ctx.newPage();
    await page.goto(url);
    await ready(page);
    return page;
  }
  async function backgroundSuspension() {
    const ctx = await context();
    try {
      const page = await pageAt(ctx);
      await openBlock(page,'lower');
      await page.locator('#timer-toggle').click();
      await state(page,'running');
      const sleep = async (ms, pageEvents = false) => page.evaluate(([ms,pageEvents])=>{
        Object.defineProperty(document,'hidden',{value:true,configurable:true});
        document.dispatchEvent(new Event('visibilitychange'));
        if(pageEvents)window.dispatchEvent(new PageTransitionEvent('pagehide',{persisted:true}));
        timerClock.wall += ms;
        Object.defineProperty(document,'hidden',{value:false,configurable:true});
        if(pageEvents)window.dispatchEvent(new PageTransitionEvent('pageshow',{persisted:true}));
        document.dispatchEvent(new Event('visibilitychange'));
      },[ms,pageEvents]);
      const unlocked = () => page.waitForFunction(() => !document.querySelector('#today-view').inert);
      await advance(page,2000);
      await sleep(60000,true);
      await waitForAsync(page,async()=> (await Hybrid.db.read()).draft?.sectionTiming?.lower?.elapsedSec===62);
      assert.equal(await page.locator('#timer-value').textContent(),'1:02');
      assert.equal(await page.locator('#timer-recovery').isHidden(),true);
      await sleep(3000);
      await waitForAsync(page,async()=> (await Hybrid.db.read()).draft?.sectionTiming?.lower?.elapsedSec===65);
      await page.locator('#timer-toggle').click();
      await waitForAsync(page,async()=> !(await Hybrid.db.read()).draft.lifecycle.activeBlock);
      await sleep(30000);
      assert.equal((await read(page)).draft.sectionTiming.lower.elapsedSec,65);
      await openBlock(page,'anaerobic');
      assert(await page.evaluate(()=>Hybrid.intervals.command(Hybrid.intervals.read().token,'start',{
        mode:'sequential',exercises:[{exerciseId:'burpee',workMs:10000,restMs:5000,rounds:2}]
      })));
      await advance(page,5000);
      await waitForAsync(page,async()=> (await Hybrid.db.read()).draft?.intervalRuns?.[0]?.phaseId==='1');
      await sleep(4000);
      await waitForAsync(page,async()=> (await Hybrid.db.read()).draft?.intervalRuns?.[0]?.openElapsedMs===4000);
      await unlocked();
      await sleep(4500,true);
      await waitForAsync(page,async()=> (await Hybrid.db.read()).draft?.intervalRuns?.[0]?.openElapsedMs===8500);
      await unlocked();
      await sleep(4500,true);
      await waitForAsync(page,async()=> (await Hybrid.db.read()).draft?.intervalRuns?.[0]?.phaseId==='2');
      const afterLock=(await read(page)).draft.intervalRuns[0];
      assert.deepEqual(afterLock.results.map(row=>[row.phaseId,row.status,row.durationMs]),[['0','completed',5000],['1','completed',10000]]);
      assert.equal(afterLock.openElapsedMs,3000);
      await unlocked();
      await sleep(20000,true);
      await waitForAsync(page,async()=> (await Hybrid.db.read()).draft?.intervalRuns?.[0]?.phaseId==='3');
      const saved=(await read(page)).draft.intervalRuns[0];
      assert.deepEqual(saved.results.map(row=>[row.phaseId,row.status,row.durationMs]),[
        ['0','completed',5000],['1','completed',10000],['2','completed',5000]]);
      assert.equal(saved.openElapsedMs,0);
      await page.reload();
      await ready(page);
      await page.locator('#timer-recovery').waitFor();
      assert.deepEqual((await read(page)).draft.intervalRuns[0],saved);
      console.log('PASS: live suspension with frozen monotonic clock, pause, interval evidence, and cold recovery.');
    } finally { await ctx.close(); }
  }
  async function workoutTransformations() {
    const ctx = await context();
    try {
      const page = await pageAt(ctx);
      const entries = await page.evaluate(async () => {
        const completedAt = '2026-12-03T09:00:00.000Z';
        const entries = [false, true].map(confirmed => {
          const id = confirmed ? 'with-result' : 'timers-only';
          const workout = {
            ...Hybrid.model.empty(), schemaVersion: 3, id, completedAt,
            lifecycle: { timerVersion: 1, sessionId: id, state: 'finished', elapsedMs: 125000,
              ...(confirmed ? { elapsedIncomplete: true } : {}) },
            sectionTiming: { anaerobic: { elapsedSec: 30 }, endurance: { elapsedSec: 60 } }
          };
          if (confirmed) workout.sections.find(section => section.id === 'endurance').exercises.push({
            id: 'run', exerciseId: 'treadmill', name: 'Бег', note: '',
            records: [{ id: 'result', distanceM: 200, durationSec: 60 }]
          });
          return Hybrid.model.validate(workout, true);
        });
        await Hybrid.db.import(entries, null, null, null);
        return entries;
      });
      await page.reload();
      await ready(page);
      for (const original of entries) {
        const card = page.locator(`[data-workout="${original.id}"]`);
        await page.locator('[data-view=history]').click();
        if (await card.getAttribute('open') === null) await card.locator('summary').click();
        await card.getByRole('button', { name: 'Редактировать' }).click();
        if (!await page.locator('#workout-note').isVisible()) await page.locator('.session-note summary').click();
        await page.locator('#workout-note').fill('Сохранённая правка');
        await waitForAsync(page, async () => (await Hybrid.db.read()).editing?.workout.note === 'Сохранённая правка');
        await page.reload();
        await ready(page);
        assert.equal(await page.locator('#workout-note').inputValue(), 'Сохранённая правка');
        const conflict = await page.evaluate(async () => {
          const full = Hybrid.fullBackup.build(await Hybrid.db.snapshot(), new Date().toISOString());
          return Hybrid.fullBackup.validateConflict({ ...full, kind: 'conflict', conflicts: [] });
        });
        await page.locator('#finish').click();
        await page.waitForFunction(() => !document.querySelector('#history-view').hidden);
        const edited = { ...original, note: 'Сохранённая правка' };
        assert.deepEqual((await read(page)).history.find(workout => workout.id === original.id), edited);

        await page.locator('[data-view=data]').click();
        await page.locator('#import-file').setInputFiles({
          name: 'editing-v9.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(conflict))
        });
        await page.locator('#import-preview').getByRole('button', { name: 'Восстановить правку истории как черновик' }).click();
        await page.getByText('Черновик восстановлен. Предыдущий сохранён отдельной копией.').waitFor();
        const restored = await read(page);
        const lifecycle = restored.draft.lifecycle;
        assert.ok(lifecycle && lifecycle.sessionId !== original.id);
        assert.deepEqual(lifecycle, { ...original.lifecycle, sessionId: lifecycle.sessionId,
          state: 'paused', checkpointAt: '2026-12-03T10:00:00.000Z' });
        assert.deepEqual(restored.draft.sectionTiming, original.sectionTiming);
        assert.deepEqual(restored.draft.sections, original.sections);
        assert.equal(restored.draft.note, edited.note);
        await page.reload();
        await ready(page);
        await advance(page, 60000);
        assert.deepEqual(await read(page), restored);
        await page.locator('#finish').click();
        await page.waitForFunction(() => !document.querySelector('#history-view').hidden);
        const saved = await read(page);
        assert.equal(saved.draft, undefined);
        assert.deepEqual(saved.history.find(workout => workout.id === original.id), edited);
        const finished = saved.history.find(workout => workout.id === lifecycle.sessionId);
        assert.deepEqual(finished.lifecycle, { ...original.lifecycle, sessionId: lifecycle.sessionId });
        assert.deepEqual(finished.sectionTiming, original.sectionTiming);
        assert.deepEqual(finished.sections, original.sections);
        assert.deepEqual(await page.evaluate(workout => Hybrid.historyFacts.historyFacts(workout).blocks.map(block => block.id), finished),
          original.lifecycle.elapsedIncomplete ? ['endurance'] : []);
        const summary = page.locator(`[data-workout="${finished.id}"] .history-meta`);
        assert.equal(await summary.textContent(), original.lifecycle.elapsedIncomplete
          ? '1 упражнение · Учтённое время 2:05' : '0 упражнений · 2:05');
      }

      const confirmed = page.locator('[data-workout="with-result"]');
      if (await confirmed.getAttribute('open') === null) await confirmed.locator('summary').click();
      await confirmed.getByRole('button', { name: 'Повторить тренировку' }).click();
      await page.getByText('Тренировка скопирована в черновик.').waitFor();
      const checkFresh = async () => {
        const { draft } = await read(page);
        assert.equal(draft.schemaVersion, 2);
        assert.equal(draft.lifecycle, undefined);
        assert.equal(draft.sectionTiming, undefined);
        assert.equal(draft.sections.find(section => section.id === 'endurance').exercises[0].records[0].pending, true);
      };
      await checkFresh();
      await page.locator('#save-template').click();
      await page.locator('#template-name').fill('Повтор E/F');
      await page.locator('#template-form button[type=submit]').click();
      await page.getByText('Шаблон сохранён.').waitFor();
      await page.locator('#start-template').click();
      await page.locator('#templates-dialog').getByRole('button', { name: 'Начать' }).click();
      await page.getByText('Шаблон открыт в новом черновике.').waitFor();
      await checkFresh();
      assert.deepEqual(errors, []);
      console.log('PASS: history edit/reload/save, v9 edit recovery/finish, E/F facts, total and incomplete time, repeat/template resets.');
    } finally {
      await ctx.close();
    }
  }
  try {
    await backgroundSuspension();
    await workoutTransformations();
    if (process.argv.includes('--workout-transformations')) return;
    const ctx = await context();
    const page = await pageAt(ctx);
    const savedInitial = await read(page);
    await openBlock(page, 'skill');
    assert.equal((await read(page)).revision, savedInitial.revision);
    await page.locator('#timer-toggle').click();
    await state(page, 'running');
    const start = await read(page);
    const id = start.draft.lifecycle.sessionId;
    await advance(page, 10000);
    assert.equal(await page.locator('#timer-value').textContent(), '0:10');
    assert.equal((await read(page)).revision, start.revision);

    // Checkpoint at an observed background transition; the same runtime keeps ticking.
    await page.evaluate(() => {
      Object.defineProperty(document, 'hidden', { value: true, configurable: true });
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await readAfter(page, start.revision);
    assert.equal((await read(page)).draft.sectionTiming.skill.elapsedSec, 10);
    await page.evaluate(() => Object.defineProperty(document, 'hidden', { value: false, configurable: true }));
    await advance(page, 4000);
    assert.equal(await page.locator('#timer-value').textContent(), '0:14');
    await openBlock(page, 'lower');
    await page.locator('#timer-toggle').click();
    await waitForAsync(page, async () => (await Hybrid.db.read()).draft.lifecycle.activeBlock === 'lower');
    await advance(page, 6000);
    await openBlock(page, 'skill');
    await page.locator('#timer-toggle').click();
    await waitForAsync(page, async () => (await Hybrid.db.read()).draft.lifecycle.activeBlock === 'skill');
    const beforeCrash = await read(page);
    assert.equal(beforeCrash.draft.lifecycle.elapsedMs, 20000);
    assert.equal(beforeCrash.draft.sectionTiming.skill.elapsedSec, 14);
    assert.equal(beforeCrash.draft.sectionTiming.lower.elapsedSec, 6);
    await page.reload();
    await ready(page);
    await page.locator('#timer-recovery').waitFor();
    assert.equal((await read(page)).revision, beforeCrash.revision);
    await openBlock(page, 'skill');
    assert.equal(await page.locator('#timer-value').textContent(), '0:14');
    assert(await page.locator('#timer-toggle').isDisabled());
    assert(await page.locator('#finish').isDisabled());
    const recoveryField = page.locator('#recovery-duration');
    await recoveryField.fill('86400.0001');
    await page.getByRole('button', { name: 'Подтвердить время' }).click();
    assert.match(await page.locator('#timer-recovery-error').textContent(), /24/);
    await recoveryField.fill('3');
    await page.getByRole('button', { name: 'Подтвердить время' }).click();
    await state(page, 'paused');
    const resolved = await read(page);
    assert.equal(resolved.draft.sectionTiming.skill.elapsedSec, 17);
    assert.equal(resolved.draft.lifecycle.elapsedMs, 23000);
    await page.reload();
    await ready(page);
    assert.equal(await page.locator('#timer-recovery').isVisible(), false);
    await advance(page, 30000);
    await openBlock(page, 'skill');
    assert.equal(await page.locator('#timer-value').textContent(), '0:17');
    await page.locator('#timer-toggle').click();
    await state(page, 'running');
    await advance(page, 5000, 10000);
    assert.equal(await page.locator('#timer-value').textContent(), '0:22');
    await advance(page, 1000, 1001);
    await state(page, 'recoveryRequired');
    assert.equal((await read(page)).draft.sectionTiming.skill.elapsedSec, 17);
    await page.locator('#discard-gap').click();
    await state(page, 'paused');
    assert.equal((await read(page)).draft.lifecycle.elapsedMs, 23000);

    await openBlock(page, 'endurance');
    await page.locator('#timer-toggle').click();
    await state(page, 'running');
    await advance(page, 2000);
    await openBlock(page, 'capacity');
    const beforeRejectedSwitch = await read(page);
    await page.locator('#timer-toggle').click();
    await page.getByText('Сначала поставь текущий блок на паузу.', { exact: true }).waitFor();
    assert.equal((await read(page)).revision, beforeRejectedSwitch.revision);

    // Abort the real IDB history add. Neither history, draft, nor OCC revision may commit.
    await page.evaluate(() => {
      const add = IDBObjectStore.prototype.add;
      IDBObjectStore.prototype.add = function (value) {
        if (this.name !== 'history') return add.call(this, value);
        add.call(this, { id: 'forced-duplicate' });
        return add.call(this, { id: 'forced-duplicate' });
      };
    });
    await page.locator('#finish').click();
    await page.locator('#storage-error').waitFor();
    assert.deepEqual(await read(page), beforeRejectedSwitch);
    await waitForAsync(page, async () => (await Hybrid.db.readConflicts()).length > 0);
    const archived = await page.evaluate(async () => (await Hybrid.db.readConflicts())[0].value);
    assert.equal(archived.settings.draft.lifecycle.sessionId, id);
    assert.equal(archived.kind, 'conflict');
    assert.equal(archived.settings.draft.lifecycle.elapsedMs, 25000);
    assert.equal(archived.settings.draft.sectionTiming.endurance.elapsedSec, 2);
    await page.reload();
    await ready(page);
    await page.locator('#discard-gap').click();
    await state(page, 'paused');

    // Two tabs may hold the same snapshot. Only the transaction owning its revision can finish.
    const stale = await pageAt(ctx);
    await page.locator('#finish').click();
    await page.waitForFunction(() => !document.querySelector('#history-view').hidden);
    await stale.locator('#finish').click();
    await stale.locator('#storage-error').waitFor();
    const finished = await read(page);
    assert.equal(finished.draft, undefined);
    assert.equal(finished.history.length, 1);
    assert.equal(finished.history[0].id, id);
    assert.equal(finished.history[0].lifecycle.elapsedMs, 23000);
    assert.equal(finished.history[0].runningRuns, undefined);
    assert.equal(finished.history[0].intervalRuns, undefined);
    const retried = await page.evaluate(workout => Hybrid.db.finish(workout), finished.history[0]);
    assert.deepEqual(retried, { alreadyFinished: true });
    assert.equal((await read(page)).revision, finished.revision);

    // Recovery archives and final history survive a real full export and restore.
    await waitForAsync(page, async () => (await Hybrid.db.readConflicts()).length === 2);
    await page.locator('[data-view=data]').click();
    const [download] = await Promise.all([page.waitForEvent('download'), page.locator('#export').click()]);
    const backup = JSON.parse(await fs.readFile(await download.path(), 'utf8'));
    assert.equal(backup.conflicts.length, 2);
    const target = await pageAt(await context());
    await target.locator('[data-view=data]').click();
    await target.locator('#import-file').setInputFiles({
      name: 'timed.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(backup))
    });
    await target.locator('#confirm-import').click();
    await target.getByText('Полный снимок восстановлен. Тренировок: 1.').waitFor();
    assert.deepEqual((await read(target)).history, finished.history);

    // A legacy active block preserves already-recorded duration and does not infer a workout total.
    const legacy = await pageAt(await context());
    await legacy.evaluate(async () => {
      const draft = Hybrid.model.empty();
      draft.sectionTiming = { skill: { elapsedSec: 9, startedAt: '2021-01-01T10:00:00Z' } };
      await Hybrid.db.draft(draft);
    });
    await legacy.reload();
    await ready(legacy);
    await openBlock(legacy, 'skill');
    assert.equal(await legacy.locator('#timer-value').textContent(), '0:09');
    await legacy.locator('#discard-gap').click();
    await state(legacy, 'paused');
    assert.equal((await read(legacy)).draft.sectionTiming.skill.elapsedSec, 9);
    assert.equal((await read(legacy)).draft.lifecycle.elapsedIncomplete, true);
    assert.equal(await legacy.locator('#workout-clock').isVisible(), false);

    // A prior E/F duration remains discoverable in history after completing a mixed draft.
    const mixed = await pageAt(await context());
    await mixed.evaluate(async () => {
      const draft = Hybrid.model.empty();
      draft.sectionTiming = { endurance: { elapsedSec: 60 } };
      await Hybrid.db.draft(draft);
    });
    await mixed.reload();
    await ready(mixed);
    await openBlock(mixed, 'skill');
    await mixed.locator('#timer-toggle').click();
    await state(mixed, 'running');
    await advance(mixed, 4000);
    await mixed.locator('#finish').click();
    await mixed.waitForFunction(() => !document.querySelector('#history-view').hidden);
    await mixed.locator('#history-block').selectOption('endurance');
    const card = mixed.locator('.history-card');
    assert.equal(await card.count(), 1);
    assert.equal(await card.locator('.history-spectrum-chip[data-section="endurance"]').count(), 0);
    await card.locator('summary').click();
    assert.match(await card.locator('.history-block[data-section="endurance"] h3').textContent(), /таймер 1:00/);
    const measured = await read(mixed);
    assert.equal(measured.history[0].sectionTiming.endurance.elapsedSec, 60);

    const pausePage = await pageAt(await context());
    await openBlock(pausePage, 'skill');
    await pausePage.locator('#timer-toggle').click();
    await state(pausePage, 'running');
    const beforePause = await read(pausePage);
    await advance(pausePage, 10000);
    await pausePage.evaluate(() => {
      const put = IDBObjectStore.prototype.put;
      IDBObjectStore.prototype.put = function (value, key) {
        if (key === 'draft' || String(key).startsWith('__conflict:')) {
          throw new DOMException('Injected storage failure', 'QuotaExceededError');
        }
        return put.call(this, value, key);
      };
    });
    await pausePage.locator('#timer-toggle').click();
    await pausePage.locator('#storage-error').waitFor();
    assert.deepEqual(await read(pausePage), beforePause);
    const [conflictFile] = await Promise.all([
      pausePage.waitForEvent('download'),
      pausePage.getByRole('button', { name: 'Скачать мои данные' }).click()
    ]);
    const conflictText = await fs.readFile(await conflictFile.path(), 'utf8');
    const conflict = JSON.parse(conflictText);
    assert.equal(conflict.kind, 'conflict');
    assert.equal(conflict.settings.draft.lifecycle.elapsedMs, 10000);
    assert.equal(conflict.settings.draft.lifecycle.activeBlock, undefined);
    assert.equal(conflict.settings.draft.sectionTiming.skill.elapsedSec, 10);
    assert.deepEqual(await pausePage.evaluate(() => Hybrid.db.readConflicts()), []);

    await pausePage.reload();
    await ready(pausePage);
    const kept = await pausePage.evaluate(async () => {
      const state = await Hybrid.db.read();
      const entry = Hybrid.model.validate({
        ...Hybrid.model.empty(), id: 'keep-w22-c3', completedAt: '2026-12-03T08:00:00Z',
        sectionTiming: { lower: { elapsedSec: 20 } }
      }, true);
      await Hybrid.db.import([entry], { ...state.draft, note: 'Актуальный черновик' }, null, null);
      return entry;
    });
    await pausePage.reload();
    await ready(pausePage);
    const beforeRestore = await read(pausePage);
    await pausePage.locator('[data-view=data]').click();
    const upload = (payload, name = 'timer.json') => pausePage.locator('#import-file').setInputFiles({
      name, mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(payload))
    });
    await upload(conflict);
    const preview = pausePage.locator('#import-preview');
    await preview.getByText('Конфликтная копия.', { exact: false }).waitFor();
    assert.equal(await preview.locator('#confirm-import').count(), 0);
    assert.deepEqual(await read(pausePage), beforeRestore);
    // Force the preservation write to fail during recovery. The existing draft must survive.
    await pausePage.evaluate(() => {
      const add = IDBObjectStore.prototype.add;
      IDBObjectStore.prototype.add = function (value, key) {
        if (String(key).startsWith('__conflict:')) throw new DOMException('Archive unavailable', 'QuotaExceededError');
        return add.call(this, value, key);
      };
    });
    await preview.getByRole('button', { name: 'Восстановить черновик из копии' }).click();
    await pausePage.locator('#storage-error').waitFor();
    assert.deepEqual(await read(pausePage), beforeRestore);
    await pausePage.reload();
    await ready(pausePage);
    await pausePage.locator('[data-view=data]').click();
    await upload(conflict);
    await preview.getByRole('button', { name: 'Восстановить черновик из копии' }).click();
    await pausePage.getByText('Черновик восстановлен. Предыдущий сохранён отдельной копией.').waitFor();
    const restored = await read(pausePage);
    assert.deepEqual(restored.history, [kept]);
    assert.deepEqual(restored.draft, conflict.settings.draft);
    assert(await pausePage.evaluate(async () => (await Hybrid.db.readConflicts())
      .some(copy => copy.value.settings?.draft?.note === 'Актуальный черновик')));
    await pausePage.locator('#discard-gap').click();
    await state(pausePage, 'paused');
    const beforeCollision = await read(pausePage);
    const restoredId = beforeCollision.draft.lifecycle.sessionId;
    await pausePage.locator('[data-view=data]').click();

    // All supported old envelopes go through the same conflict guard after normalization.
    for (let schemaVersion = 1; schemaVersion <= 8; schemaVersion++) {
      const entry = schemaVersion === 1 ? {
        id: restoredId, date: kept.date, completedAt: kept.completedAt,
        items: [{ sectionId: 'skill', exerciseId: 'barbell-snatch', name: 'Рывок', sets: '1', reps: '1', weight: '', time: '' }]
      } : { ...kept, id: restoredId };
      await upload({ app: 'hybrid-training', schemaVersion, history: [entry] });
      await preview.getByText(/ID активного черновика/).waitFor();
      assert.equal(await preview.locator('#confirm-import').count(), 0);
    }
    const errorCode = await pausePage.evaluate(async ({kept, restoredId}) => {
      try {
        await Hybrid.db.import([{ ...kept, id: 'must-not-be-added' }, { ...kept, id: restoredId }], null, null, null);
      } catch (error) { return error.code; }
    }, { kept, restoredId });
    assert.equal(errorCode, 'DRAFT_ID_CONFLICT');
    assert.deepEqual(await read(pausePage), beforeCollision);

    await pausePage.reload();
    await ready(pausePage);
    assert.deepEqual(await read(pausePage), beforeCollision);
    await pausePage.locator('#finish').click();
    await pausePage.waitForFunction(() => !document.querySelector('#history-view').hidden);
    const savedAfterCollision = await read(pausePage);
    assert.equal(savedAfterCollision.draft, undefined);
    assert.deepEqual(savedAfterCollision.history.map(workout => workout.id).sort(), [kept.id, restoredId].sort());
    await pausePage.locator('[data-view=data]').click();
    const [exported] = await Promise.all([pausePage.waitForEvent('download'), pausePage.locator('#export').click()]);
    const full = JSON.parse(await fs.readFile(await exported.path(), 'utf8'));
    assert.equal(full.kind, 'full');
    assert.deepEqual(full.history, savedAfterCollision.history);

    // Fail an actual database read and check that later UI actions cannot acquire write permissions.
    await legacy.evaluate(() => {
      const getAll = IDBObjectStore.prototype.getAll;
      IDBObjectStore.prototype.getAll = function (...args) {
        const request = getAll.apply(this, args);
        if (this.name === 'history') this.transaction.abort();
        return request;
      };
    });
    const beforeReadFailure = await legacy.evaluate(() => Hybrid.db.revision());
    await legacy.locator('button[data-view=data]').click();
    await legacy.locator('#export').click();
    await legacy.locator('#storage-error').waitFor();
    assert(await legacy.locator('#workout-date').isDisabled());
    assert.equal(await legacy.evaluate(() => Hybrid.db.revision()), beforeReadFailure);
    assert.deepEqual(errors, []);
    console.log('PASS: clock boundaries, no tick writes, recovery, OCC, atomic abort/retry, v9 backup, legacy, fail-closed read, downloaded conflict recovery and atomic import ID guard.');
  } finally {
    await browser.close();
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; }).finally(() => server.close());
