const {openDetails}=require('./log-ui.cjs');
const { waitForAsync } = require('./storage-wait.cjs');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const http = require('node:http');
const path = require('node:path');
const { chromium } = require('playwright');
const { beginEntry, openRecord, writeResult } = require('./log-ui.cjs');

const root = path.resolve(__dirname, '..');
const mime = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png' };

(async () => {
 const server = http.createServer(async (req, res) => {
  const name = new URL(req.url, 'http://localhost').pathname;
  const file = path.resolve(root, '.' + (name === '/' ? '/index.html' : name));
  if (!file.startsWith(root + path.sep)) return res.writeHead(403).end();
  try {
   const bytes = await fs.readFile(file);
   res.writeHead(200, { 'Content-Type': mime[path.extname(file)] || 'application/octet-stream' }).end(bytes);
  } catch {
   res.writeHead(404).end();
  }
 });
 await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
 let browser;
 try {
  browser = await chromium.launch({ channel: process.env.HYBRID_BROWSER || 'chrome', headless: true, chromiumSandbox: true });
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, reducedMotion: 'reduce' });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const output = process.env.HYBRID_W3_SCREENSHOT_DIR;
  if (output) await fs.mkdir(output, { recursive: true });

  const screenshot = async name => {
   if (!output) return;
   await page.evaluate(() => { document.activeElement?.blur(); window.scrollTo(0, 0); });
   await page.screenshot({ path: path.join(output, name + '.png'), animations: 'disabled', scale: 'css' });
  };
  const ready = () => page.waitForFunction(() => !document.querySelector('#workout-date').disabled);
  const db = () => page.evaluate(() => Hybrid.db.read());
  const open = async block => {
   const prefix = await page.locator('#block-workspace').isVisible() ? '#workspace-blocks' : '#quick-blocks';
   await page.locator(prefix + ' [data-section=' + block + ']').click();
  };
  const add = async (id, name) => {
   await page.locator('#add-exercise').click();
   await page.locator('#exercise-search').fill(name);
   const item = page.locator('[data-exercise-id="' + id + '"] .exercise-option');
   assert.equal(await item.count(), 1);
   await item.click();
  };
  const expectRecords = async (block, id, count) => {
   const result = await waitForAsync(page, async ({block, id, count}) => {
    const { draft } = await Hybrid.db.read();
    const item = draft?.sections.find(s => s.id === block)?.exercises.find(e => e.exerciseId === id);
    const actual = item?.records.filter(Hybrid.model.isActual);
    return actual?.length === count ? actual : false;
   }, {block, id, count});
   return result.jsonValue();
  };
  const settle = () => page.waitForFunction(() => !document.querySelector('#compact-entry').hasAttribute('data-saving'));
  const field = key => page.locator('#compact-entry [data-field=' + key + ']');
  const save = page.locator('#compact-save');
  const holdDraftWrite = (fail = false) => page.evaluate(fail => {
   delete window.releaseW3Write;
   const write = Hybrid.db.draft;
   Hybrid.db.draft = async (...args) => {
    Hybrid.db.draft = write;
    await new Promise(resolve => { window.releaseW3Write = resolve; });
    if (fail) throw new Error('W3 delayed write failure');
    return write(...args);
   };
  }, fail);
  const writePending = () => page.waitForFunction(() => typeof window.releaseW3Write === 'function');
  const releaseWrite = () => page.evaluate(() => window.releaseW3Write());
  await page.goto('http://127.0.0.1:' + server.address().port);
  await ready();
  const muscle = await page.evaluate(async () => {
   const old = Hybrid.model.empty();
   old.date = '2025-01-19';
   old.completedAt = old.date + 'T09:00:00.000Z';
   old.id = 'w3-history';
   const profile = id => Hybrid.recording.defaults[id];
   const add = (block, id, name, values, own = profile(id)) => {
    old.sections.find(s => s.id === block).exercises.push({
     id: 'old-' + id, exerciseId: id, name, note: '', recording: own,
     records: values.map((value, i) => ({ id: 'set-' + i, note: '', ...value }))
    });
   };
   const muscle = Hybrid.muscleUpId;
   add('upper', muscle, 'Выход силой', [{ weightKg: 8, reps: 2 }], profile('deadlift'));
   add('upper', 'pullup', 'Подтягивания', [{ reps: 6, sets: 2, bodyweightMode: 'self' }]);
   add('lower', 'front-squat', 'Фронтальный присед', [{ weightKg: 55, reps: 4, weightBasis: 'total' }, { weightKg: 62.5, reps: 3, weightBasis: 'total' }]);
   add('skill', 'barbell-snatch', 'Рывок штанги', [{ weightKg: 47.5, reps: 2, weightBasis: 'total' }]);
   add('capacity', 'farmer', 'Фермерская прогулка', [{ weightKg: 26, distanceM: 75, weightBasis: 'perImplement' }]);
   await Hybrid.db.import([Hybrid.model.validate(old, true)], undefined, [], []);
   return muscle;
  });
  await page.reload();
  await ready();
  const historical = (await db()).history[0];
  assert.equal(await page.locator('#quick-blocks .block-tile').count(), 6);

  await open('lower');
  await add('front-squat', 'Фронтальный присед');
  await add('trap-bar-deadlift', 'Тяга трэп-грифа');
  assert(await page.locator('#workout-preparation').isVisible());
  assert(!(await save.isVisible()));
  assert.equal((await db()).draft.lifecycle, undefined);
  assert.match(await page.locator('.preparation-result').first().textContent(), /62,5 кг · 3 повт/);
  await screenshot('02-preparation');
  await beginEntry(page);
  await page.locator('#compact-exercise').selectOption({ label: '1. Фронтальный присед' });
  await writeResult(page, { weightKg: 67.5, reps: 4 });
  await expectRecords('lower', 'front-squat', 1);
  await settle();
  assert.equal(await field('weightKg').inputValue(), '67.5');
  await page.locator('#compact-group summary').click();
  await field('sets').fill('0');
  await page.locator('#compact-group summary').click();
  await save.evaluate(button => { button.click(); button.click(); });
  await settle();
  await expectRecords('lower', 'front-squat', 2);
  await writeResult(page, { weightKg: 67.5, reps: 4, sets: 3 });
  assert.equal((await expectRecords('lower', 'front-squat', 3))[2].sets, 3);
  await page.locator('#compact-group summary').click();
  const editor = await openRecord(page);
  await editor.locator('[data-field=reps]').fill('5');
  await editor.locator('#record-save').click();
  await waitForAsync(page, async () => Number((await Hybrid.db.read()).draft.sections[1].exercises[0].records[0].reps) === 5);
  await holdDraftWrite();
  await page.locator('#compact-undo').click();
  await writePending();
  assert(!(await page.locator('#toast').isVisible()));
  await expectRecords('lower', 'front-squat', 3);
  await releaseWrite();
  await expectRecords('lower', 'front-squat', 2);
  await page.getByText('Запись удалена.', { exact: false }).waitFor();
  await page.locator('#toast').waitFor({ state: 'hidden' });
  await screenshot('05-b-strength');
  await page.locator('#back-blocks').click();
  await screenshot('01-overview');

  await open('skill');
  assert.equal((await db()).draft.lifecycle.activeBlock, 'lower');
  await add('barbell-snatch', 'Рывок штанги');
  await add('clean-and-jerk','Взятие и толчок штанги');
  await beginEntry(page);
  assert.equal((await db()).draft.lifecycle.activeBlock, 'skill');
  await page.locator('#compact-exercise').selectOption({ label: '1. Рывок штанги' });
  await writeResult(page, { weightKg: 52.5, reps: 2 });
  await writeResult(page, { weightKg: 52.5, reps: 0 });
  const attempts = await expectRecords('skill', 'barbell-snatch', 2);
  assert.deepEqual(attempts.map(r => Number(r.reps)), [2, 0]);
  assert.match(await page.locator('#attempt-score').textContent(), /1 из 2 · 50%/);
  assert.equal(await field('reps').inputValue(), '2');
  await field('weightKg').fill('57.5');
  assert.match(await page.locator('#attempt-score').textContent(), /пока нет/);
  await field('weightKg').fill('52.5');
  await screenshot('03-a-attempts');

  assert.deepEqual((await db()).history[0], historical);
  await add('explosive-barbell-lift','Взрывные подъёмы штанги');
  await writeResult(page,{weightKg:50,reps:3,sets:2});
  const [bar] = await expectRecords('skill','explosive-barbell-lift',1);
  assert.equal(bar.sets,2);
  assert.equal(bar.weightBasis,'total');
  await settle();
  const barEditor=await openRecord(page,page.locator('[data-record="'+bar.id+'"]'));
  await barEditor.locator('[data-field=weightKg]').fill('');
  await barEditor.locator('#record-save').click();
  assert.match(await barEditor.locator('#record-error').innerText(),/общий вес/);
  await barEditor.locator('[data-field=weightKg]').fill('55');
  await barEditor.locator('[data-field=reps]').fill('4');
  await barEditor.locator('#record-save').click();
  await waitForAsync(page,async()=> (await Hybrid.db.read()).draft.sections[0].exercises
    .find(e=>e.exerciseId===Hybrid.explosiveLiftId).records.some(r=>Number(r.reps)===4&&r.sets===2));
  await add(muscle,'Выходы силой на перекладине');
  await writeResult(page,{reps:4});
  await writeResult(page,{reps:2,addedWeightKg:5});
  const exits = await expectRecords('skill',muscle,2);
  assert.deepEqual(exits.map(r=>[Number(r.reps),r.bodyweightMode]),[[4,'self'],[2,'weighted']]);
  await screenshot('04-a-muscle-up');

  await open('upper');
  await add('pullup', 'Подтягивания');
  await beginEntry(page);
  await writeResult(page, { reps: 7 });
  await writeResult(page, { reps: 6 });
  const pullups = await expectRecords('upper', 'pullup', 2);
  assert(pullups.every(r => r.bodyweightMode === 'self'));
  await screenshot('06-c-bodyweight');

  await open('capacity');
  await add('trap-bar-farmer-carry', 'Фермерская прогулка');
  await beginEntry(page);
  assert.equal(await field('weightKg').inputValue(),'');
  await writeResult(page, { weightKg: 100, distanceM: 40 });
  const farmer = await expectRecords('capacity', 'trap-bar-farmer-carry', 1);
  assert.equal(Number(farmer[0].distanceM), 40);
  assert.equal(farmer[0].weightBasis, 'total');
  assert.match(await page.locator('.log-table').first().textContent(), /100 кг/);
  assert.doesNotMatch(await page.locator('.log-table').last().textContent(), /2 ×/);
  await screenshot('07-d-carry');

  await page.locator('#finish-block').click();
  await waitForAsync(page, async () => !(await Hybrid.db.read()).draft.lifecycle.activeBlock);
  await open('lower');
  await page.locator('#timer-toggle').click();
  await waitForAsync(page, async () => (await Hybrid.db.read()).draft.lifecycle.activeBlock === 'lower');
  assert.equal(await field('weightKg').inputValue(), '67.5');
  for (const width of [320, 390, 1050]) {
   await page.setViewportSize({ width, height: 844 });
   assert(await page.evaluate(() => {
    const entry = document.querySelector('#compact-entry').getBoundingClientRect();
    const primary = document.querySelector('#compact-save').getBoundingClientRect();
    return document.documentElement.scrollWidth <= innerWidth && entry.left >= 0 &&
     entry.right <= innerWidth && primary.height >= 44 && primary.width >= 44;
   }), 'viewport ' + width);
  }
  await page.locator('#finish-block').click();
  await waitForAsync(page, async () => !(await Hybrid.db.read()).draft.lifecycle.activeBlock);
  await page.evaluate(async () => {
   const { draft } = await Hybrid.db.read();
   const squat = draft.sections.find(s => s.id === 'lower').exercises.find(e => e.exerciseId === 'front-squat');
   for (let i = 0; i < 24; i++) squat.records.push({ id: 'long-' + i, weightKg: 63, reps: 4, weightBasis: 'total', note: '' });
   await Hybrid.db.draft(draft);
  });
  await page.setViewportSize({ width: 320, height: 844 });
  await page.reload();
  await ready();
  if (await page.locator('#timer-recovery').isVisible()) await page.locator('#discard-gap').click();
  await open('lower');
  await page.locator('#compact-exercise').selectOption({ label: '1. Фронтальный присед' });
  const last = page.locator('.record-row').last();
  assert.equal(await last.getAttribute('data-record'), 'long-23');
  for (const width of [320, 390]) {
   await page.setViewportSize({ width, height: 844 });
   await page.waitForFunction(() => Number.parseFloat(document.documentElement.style.getPropertyValue('--entry-height')) ===
    Math.ceil(document.querySelector('#compact-entry').getBoundingClientRect().height));
   const clearance = await page.evaluate(() => {
    const scroll = document.scrollingElement;
    scroll.scrollTop = scroll.scrollHeight;
    return document.querySelector('#compact-entry').getBoundingClientRect().top -
     document.querySelector('#clear-draft').getBoundingClientRect().bottom;
   });
   assert(clearance >= 0, 'Панель закрывает действия журнала на ширине ' + width);
   if (output) await page.screenshot({ path: path.join(output, 'long-journal-' + width + '.png'), animations: 'disabled', scale: 'css' });
  }
  await page.setViewportSize({ width: 320, height: 844 });
  await openRecord(page, last);
  assert.equal(await page.locator('#record-editor [data-field=weightKg]').inputValue(), '63');
  await page.locator('#record-close').click();

  await page.locator('[data-view=data]').click();
  await openDetails(page,'#library-settings-panel');
  assert.equal(await page.locator('#profile-exercise option').evaluateAll((opts,id)=>opts.some(o=>o.value===id),muscle),true);
  await page.locator('#profile-exercise').selectOption('trap-bar-farmer-carry');
  assert(await page.getByText('Укажи суммарный вес всех переносимых снарядов.', { exact: true }).isVisible());
  assert.equal(await page.locator('#profile-form #recording-type').count(), 0);
  await page.locator('[data-view=today]').click();
  if (!await page.locator('#block-workspace').isVisible()) await open('lower');
  await writeResult(page, { weightKg: 64, reps: 4 });
  await expectRecords('lower', 'front-squat', 27);
  await settle();
  await field('weightKg').fill('69');
  const unexpectedDialogs = [];
  const dismiss = async dialog => {
   unexpectedDialogs.push(dialog.message());
   await dialog.dismiss();
  };
  page.on('dialog', dismiss);
  await page.locator('#finish').click();
  await page.waitForFunction(() => !document.querySelector('#today-view').hidden);
  assert.match(unexpectedDialogs.shift(), /незаписанные значения/);
  await field('weightKg').fill('64');
  await page.locator('#finish').click();
  await page.locator('#history-view').waitFor();
  assert.deepEqual(unexpectedDialogs, []);
  const newest = page.locator('.history-card').first();
  await newest.locator('summary').click();
  await newest.getByRole('button', { name: 'Повторить тренировку', exact: true }).click();
  await page.locator('#today-view').waitFor();
  await open('lower');
  await page.locator('#compact-exercise').waitFor({ state: 'hidden' });
  const planned = page.locator('.planned-record').first();
  await openRecord(page, planned);
  assert(await page.locator('#record-confirm').isDisabled());
  await page.locator('#record-close').click();
  await page.locator('.exercise-title .exercise-settings > summary').first().click();
  assert(await page.getByRole('button', { name: 'Копировать', exact: true }).isDisabled());
  assert.equal((await db()).draft.lifecycle, undefined);
  page.off('dialog', dismiss);

  await page.evaluate(async () => {
   const draft = Hybrid.model.empty();
   const block = draft.sections.find(s => s.id === 'lower');
   const squat = { id: 'squat', exerciseId: 'front-squat', name: 'Фронтальный присед', note: '',
    recording: Hybrid.recording.defaults['front-squat'],
    records: [{ id: 'actual', weightKg: 60.125, reps: 4, weightBasis: 'total', note: '' }] };
   const planned = { ...squat, id: 'planned', groupId: 'planned-complex',
    records: [{ ...squat.records[0], id: 'planned-round', pending: true, circuitRound: 1 }] };
   const alternate = { ...squat, id: 'alternate',
    records: [{ ...squat.records[0], id: 'alternate-record', weightKg: 40 }] };
   block.exercises.push(squat, alternate, planned);
   draft.groups.push({ id: planned.groupId, name: 'Плановый комплекс', sectionId: 'lower',
    note: '', entryMode: 'rounds', order: [planned.id] });
   draft.order.push('e:' + squat.id, 'e:' + alternate.id, 'g:' + planned.groupId);
   await Hybrid.db.draft(draft);
  });
  await page.reload();
  await ready();
  await open('lower');
  const confirmRound = page.getByRole('button', { name: 'Круг выполнен', exact: true });
  const round = async () => (await db()).draft.sections.find(s => s.id === 'lower')
   .exercises.find(e => e.id === 'planned').records[0];
  assert(await confirmRound.isDisabled());
  await confirmRound.evaluate(button => button.onclick());
  assert((await round()).pending);
  assert.equal((await db()).draft.lifecycle, undefined);
  await screenshot('planned-round-before-start');
  await page.getByLabel('Настройки таймера').click();
  await page.locator('#manual-time').fill('0:30');
  await page.locator('#manual-time').blur();
  await waitForAsync(page, async () => (await Hybrid.db.read()).draft.sectionTiming.lower?.elapsedSec === 30);
  assert(await confirmRound.isDisabled());
  assert.equal((await db()).draft.lifecycle, undefined);
  await beginEntry(page);
  await confirmRound.click();
  await waitForAsync(page, async () => !(await Hybrid.db.read()).draft.sections.find(s => s.id === 'lower')
   .exercises.find(e => e.id === 'planned').records[0].pending);

  await page.locator('#compact-exercise').selectOption('squat');
  assert.equal(await field('weightKg').inputValue(), '60.125');
  assert.match(await page.locator('.record-row[data-record=actual]').innerText(), /60,125/);
  await holdDraftWrite();
  await field('weightKg').fill('70');
  await save.click();
  await writePending();
  await field('weightKg').fill('60.125');
  await releaseWrite();
  await settle();
  assert.equal(await field('weightKg').inputValue(), '60.125');
  const weights = async () => (await db()).draft.sections.find(s => s.id === 'lower')
   .exercises.find(e => e.id === 'squat').records.map(r => Number(r.weightKg));
  assert.deepEqual(await weights(), [60.125, 70]);

  await holdDraftWrite();
  await openRecord(page, page.locator('.record-row[data-record=actual]'));
  await page.locator('#record-delete').click();
  await writePending();
  assert.equal(await page.getByText('Запись удалена.', { exact: false }).isVisible(), false);
  assert.deepEqual(await weights(), [60.125, 70]);
  await releaseWrite();
  await page.getByText('Запись удалена.', { exact: false }).waitFor();
  assert.deepEqual(await weights(), [70]);
  assert.equal(await field('weightKg').inputValue(), '60.125');
  await writeResult(page, { weightKg: 80, reps: 4 });
  await settle();
  const selectExercise = id => page.locator('#compact-exercise').selectOption(id);
  const reopenSquat = async () => {
   await page.reload();
   await ready();
   if (await page.locator('#timer-recovery').isVisible()) await page.locator('#discard-gap').click();
   await open('lower');
   await selectExercise('squat');
  };
  await reopenSquat();
  assert.equal(await field('weightKg').inputValue(), '80');
  const squatRows = page.locator('[data-item="squat"] .record-row');
  const deletedRow = page.locator('.record-row[data-record="' + await squatRows.last().getAttribute('data-record') + '"]');
  await holdDraftWrite();
  await openRecord(page, deletedRow);
  await page.locator('#record-delete').click();
  await writePending();
  await field('weightKg').fill('90');
  await field('weightKg').fill('80');
  await selectExercise('alternate');
  assert.equal(await field('weightKg').inputValue(), '40');
  const editorForm = await openRecord(page, page.locator('.record-row[data-record=alternate-record]'));
  await editorForm.locator('[data-field=weightKg]').fill('42');
  await page.locator('#record-save').click();
  await field('weightKg').fill('43');
  await releaseWrite();
  await page.getByText('Запись удалена.', { exact: false }).waitFor();
  await waitForAsync(page, async () => (await Hybrid.db.read()).draft.sections.find(s => s.id === 'lower')
   .exercises.find(e => e.id === 'alternate').records[0].weightKg == 42);
  assert.equal(await page.locator('#compact-exercise').inputValue(), 'alternate');
  assert.equal(await field('weightKg').inputValue(), '43');
  assert.deepEqual(await weights(), [70]);
  await selectExercise('squat');
  assert.equal(await field('weightKg').inputValue(), '80');

  await page.locator('#toast .undo-button').click();
  await page.getByText('Запись восстановлена.', { exact: true }).waitFor();
  await reopenSquat();
  await holdDraftWrite();
  await openRecord(page, squatRows.last());
  await page.locator('#record-delete').click();
  await writePending();
  assert.equal(await field('weightKg').inputValue(), '80');
  await releaseWrite();
  await page.getByText('Запись удалена.', { exact: false }).waitFor();
  assert.deepEqual(await weights(), [70]);
  assert.equal(await field('weightKg').inputValue(), '70');

  await holdDraftWrite();
  await field('weightKg').fill('75');
  await save.click();
  await writePending();
  await field('weightKg').fill('76');
  await releaseWrite();
  await settle();
  assert.deepEqual(await weights(), [70, 75]);
  assert.equal(await field('weightKg').inputValue(), '76');

  await reopenSquat();
  await holdDraftWrite(true);
  await openRecord(page, squatRows.last());
  await page.locator('#record-delete').click();
  await writePending();
  await field('weightKg').fill('77');
  await field('weightKg').fill('75');
  await releaseWrite();
  await page.locator('#storage-error').getByText(/W3 delayed write failure/).waitFor();
  assert.equal(await page.getByText('Запись удалена.', { exact: false }).isVisible(), false);
  assert.equal(await field('weightKg').inputValue(), '75');
  assert.deepEqual(await weights(), [70, 75]);
  assert.deepEqual(errors, []);
  console.log('PASS: W3 preparation and planned round guard, W2 clocks, attempts, stable IDs, grouped/repeated/edited/undone sets, carry units, decimal precision, delayed writes and long mobile journal.');
 } finally {
  if (browser) await browser.close();
  server.close();
 }
})().catch(error => { console.error(error); process.exitCode = 1; });
