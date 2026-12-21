'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const http = require('node:http');
const path = require('node:path');
const { chromium } = require('playwright');

const root = path.resolve(__dirname, '..');
const mime = { '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.html': 'text/html' };
const server = http.createServer(async (req, res) => {
  const name = new URL(req.url, 'http://localhost').pathname;
  const file = path.resolve(root, '.' + (name === '/' ? '/index.html' : name));
  if (!file.startsWith(root + path.sep)) return res.writeHead(403).end();
  try {
    const data = await fs.readFile(file);
    res.writeHead(200, { 'Content-Type': mime[path.extname(file)] || 'application/octet-stream' }).end(data);
  } catch { res.writeHead(404).end(); }
});

async function main() {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const browser = await chromium.launch({ channel: process.env.HYBRID_BROWSER || 'chrome', headless: true, chromiumSandbox: true });
  try {
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, reducedMotion: 'reduce'
    });
    const page = await context.newPage();
    page.setDefaultTimeout(7500);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.addInitScript(() => {
      const wall = Date.parse('2026-12-04T10:00:00Z');
      window.intervalTime = 0;
      window.intervalWallOffset = 0;
      window.intervalTestHidden = false;
      window.tones = [];
      Date.now = () => wall + intervalTime + intervalWallOffset;
      Object.defineProperty(performance, 'now', { value: () => intervalTime });
      Object.defineProperty(document, 'hidden', { get: () => intervalTestHidden });
      window.AudioContext = class {
        state = 'running';
        get currentTime() { return intervalTime / 1000; }
        resume() { return Promise.resolve(); }
        createGain() {
          return { connect() {}, disconnect() {}, gain: { setValueAtTime() {}, exponentialRampToValueAtTime() {} } };
        }
        createOscillator() {
          return { frequency: {}, connect() {}, disconnect() {},
            start() { tones.push(this.frequency.value); }, stop() {} };
        }
      };
    });
    const url = 'http://127.0.0.1:' + server.address().port;
    const target = id => page.locator('#interval-' + id);
    const text = id => target(id).textContent();
    const ready = () => page.waitForFunction(() => !document.querySelector('#workout-date').disabled &&
      navigator.serviceWorker.controller);
    const waitPhase = value => page.waitForFunction(value =>
      document.querySelector('#interval-phase').textContent === value &&
      !document.querySelector('#today-view').inert, value);
    const advance = ms => page.evaluate(ms => {
      intervalTime += ms;
      document.dispatchEvent(new Event('visibilitychange'));
    }, ms);
    const db = () => page.evaluate(() => Hybrid.db.read());
    const tones = () => page.evaluate(() => window.tones);
    const holdWrite = () => page.evaluate(() => {
      delete window.releaseWrite;
      const draft = Hybrid.db.draft;
      Hybrid.db.draft = async (...args) => {
        Hybrid.db.draft = draft;
        await new Promise(resolve => { window.releaseWrite = resolve; });
        return draft(...args);
      };
    });
    const writing = () => page.waitForFunction(() => typeof window.releaseWrite === 'function');
    const release = () => page.evaluate(() => window.releaseWrite());
    const output = process.env.HYBRID_W43_SCREENSHOT_DIR;
    if (output) await fs.mkdir(output, { recursive: true });
    const shot = async name => {
      if (!output) return;
      await page.evaluate(() => { document.activeElement?.blur(); window.scrollTo(0, 0); });
      await page.screenshot({ path: path.join(output, name + '.png'), animations: 'disabled', scale: 'css' });
    };

    const manual = await browser.newPage({viewport:{width:360,height:800}});
    manual.setDefaultTimeout(7500);
    await manual.goto(url);
    const openSprints = async () => {
      await manual.waitForFunction(()=>!document.querySelector('#workout-date').disabled);
      await manual.locator('.block-tile[data-section=anaerobic]').click();
    };
    await openSprints();
    assert.equal(await manual.locator('#interval-entry-mode').inputValue(),'sprints');
    assert(await manual.locator('#interval-workspace').isHidden());
    assert(await manual.locator('#timer-toggle').isHidden());
    await manual.locator('#sprint-reps').fill('4');
    await manual.locator('#sprint-form button').click();
    await manual.locator('#finish').click();
    await manual.locator('#history-view').waitFor();
    await manual.locator('.history-card > summary').click();
    await manual.getByRole('button',{name:'Редактировать',exact:true}).click();
    if (!await manual.locator('#group-list .log-edit').isVisible()) await openSprints();
    await manual.locator('#group-list .log-edit').click();
    const fields = manual.locator('#record-editor-fields input');
    assert.equal(await fields.count(),1);
    await fields.fill('6');
    await manual.locator('#record-save').click();
    await manual.locator('#finish').click();
    await manual.locator('#history-view').waitFor();
    const saved = await manual.evaluate(async()=> (await Hybrid.db.read()).history[0]);
    assert.equal(saved.intervalRuns,undefined);
    assert.equal(Number(saved.sections.find(s=>s.id==='anaerobic').exercises[0].records[0].reps),6);
    await manual.locator('[data-view=today]').click();
    await openSprints();
    await manual.locator('#interval-entry-mode').selectOption('timer');
    await manual.reload();
    await openSprints();
    assert.equal(await manual.locator('#interval-entry-mode').inputValue(),'timer');
    await manual.close();

    await page.goto(url);
    await ready();
    await page.locator('.block-tile[data-section=anaerobic]').click();
    assert.equal(await target('entry-mode').inputValue(),'sprints');
    await target('entry-mode').selectOption('timer');
    const row = index => target('exercises').locator('fieldset').nth(index);
    await target('mode').selectOption('circular');
    await target('rounds').fill('2');
    await target('transition').fill('3');
    assert.equal(await row(0).locator('select').inputValue(),'interval-run');
    const loadField = row(0).locator('[data-load] input');
    assert.equal(await loadField.inputValue(), '');
    assert(await loadField.isHidden());
    await row(0).locator('[data-field=work] input').fill('4');
    await row(0).locator('[data-field=rest] input').fill('2');
    await target('add').click();
    for (const index of [0,1]) {
      await row(index).locator('[data-field=workSpeedKmh] input').fill('12');
      await row(index).locator('[data-field=restSpeedKmh] input').fill('0');
    }
    assert.equal(await row(1).locator('select').inputValue(),'interval-run');
    assert.equal(await row(1).locator('[data-load] input').isHidden(), true);
    await row(1).locator('[data-field=work] input').fill('4');
    await row(1).locator('[data-field=rest] input').fill('1');
    await shot('00-setup');
    await target('sound').uncheck();
    await target('sound').check();
    // Replay a series from the old catalogue to test saved measurements and recovery.
    assert(await page.evaluate(()=>Hybrid.intervals.command(Hybrid.intervals.read().token,'start',{
      mode:'circular',rounds:2,transitionMs:3000,exercises:[
        {exerciseId:'kb-rotational-swing',workMs:4000,restMs:2000,weightKg:15.5},
        {exerciseId:'burpee',workMs:4000,restMs:1000}
      ]})));
    await waitPhase('Подготовка');
    const initialWork = (await db()).draft.intervalRuns[0].phases.filter(phase => phase.kind === 'work');
    assert.deepEqual(initialWork.map(phase => phase.weightKg), [15.5, undefined, 15.5, undefined]);
    assert.equal(await text('time'), '00:05');
    assert.equal(await text('work-total'), '0 с');
    assert.equal((await db()).draft.sections.find(section => section.id === 'anaerobic').exercises.length, 0);
    await shot('01-prepare');

    await advance(2000);
    await advance(1000);
    await advance(1000);
    assert.deepEqual(await tones(), [760, 760, 760]);
    await advance(1000);
    await waitPhase('Работа');
    assert.deepEqual(await tones(), [760, 760, 760, 660, 990]);
    await shot('02-work');
    await advance(1000);
    await target('toggle').click();
    await waitPhase('Пауза · Работа');
    assert.equal(await text('time'), '00:03');
    await shot('04-paused');
    await advance(6000);
    await target('toggle').click();
    await waitPhase('Работа');
    await advance(1000);
    await advance(1000);
    assert.deepEqual(await tones(), [760, 760, 760, 660, 990, 760, 760, 760]);
    await advance(1000);
    await waitPhase('Восстановление');
    assert.equal(await text('time'), '00:02');
    assert.equal(await text('work-total'), '4 с');
    assert.deepEqual((await tones()).slice(8, 10), [520, 350]);
    await shot('03-rest');

    await advance(1000);
    await holdWrite();
    await page.evaluate(() => {
      intervalTestHidden = true;
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await writing();
    await page.evaluate(() => {
      intervalTestHidden = false;
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await release();
    await waitPhase('Восстановление');
    assert.equal(await text('time'), '00:01', 'a delayed in-phase checkpoint preserves the remaining recovery');
    assert.equal(await text('rest-total'), '1 с');

    await target('measure').locator('summary').click();
    await target('reps').fill('12');
    await target('weight').fill('15.5');
    assert.equal(await text('weight-label'), 'Вес одной гири, кг');
    await advance(1000);
    await waitPhase('Смена упражнения');
    assert.equal(await text('time'), '00:03');
    await advance(3000);
    await waitPhase('Работа');
    assert.equal(await text('exercise'), 'Бёрпи');
    assert.equal(await target('weight').evaluate(input => document.activeElement === input), true);
    assert.equal(await target('target').inputValue(), '1', 'input stays attached to the observed work after a phase change');
    await advance(500);
    await holdWrite();
    await page.evaluate(() => {
      const save = document.querySelector('#interval-measure-save');
      save.click();
      save.click();
    });
    await writing();
    await advance(500);
    assert.equal(await text('time'), '00:03', 'countdown advances while the measurement write is outstanding');
    assert.equal(await page.locator('#today-view').evaluate(node => node.inert), false);
    await advance(1000);
    await advance(1000);
    await advance(1000);
    await page.waitForFunction(() => document.querySelector('#today-view').inert);
    const beforeRestCue = await tones();
    await advance(4500);
    assert.deepEqual(await tones(), beforeRestCue, 'an unpublished phase emits no cue');
    await release();
    await waitPhase('Восстановление');
    await page.waitForFunction(() => document.querySelector('#interval-measure-status').textContent === 'Замер сохранён');
    assert.equal(await text('time'), '00:01');
    assert.equal(await text('work-total'), '8 с');
    assert.deepEqual((await tones()).slice(beforeRestCue.length, beforeRestCue.length + 2), [520, 350]);
    const recorded = (await db()).draft;
    assert.equal(recorded.intervalRuns[0].results.at(-1).durationMs, 4000, 'work survives the delayed measurement write');
    const measurements = recorded.sections.find(section => section.id === 'anaerobic').exercises;
    assert.equal(measurements.length, 1);
    assert.equal(measurements[0].exerciseId, 'kb-rotational-swing');
    assert.equal(measurements[0].records.length, 1);
    assert.equal(measurements[0].records[0].reps, 12);
    assert.equal(measurements[0].records[0].weightKg, 15.5);
    assert.equal(measurements[0].recording.weight, 'implement');
    assert.equal(await page.evaluate(exercise => Hybrid.model.metrics(exercise).volume, measurements[0]), undefined);
    await target('target').selectOption({ label: 'Бёрпи · раунд 1' });
    assert.equal(await target('weight-field').isVisible(), false, 'burpee supports repetitions without a weight field');

    await advance(500);
    await holdWrite();
    await page.evaluate(() => { window.competingTicket = Hybrid.intervals.read().token; });
    await target('toggle').click();
    await writing();
    assert.match(await page.evaluate(() => Hybrid.intervals.command(competingTicket, 'skip').catch(error => error.message)), /устарела/);
    assert.match(await page.evaluate(() => Hybrid.intervals.command(competingTicket, 'skip').catch(error => error.message)), /устарела/);
    const pausedSounds = await tones();
    await advance(4500);
    assert.deepEqual(await tones(), pausedSounds);
    await release();
    await waitPhase('Пауза · Восстановление');
    assert.equal(await text('time'), '00:01');
    await holdWrite();
    await target('toggle').click();
    await writing();
    await advance(4500);
    assert.deepEqual(await tones(), pausedSounds);
    await release();
    await waitPhase('Восстановление');
    assert.equal(await text('time'), '00:01');
    assert.deepEqual(await tones(), pausedSounds);
    await page.reload();
    await ready();
    await waitPhase('Требуется восстановление');
    assert.deepEqual(await tones(), []);
    assert.equal(await text('work-total'), '8 с');
    assert.equal(await text('rest-total'), '3 с');
    await page.locator('#discard-gap').click();
    await waitPhase('Пауза · Восстановление');
    await target('toggle').click();
    await waitPhase('Восстановление');
    assert.deepEqual(await tones(), [], 'restoring the same countdown second does not replay the cue');
    const restPhaseId = (await db()).draft.intervalRuns[0].phaseId;
    await page.evaluate(() => {
      const skip = document.querySelector('#interval-skip');
      skip.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
      skip.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 2 }));
    });
    await waitPhase('Смена упражнения');
    await advance(3000);
    await waitPhase('Работа');
    assert.equal(await text('time'), '00:04');
    const skipped = (await db()).draft.intervalRuns[0];
    assert.equal(skipped.results.find(result => result.phaseId === restPhaseId).status, 'skipped');
    assert.equal(skipped.phases[Number(skipped.phaseId)].kind, 'work');
    await target('finish').click();
    await waitPhase('Серия завершена');
    assert.equal(await text('work-total'), '8 с');
    assert.equal(await text('rest-total'), '3 с');
    assert.equal(await text('transition-total'), '6 с');
    assert.deepEqual((await tones()).slice(-3), [523, 659, 784]);
    await shot('05-finished');

    await target('new').click();
    assert.equal(await loadField.inputValue(), '');
    assert.equal(await target('mode').inputValue(), 'circular');
    assert.equal(await target('rounds').inputValue(), '2');
    assert.equal(await row(1).locator('select').inputValue(), 'interval-run');
    await target('mode').selectOption('sequential');
    await row(0).locator('[data-field=rounds] input').fill('2');
    await row(1).locator('[data-field=rounds] input').fill('1');
    await target('sound').uncheck();
    await holdWrite();
    await target('start').click();
    await writing();
    await advance(6500);
    assert.equal((await db()).draft.intervalRuns.length, 1, 'preparation is unpublished while a new series is saving');
    await release();
    await waitPhase('Подготовка');
    assert.equal(await text('time'), '00:05');
    const second = (await db()).draft.intervalRuns.at(-1);
    assert.deepEqual(second.phases.filter(phase => phase.kind === 'work').map(phase => [phase.exerciseId, phase.round]),
      [['interval-run', 1], ['interval-run', 2], ['interval-run', 1]]);
    assert.deepEqual(second.phases.filter(phase => phase.kind === 'rest').map(phase => phase.durationMs), [2000, 2000]);
    assert.equal(second.phases.find(phase => phase.kind === 'transition').durationMs, 3000);
    const muted = await tones();
    await advance(2000);
    await advance(3000);
    await waitPhase('Работа');
    assert.deepEqual(await tones(), muted);
    for (const width of [320, 390, 768, 1280]) {
      await page.setViewportSize({ width, height: 844 });
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'overflow at ' + width);
    }
    await target('mute').click();
    await advance(4000);
    await waitPhase('Восстановление');
    await holdWrite();
    const beforeWorkCue = await tones();
    await advance(2000);
    await writing();
    await advance(6500);
    assert.deepEqual(await tones(), beforeWorkCue);
    await release();
    await waitPhase('Работа');
    assert.equal(await text('time'), '00:04');
    assert.deepEqual((await tones()).slice(beforeWorkCue.length), [660, 990]);
    await advance(4000);
    await waitPhase('Восстановление');
    await advance(2000);
    await waitPhase('Смена упражнения');
    await advance(3000);
    await waitPhase('Работа');
    await advance(4050);
    await waitPhase('Серия завершена');
    assert.equal(await text('work-total'), '12 с');
    assert.equal(await text('progress-label'),'Завершено раундов · 3 / 3');
    assert.equal(await page.locator('#exercise-total').textContent(),'2 упражнения');
    assert.equal(await text('rest-total'), '4 с');
    assert.equal(await text('transition-total'), '3 с');
    assert.deepEqual((await tones()).slice(-3), [523, 659, 784]);
    const finishedTones = await tones();
    await advance(1000);
    await advance(1000);
    assert.deepEqual(await tones(), finishedTones, 'the natural completion cue is emitted once');
    await page.locator('#finish').click();
    await page.locator('#history-view').waitFor();
    const savedHistory = (await db()).history[0];
    assert.equal(savedHistory.intervalRuns.length, 2);
    assert.match(await page.locator('.history-content').textContent(),/активное время 8 с · завершено раундов 2/);
    assert.equal(await page.evaluate(async()=>Hybrid.simpleStats.frequency((await Hybrid.db.read()).history).get('interval-run').count28),1);
    const openEdit = async () => {
      const card=page.locator('.history-card');
      if(await card.getAttribute('open')===null)await card.locator('summary').first().click();
      await page.locator('#history-view').getByRole('button',{name:'Редактировать',exact:true}).click();
      await page.locator('#interval-edit').waitFor();
      assert.equal(await page.locator('#interval-edit summary').filter({hasText:'Бёрпи'}).count(),1);
      const runs=page.locator('#interval-edit details').filter({hasText:'интервальный бег'});
      assert.equal(await runs.count(),2);
      await runs.first().locator('summary').click();
      const interval=runs.first().locator('fieldset').first();
      return key => interval.locator('[data-interval-edit='+key+']');
    };
    let edit = await openEdit();
    assert.equal(await edit('weight').count(),0);
    assert.equal(await edit('reps').count(),0);
    await edit('workSpeedKmh').fill('18');
    await edit('restSpeedKmh').fill('3.6');
    await edit('restDurationMs').fill('1');
    await edit('durationMs').fill('3');
    await edit('durationMs').blur();
    await edit('status').selectOption('interrupted');
    await page.locator('#interval-edit').getByText('Ручная поправка · 3 с · Прерван').waitFor();
    await shot('11-edit-interval');
    await page.setViewportSize({width:390,height:844});
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await shot('12-edit-interval-mobile');
    await page.locator('#finish').click();
    await page.locator('#history-view').waitFor();
    const corrected = (await db()).history[0];
    const correction = corrected.intervalRuns[1].results[1];
    const { correction: override, ...measured } = correction;
    assert.deepEqual(measured,savedHistory.intervalRuns[1].results[1]);
    assert.deepEqual(override,{durationMs:3000,status:'interrupted'});
    const records = workout => workout.sections.find(section=>section.id==='anaerobic').exercises
      .flatMap(exercise=>exercise.records).filter(record=>record.id.startsWith('interval:'+corrected.intervalRuns[1].id+':1:'));
    assert.equal(records(corrected).length,0);
    assert.equal(corrected.intervalRuns[1].phases[1].weightKg,undefined);
    const estimate=await page.evaluate(w=>[...Hybrid.historyFacts.trainingFacts(w)]
      .find(f=>f.run===w.intervalRuns[1] && f.phase.id==='1').estimate,corrected);
    assert.deepEqual(estimate,{activeMs:3000,restMs:1000,totalMs:4000,workDistanceM:15,restDistanceM:1,distanceM:16,speed:14.4});
    assert.equal(await page.evaluate(()=>Hybrid.db.version()),9);
    const backup=await page.evaluate(async()=>{
      const snapshot=await Hybrid.db.snapshot();
      return Hybrid.fullBackup.parse(Hybrid.fullBackup.serialize(Hybrid.fullBackup.build(snapshot,'2026-12-10T09:00:00Z')));
    });
    assert.deepEqual(backup.history[0].intervalRuns[1].results[1],correction);
    edit = await openEdit();
    assert.equal(await edit('durationMs').inputValue(),'3');
    const legacyRow=page.locator('#interval-edit details').filter({hasText:'Вращательный мах'}).first();
    await legacyRow.locator('summary').click();
    await legacyRow.locator('[data-interval-edit=reps]').first().fill('9');
    await page.locator('#finish').click();
    await page.locator('#history-view').waitFor();
    const repeated=(await db()).history[0];
    assert.equal(records(repeated).length,0);
    assert.deepEqual(repeated.intervalRuns[1].results[1],correction);
    assert.equal(repeated.sections.find(s=>s.id==='anaerobic').exercises[0].records[0].reps,9);
    await page.locator('[data-view=today]').click();
    await page.locator('.block-tile[data-section=anaerobic]').click();
    assert(await page.evaluate(() => Hybrid.intervals.command(Hybrid.intervals.read().token, 'start', {
      mode: 'sequential', exercises: [{ exerciseId: 'pullup', workMs: 2000, restMs: 0, rounds: 1 }]
    })));
    await advance(5000);
    await waitPhase('Работа');
    await advance(2000);
    await waitPhase('Серия завершена');
    await target('measure').locator('summary').click();
    assert.equal(await text('weight-label'), 'Доп. вес, кг');
    await target('reps').fill('6');
    await target('weight').fill('10');
    await target('measure-save').click();
    await page.waitForFunction(() => document.querySelector('#interval-measure-status').textContent === 'Замер сохранён');
    const pullup = (await db()).draft.sections.find(section => section.id === 'anaerobic').exercises[0];
    assert.equal(pullup.records[0].addedWeightKg, 10);
    assert.equal(pullup.records[0].weightKg, undefined);
    assert(await page.evaluate(() => Hybrid.intervals.command(Hybrid.intervals.read().token, 'start', {
      mode: 'sequential', exercises: [{ exerciseId: 'constructor', workMs: 2000, restMs: 0, rounds: 1 }]
    })));
    await waitPhase('Подготовка');
    await advance(5000);
    await waitPhase('Работа');
    assert.equal(await text('exercise'), 'constructor', 'legacy interval labels are rendered as text');
    await advance(2000);
    await waitPhase('Серия завершена');
    assert.equal(await text('work-total'), '2 с');
    assert.equal(await target('measure').isVisible(), false, 'unknown IDs are not promoted to journal exercises');

    const plan = { mode: 'sequential', exercises: [{ exerciseId: 'burpee', workMs: 4000, restMs: 4000, rounds: 2 }] };
    assert(await page.evaluate(plan => Hybrid.intervals.command(Hybrid.intervals.read().token, 'start', plan), plan));
    await advance(5000);
    await waitPhase('Работа');
    await holdWrite();
    const beforeClockChange = await tones();
    await advance(4000);
    await writing();
    await page.evaluate(() => { intervalWallOffset += 15000; });
    await release();
    await waitPhase('Требуется восстановление');
    assert.deepEqual(await tones(), beforeClockChange);
    assert.equal((await db()).draft.intervalRuns.at(-1).openElapsedMs, 0);
    await page.locator('#discard-gap').click();
    await waitPhase('Пауза · Восстановление');
    await target('toggle').click();
    await waitPhase('Восстановление');
    assert.equal(await text('time'), '00:04');

    const beforeFailure = await db();
    const beforeFailedCue = await tones();
    await page.evaluate(() => {
      const put = IDBObjectStore.prototype.put;
      IDBObjectStore.prototype.put = function (value, key) {
        if (this.name === 'settings' && key === 'draft') {
          IDBObjectStore.prototype.put = put;
          throw new DOMException('Synthetic phase write failure', 'QuotaExceededError');
        }
        return put.call(this, value, key);
      };
    });
    await advance(4000);
    await page.locator('#storage-error').waitFor();
    const failed = await db();
    assert.equal(failed.revision, beforeFailure.revision);
    assert.deepEqual(failed.draft, beforeFailure.draft, 'failed phase commit leaves the last durable cursor intact');
    assert.deepEqual(failed.history, beforeFailure.history);
    assert.deepEqual(await tones(), beforeFailedCue);
    await page.reload();
    await ready();
    await waitPhase('Требуется восстановление');
    assert.equal(await text('time'), '00:04');
    assert.deepEqual(await tones(), []);
    assert.deepEqual(errors, []);
    console.log('PASS: W4.3 UI, settings, both modes, audio deduplication, asynchronous measurements, recovery, controls and observed totals.');
  } finally { await browser.close(); }
}

main().catch(error => { console.error(error); process.exitCode = 1; }).finally(() => server.close());
