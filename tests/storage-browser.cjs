'use strict';
const {openDetails}=require('./log-ui.cjs');

const { chromium } = require('playwright');
const { waitForStored } = require('./storage-wait.cjs');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs/promises');
const path = require('node:path');

const origin = 'https://hybrid.test';
const root = path.resolve(__dirname, '..');
const mime = {
  '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css',
  '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png'
};

async function setup(context, baseline = false) {
  await context.route(origin + '/**', async route => {
    const pathname = decodeURIComponent(new URL(route.request().url()).pathname);
    if (pathname === '/fixture-blank') {
      await route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>Storage fixture</title>' });
      return;
    }
    const file = path.resolve(root, '.' + (pathname === '/' ? '/index.html' : pathname));
    if (!file.startsWith(root + path.sep)) {
      await route.fulfill({ status: 403 });
      return;
    }
    if (!(await fs.stat(file).catch(() => null))?.isFile()) {
      await route.fulfill({ status: 404 });
      return;
    }
    if (baseline) {
      const body = execFileSync('git', ['show', '292f536:' + path.relative(root, file).split(path.sep).join('/')], { cwd: root });
      await route.fulfill({ body, contentType: mime[path.extname(file)] || 'application/octet-stream' });
      return;
    }
    await route.fulfill({ path: file, contentType: mime[path.extname(file)] || 'application/octet-stream' });
  });
}

const read = page => page.evaluate(() => Hybrid.db.read());
const copies = page => page.evaluate(() => Hybrid.db.readConflicts());
const nav = (page, view) => page.locator('[data-view=' + view + ']').click();
const ready = page => page.waitForFunction(() => !document.querySelector('#workout-date').disabled);
const hiddenError = page => page.locator('#storage-error').waitFor({ state: 'hidden' });
const waitDraft = (page, note) => waitForStored(page, ['draft', 'note'], note);

async function expectStorageError(page, message) {
  const notice = page.locator('#storage-error');
  await notice.waitFor({ state: 'visible' });
  assert.match(await notice.textContent(), message);
}

async function openApp(page) {
  await page.goto(origin);
  await ready(page);
}

async function noteField(page) {
  const details = page.locator('.session-note');
  if (!(await details.evaluate(node => node.open))) await details.locator('summary').click();
  return page.locator('#workout-note');
}

async function downloadJSON(page, button) {
  const [download] = await Promise.all([page.waitForEvent('download'), button.click()]);
  const chunks = [];
  for await (const chunk of await download.createReadStream()) chunks.push(chunk);
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

async function preview(page, backup) {
  await page.locator('#import-file').setInputFiles({
    name: 'synthetic.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(backup))
  });
  await page.locator('#import-preview').waitFor({ state: 'visible' });
}

async function importBackup(page, backup) {
  await preview(page, backup);
  await page.locator('#confirm-import').click();
  await page.locator('#import-preview').waitFor({ state: 'hidden' });
  await ready(page);
}

async function seedWorkout(page, id) {
  return page.evaluate(id => {
    const workout = Hybrid.model.empty();
    workout.date = '2026-11-01';
    workout.note = id;
    workout.sections.find(section => section.id === 'upper').exercises.push({
      id: id + '-exercise', exerciseId: 'pullup', name: 'Подтягивания', note: '',
      records: [{ id: id + '-record', reps: 5 }]
    });
    return Hybrid.model.validate({ ...workout, id, completedAt: '2026-11-01T12:00:00.000Z' }, true);
  }, id);
}

async function versionLifecycle(context) {
  const old = await context.newPage(), app = await context.newPage();
  await old.goto(origin + '/fixture-blank');
  await old.evaluate(() => new Promise((resolve, reject) => {
    const request = indexedDB.open('hybrid-training:/', 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore('history', { keyPath: 'id' });
      request.result.createObjectStore('settings').put('2026-11-01T13:00:00.000Z', 'backup');
    };
    request.onerror = () => reject(request.error);
    request.onsuccess = () => { window.oldDb = request.result; resolve(); };
  }));
  await app.goto(origin);
  await expectStorageError(app, /закрой другие вкладки дневника/);
  assert.equal(await app.locator('#workout-date').isDisabled(), true);
  assert.equal(await old.evaluate(() => oldDb.version), 1);
  await old.evaluate(() => oldDb.close());
  await app.reload();
  await ready(app);
  assert.equal((await read(app)).backup, '2026-11-01T13:00:00.000Z');
  assert.equal(await old.evaluate(() => new Promise((resolve, reject) => {
    const request = indexedDB.open('hybrid-training:/', 1);
    request.onerror = () => resolve(request.error.name);
    request.onsuccess = () => { request.result.close(); reject(new Error('Old version opened')); };
  })), 'VersionError');

  await (await noteField(app)).fill('До смены версии');
  await waitDraft(app, 'До смены версии');
  await old.evaluate(() => new Promise((resolve, reject) => {
    const request = indexedDB.open('hybrid-training:/', 3);
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error('The v2 application held the connection open'));
    request.onsuccess = () => { request.result.close(); resolve(); };
  }));
  await expectStorageError(app, /Хранилище обновлено в другой вкладке/);
  const backup = await downloadJSON(app, app.getByRole('button', { name: 'Скачать мои данные' }));
  assert.equal(backup.draft.note, 'До смены версии');
  await app.reload();
  await expectStorageError(app, /Не удалось открыть данные/);
  assert.equal(await app.locator('#workout-date').isDisabled(), true);
}

async function startupMigration(context) {
  const fixture = await context.newPage();
  await fixture.goto(origin + '/fixture-blank');
  const legacyWorkout = (id, note, sets) => ({
    schemaVersion: 1, date: '2026-11-01', note,
    items: [{ id, sectionId: 'strength', exerciseId: 'squat', name: 'Приседания',
      weight: '80', reps: '5', sets, time: '', note: '' }]
  });
  const history = [{
    ...legacyWorkout('history-exercise', 'Старая история', '2'),
    id: 'legacy-workout', completedAt: '2026-11-01T12:00:00.000Z'
  }];
  const draft = legacyWorkout('draft-exercise', 'Старый черновик', '1');
  // Keep the migration revision independent of lazy catalog creation during the first render.
  const catalog = [{
    id: draft.items[0].exerciseId, name: draft.items[0].name,
    fields: ['weightKg', 'reps'], distanceUnit: 'm', volumeEnabled: false
  }];
  await fixture.evaluate(({ history, draft, catalog }) => new Promise((resolve, reject) => {
    const request = indexedDB.open('hybrid-training:/', 1);
    request.onerror = () => reject(request.error);
    request.onupgradeneeded = () => {
      request.result.createObjectStore('history', { keyPath: 'id' }).add(history[0]);
      const settings = request.result.createObjectStore('settings');
      settings.put(draft, 'draft');
      settings.put(catalog, 'catalog');
    };
    request.onsuccess = () => { request.result.close(); resolve(); };
  }), { history, draft, catalog });

  const failed = await context.newPage();
  await failed.addInitScript(() => {
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (value, key) {
      if (this.name === 'settings' && key === '__revision') {
        throw new DOMException('Synthetic migration revision failure', 'QuotaExceededError');
      }
      return put.apply(this, arguments);
    };
  });
  await failed.goto(origin);
  await expectStorageError(failed, /Synthetic migration revision failure/);
  const aborted = await read(failed);
  assert.deepEqual(aborted.history, history);
  assert.deepEqual(aborted.draft, draft);
  assert.deepEqual(aborted.catalog, catalog);
  assert.equal(aborted.revision, 0);
  assert.equal(aborted.legacySnapshot, undefined);
  await failed.close();

  const app = await context.newPage();
  await openApp(app);
  await hiddenError(app);
  const migrated = await read(app);
  const version = await fixture.evaluate(() => new Promise((resolve, reject) => {
    const request = indexedDB.open('hybrid-training:/');
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const { version } = request.result;
      request.result.close();
      resolve(version);
    };
  }));
  assert.equal(version, 2);
  assert.equal(migrated.revision, 1);
  assert.deepEqual(migrated.catalog, catalog);
  assert.equal(migrated.history.length, 1);
  assert.equal(migrated.history[0].id, history[0].id);
  assert.equal(migrated.history[0].completedAt, history[0].completedAt);
  assert(Number.isFinite(Date.parse(migrated.legacySnapshot.migratedAt)));
  assert.deepEqual(migrated.legacySnapshot.history, history);
  assert.deepEqual(migrated.legacySnapshot.draft, draft);
  for (const [workout, original, sets] of [
    [migrated.history[0], history[0], 2], [migrated.draft, draft, 1]
  ]) {
    assert.equal(workout.schemaVersion, 2);
    assert.equal(workout.legacyLayout, 'four');
    assert.equal(workout.date, original.date);
    assert.equal(workout.note, original.note);
    const exercises = workout.sections.flatMap(section => section.exercises);
    assert.equal(exercises.length, 1);
    const [exercise] = exercises;
    assert.equal(exercise.id, original.items[0].id);
    assert.equal(exercise.exerciseId, original.items[0].exerciseId);
    assert.deepEqual(exercise.records.map(record => [record.id, record.weightKg, record.reps]),
      Array.from({ length: sets }, (_, i) => [exercise.id + ':record:' + (i + 1), 80, 5]));
  }
  await app.reload();
  await ready(app);
  await hiddenError(app);
  assert.deepEqual(await read(app), migrated);
}

async function repeatedRecovery(context) {
  const a = await context.newPage(), b = await context.newPage();
  await openApp(a);
  await openApp(b);
  b.on('dialog', dialog => dialog.accept());

  const field = await noteField(a);
  await a.evaluate(() => {
    const save = Hybrid.db.draft;
    Hybrid.db.draft = async draft => {
      if (draft.note === 'Третья правка') {
        Hybrid.db.draft = save;
        await new Promise(resolve => { window.releaseThirdDraft = resolve; });
      }
      return save(draft);
    };
  });
  await field.evaluate(input => {
    for (const note of ['Первая правка', 'Вторая правка', 'Третья правка']) {
      input.value = note;
      input.dispatchEvent(new Event('input', { bubbles: true }));
    }
  });
  await a.waitForFunction(() => typeof window.releaseThirdDraft === 'function');
  const parked = await read(a);
  assert.equal(parked.revision, 2);
  assert.equal(parked.draft.note, 'Вторая правка');
  await a.evaluate(() => {
    const read = Hybrid.db.read;
    Hybrid.db.read = async () => {
      const state = await read();
      if (state.revision === 2) window.observedIntermediateDraft = true;
      return state;
    };
  });
  let settled = false;
  const savedThird = waitDraft(a, 'Третья правка').then(() => { settled = true; });
  await a.waitForFunction(() => window.observedIntermediateDraft === true);
  assert.equal(settled, false, 'The third write is still deliberately blocked.');
  await a.evaluate(() => window.releaseThirdDraft());
  await savedThird;
  assert.equal((await read(a)).revision, 3);

  for (const [index, remote] of ['Третья правка', 'Новая правка A'].entries()) {
    if (index) {
      await (await noteField(a)).fill(remote);
      await waitDraft(a, remote);
    }
    const local = 'Правка B ' + (index + 1);
    await (await noteField(b)).fill(local);
    await expectStorageError(b, /Данные изменились в другой вкладке/);
    await b.getByText('Отдельная копия сохранена в браузере.', { exact: true }).waitFor();
    assert.equal((await read(a)).draft.note, remote);
    assert.equal((await downloadJSON(b, b.getByRole('button', { name: 'Скачать мои данные' }))).draft.note, local);
    await b.getByRole('button', { name: 'Загрузить актуальные данные' }).click();
    await hiddenError(b);
    assert.equal(await b.locator('#workout-note').inputValue(), remote);
  }
  await b.reload();
  await ready(b);
  const saved = await copies(b);
  assert.equal(saved.length, 2);
  assert.notEqual(saved[0].id, saved[1].id);
  assert.deepEqual(saved.map(copy => copy.value.draft.note).sort(), ['Правка B 1', 'Правка B 2']);
  await nav(b, 'data');
  const restore = b.locator('#conflict-copies').getByRole('button', { name: 'Восстановить черновик из копии' });
  assert.equal(await restore.count(), 2);
  await restore.first().click();
  await waitDraft(b, saved[0].value.draft.note);
  await ready(b);
  assert((await copies(b)).some(copy => copy.value.draft.note === 'Новая правка A'));
}

async function legacyImportIdempotence(context) {
  const page = await context.newPage();
  await openApp(page);
  await nav(page, 'data');
  const item = {
    sectionId: 'strength', exerciseId: 'squat', name: 'Приседания',
    sets: '2', weight: '80', reps: '5', time: ''
  };
  const legacy = {
    id: 'legacy-incomplete', date: '2026-11-01', completedAt: '2026-11-01T12:00:00Z',
    items: [item, item, { ...item, id: 'supplied' }]
  };
  const backup = { app: 'hybrid-training', schemaVersion: 1, history: [legacy] };
  const exercises = workout => workout.sections.find(section => section.id === 'strength').exercises;
  const previewText = page.locator('#import-preview');

  await importBackup(page, backup);
  const first = await read(page);
  assert.equal(first.history.length, 1);
  const [a, b, supplied] = exercises(first.history[0]);
  assert.equal(first.history[0].id, legacy.id);
  assert.equal(a.exerciseId, b.exerciseId);
  assert.notEqual(a.id, b.id);
  assert.equal(new Set([a, b].flatMap(e => e.records.map(r => r.id))).size, 4);
  assert.equal(supplied.id, 'supplied');
  assert.equal(supplied.records[0].id, 'supplied:record:1');

  await preview(page, backup);
  assert.match(await previewText.textContent(), /Новых тренировок: 0\. Исправлений: 0\. Уже есть: 1\./);
  await page.locator('#confirm-import').click();
  await previewText.waitFor({ state: 'hidden' });
  const repeated = await read(page);
  assert.deepEqual(repeated.history, first.history);

  const added = { ...legacy, id: 'must-not-be-added' };
  const changed = { ...legacy, items: [{ ...item, weight: '82' }, ...legacy.items.slice(1)] };
  await preview(page, { ...backup, history: [added, changed] });
  assert.match(await previewText.textContent(), /одинаковым ID отличаются/);
  assert.equal(await page.locator('#confirm-import').count(), 0);
  assert.deepEqual(await read(page), repeated);

  const earlierSource = { ...legacy, id: 'legacy-earlier', items: [item] };
  const earlierStored = await page.evaluate(source => {
    const workout = Hybrid.model.legacy(source, true);
    const [exercise] = workout.sections.find(section => section.id === 'strength').exercises;
    exercise.id = crypto.randomUUID();
    exercise.records.forEach((record, index) => {
      record.id = exercise.exerciseId + ':record:' + (index + 1);
    });
    return workout;
  }, earlierSource);
  await importBackup(page, { ...backup, schemaVersion: 8, history: [earlierStored] });
  const beforeConflict = await read(page);
  assert.equal(beforeConflict.history.length, 2);
  await preview(page, { ...backup, history: [added, earlierSource] });
  assert.match(await previewText.textContent(), /одинаковым ID отличаются/);
  assert.equal(await page.locator('#confirm-import').count(), 0);
  assert.deepEqual(await read(page), beforeConflict);
}

async function historyAndJSON(context) {
  const page = await context.newPage();
  page.on('dialog', dialog => dialog.accept());
  await openApp(page);
  await nav(page, 'data');
  const v1 = {
    id: 'json-v1', date: '2026-11-01', completedAt: '2026-11-01T12:00:00.000Z',
    note: 'Старый экспорт',
    items: [{ id: 'legacy-row', sectionId: 'strength', exerciseId: 'squat',
      name: 'Приседания', sets: '1', weight: '80', reps: '5', time: '' }]
  };
  const backup = { app: 'hybrid-training', schemaVersion: 1, history: [v1] };
  await importBackup(page, backup);
  for (let version = 2; version <= 8; version++) {
    const workout = await seedWorkout(page, 'json-v' + version);
    await importBackup(page, { ...backup, schemaVersion: version, history: [workout] });
  }
  assert.equal((await read(page)).history.length, 8);
  assert.equal((await read(page)).history[0].sections.find(s => s.id === 'strength').exercises[0].records[0].weightKg, 80);
  const sameWorkout = (await read(page)).history.find(w => w.id === 'json-v8');
  await importBackup(page, { ...backup, schemaVersion: 8, history: [sameWorkout] });
  assert.equal((await read(page)).history.length, 8);
  await preview(page, { ...backup, schemaVersion: 8, history: [{ ...sameWorkout, note: 'Чужая правка' }] });
  assert.match(await page.locator('#import-preview').textContent(), /одинаковым ID отличаются/);
  assert.equal(await page.locator('#confirm-import').count(), 0);
  assert.deepEqual((await read(page)).history.find(w => w.id === sameWorkout.id), sameWorkout);
  await nav(page, 'today');
  await (await noteField(page)).fill('Черновик отдельно');
  await waitDraft(page, 'Черновик отдельно');

  await nav(page, 'history');
  const card = page.locator('.history-card').filter({ hasText: 'Старый экспорт' });
  await card.locator('summary').click();
  await card.getByRole('button', { name: 'Редактировать', exact: true }).click();
  await (await noteField(page)).fill('Правка старой тренировки');
  await waitForStored(page, ['editing', 'workout', 'note'], 'Правка старой тренировки');
  await page.reload();
  await ready(page);
  assert.equal(await page.locator('#workout-note').inputValue(), 'Правка старой тренировки');
  await nav(page, 'data');
  const exported = await downloadJSON(page, page.locator('#export'));
  assert.equal(exported.schemaVersion, 9);
  assert.equal(exported.settings.draft.note, 'Черновик отдельно');
  assert.equal(exported.settings.editing.workout.note, 'Правка старой тренировки');
  assert.equal(exported.history.find(w => w.id === 'json-v1').note, 'Старый экспорт');
  await nav(page, 'today');
  await page.locator('#finish').click();
  await page.locator('#history-view').waitFor({ state: 'visible' });
  const edited = await read(page);
  assert.equal(edited.editing, undefined);
  assert.equal(edited.history.find(w => w.id === 'json-v1').note, 'Правка старой тренировки');
  assert.equal(edited.draft.note, 'Черновик отдельно');

  await nav(page, 'today');
  await page.locator('#clear-draft').click();
  await waitDraft(page, '');
  assert.deepEqual((await read(page)).history, edited.history);

  // Import the actual download in a second empty profile, then finish a new workout.
  const restoredContext = await context.browser().newContext({ serviceWorkers: 'block' });
  try {
    await setup(restoredContext);
    const restored = await restoredContext.newPage();
    const errors = [];
    restored.on('pageerror', error => errors.push(error.message));
    restoredContext.setDefaultTimeout(8000);
    restored.on('dialog', dialog => dialog.accept());
    await openApp(restored);
    await nav(restored, 'data');
    await importBackup(restored, exported);
    const imported = await read(restored);
    assert.deepEqual(imported.history, exported.history);
    assert.equal(imported.draft.note, exported.settings.draft.note);
    assert.deepEqual(imported.editing, exported.settings.editing);
    await nav(restored, 'today');
    await restored.locator('#clear-draft').click();
    await waitForStored(restored, ['editing'], null);
    const workout = await seedWorkout(restored, 'new-session');
    const { id, completedAt, ...draft } = workout;
    await nav(restored, 'data');
    await preview(restored, { ...backup, schemaVersion: 8, history: [], draft });
    await restored.locator('#import-preview')
      .getByRole('button', { name: 'Восстановить черновик из копии' }).click();
    await waitDraft(restored, 'new-session');
    await ready(restored);
    await restored.locator('#finish').click();
    await restored.locator('#history-view').waitFor({ state: 'visible' });
    const finished = await read(restored);
    assert.equal(finished.draft, undefined);
    assert.equal(finished.history.length, exported.history.length + 1);
    assert(finished.history.some(w => w.note === 'new-session' && w.id !== id));
    assert.deepEqual(errors, [], 'Uncaught browser errors during round-trip');
  } finally {
    await restoredContext.close();
  }
}

async function storageFailure(context) {
  const page = await context.newPage();
  await openApp(page);
  const field = await noteField(page);
  await field.fill('Сохранённая запись');
  await waitDraft(page, 'Сохранённая запись');
  const before = await read(page);
  await page.evaluate(() => {
    const originalPut = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (value, key) {
      if (this.name === 'settings' && (key === '__revision' || String(key).startsWith('__conflict:'))) {
        throw new DOMException('Synthetic storage quota failure', 'QuotaExceededError');
      }
      return originalPut.apply(this, arguments);
    };
  });
  await field.fill('Изменение после отказа');
  await expectStorageError(page, /Ошибка хранения/);
  assert.deepEqual(await read(page), before);
  assert.deepEqual(await copies(page), []);
  const backup = await downloadJSON(page, page.getByRole('button', { name: 'Скачать мои данные' }));
  assert.equal(backup.draft.note, 'Изменение после отказа');
  await page.reload();
  await ready(page);
  assert.deepEqual(await read(page), before);
  await nav(page, 'data');
  await preview(page, backup);
  page.on('dialog', dialog => dialog.accept());
  await page.locator('#import-preview').getByRole('button', { name: 'Восстановить черновик из копии' }).click();
  await waitDraft(page, backup.draft.note);
  assert((await copies(page)).some(copy => copy.value.draft.note === before.draft.note));
}

async function staleHistoryAndImport(context) {
  const a = await context.newPage(), b = await context.newPage();
  await openApp(a);
  b.on('dialog', dialog => dialog.accept());
  const original = await seedWorkout(a, 'existing');
  await a.evaluate(workout => Hybrid.db.import([workout]), original);
  await openApp(b);
  await nav(b, 'history');
  await b.locator('.history-card summary').click();
  await b.getByRole('button', { name: 'Редактировать', exact: true }).click();
  await (await noteField(b)).fill('Правка истории B');
  await waitForStored(b, ['editing', 'workout', 'note'], 'Правка истории B');
  const winner = { ...original, note: 'Правка истории A' };
  await a.evaluate(async workout => {
    const { revision } = await Hybrid.db.read();
    Hybrid.db.adoptRevision(revision);
    await Hybrid.db.updateWorkout(workout);
  }, winner);
  await b.locator('#finish').click();
  await expectStorageError(b, /Данные изменились в другой вкладке/);
  await b.getByText('Отдельная копия сохранена в браузере.', { exact: true }).waitFor();
  assert.deepEqual((await read(a)).history, [winner]);
  await b.getByRole('button', { name: 'Загрузить актуальные данные' }).click();
  await hiddenError(b);
  await nav(b, 'data');
  await b.locator('#conflict-copies')
    .getByRole('button', { name: 'Восстановить правку истории как черновик' }).click();
  await waitDraft(b, 'Правка истории B');
  await ready(b);
  assert.deepEqual((await read(a)).history, [winner]);

  await nav(b, 'data');
  const incoming = await seedWorkout(a, 'incoming');
  await preview(b, { app: 'hybrid-training', schemaVersion: 8, history: [incoming] });
  await a.evaluate(async () => {
    const { revision, draft } = await Hybrid.db.read();
    Hybrid.db.adoptRevision(revision);
    await Hybrid.db.draft({ ...draft, note: 'Свежий черновик A' });
  });
  const latest = await read(a);
  await b.locator('#confirm-import').click();
  await expectStorageError(b, /Данные изменились в другой вкладке/);
  assert.deepEqual(await read(a), latest);
  assert.equal((await downloadJSON(b, b.getByRole('button', { name: 'Скачать мои данные' }))).draft.note,
    'Правка истории B');
  await b.getByRole('button', { name: 'Загрузить актуальные данные' }).click();
  await hiddenError(b);
  assert.equal(await b.locator('#import-preview').isHidden(), true);
  assert.equal(await b.locator('#confirm-import').count(), 0);
}

async function pendingSavesAndCancel(context) {
  const page = await context.newPage();
  await openApp(page);
  const field = await noteField(page);
  await page.evaluate(() => {
    const saveDraft = Hybrid.db.draft;
    Hybrid.db.draft = async draft => {
      if (draft.note === 'Последняя правка') {
        await new Promise(resolve => { window.releaseDraftWrite = resolve; });
      }
      return saveDraft(draft);
    };
  });
  await field.evaluate(input => {
    for (const note of ['Первая правка', 'Последняя правка']) {
      input.value = note;
      input.dispatchEvent(new Event('input', { bubbles: true }));
    }
  });
  await page.waitForFunction(() => !!window.releaseDraftWrite);
  assert.equal((await read(page)).draft.note, 'Первая правка');
  assert.equal(await page.locator('#save-state').textContent(), 'Сохраняю…');
  await page.evaluate(() => window.releaseDraftWrite());
  await waitDraft(page, 'Последняя правка');
  await page.getByText('Черновик сохранён', { exact: true }).waitFor();

  const workout = await seedWorkout(page, 'cancel-edit');
  await page.evaluate(value => Hybrid.db.import([value]), workout);
  await page.reload();
  await ready(page);
  await nav(page, 'history');
  await page.locator('.history-card summary').click();
  await page.getByRole('button', { name: 'Редактировать', exact: true }).click();
  await (await noteField(page)).fill('Отменяемая правка');
  await waitForStored(page, ['editing', 'workout', 'note'], 'Отменяемая правка');
  await page.evaluate(() => {
    const saveEditing = Hybrid.db.editing;
    Hybrid.db.editing = async value => {
      if (value === null) await new Promise(resolve => { window.releaseCancel = resolve; });
      return saveEditing(value);
    };
  });
  await page.locator('#clear-draft').click();
  await page.waitForFunction(() => !!window.releaseCancel);
  assert.equal(await page.locator('#workout-note').isDisabled(), true);
  assert.equal(await page.locator('#finish').isDisabled(), true);
  await page.evaluate(() => window.releaseCancel());
  await page.getByText('Изменения в истории отменены.', { exact: true }).waitFor();
  await ready(page);
  assert.equal(await page.locator('#workout-note').inputValue(), 'Последняя правка');
  const saved = await read(page);
  assert.equal(saved.editing, undefined);
  assert.deepEqual(saved.history, [workout]);
}

async function staleExport(context) {
  const a = await context.newPage(), b = await context.newPage();
  await openApp(a);
  const workout = await seedWorkout(a, 'export-edit');
  await a.evaluate(value => Hybrid.db.import([value]), workout);
  await openApp(b);
  await (await noteField(b)).fill('Старый черновик');
  await waitDraft(b, 'Старый черновик');
  await nav(b, 'history');
  await b.locator('.history-card summary').click();
  await b.getByRole('button', { name: 'Редактировать', exact: true }).click();
  await (await noteField(b)).fill('Изменённая тренировка');
  await waitForStored(b, ['editing', 'workout', 'note'], 'Изменённая тренировка');
  await a.reload();
  await ready(a);
  await a.locator('#finish').click();
  await a.locator('#history-view').waitFor({ state: 'visible' });
  await nav(a, 'today');
  await (await noteField(a)).fill('Актуальный черновик');
  await waitDraft(a, 'Актуальный черновик');
  await nav(b, 'data');
  const exported = await downloadJSON(b, b.locator('#export'));
  assert.equal(exported.settings.draft.note, 'Актуальный черновик');
  assert.equal(exported.settings.editing ?? null, null);
  assert.equal(exported.history[0].note, 'Изменённая тренировка');

  const clean = await context.browser().newContext({ serviceWorkers: 'block' });
  try {
    await setup(clean);
    const restored = await clean.newPage();
    await openApp(restored);
    await nav(restored, 'data');
    await importBackup(restored, exported);
    const saved = await read(restored);
    assert.deepEqual(saved.history, exported.history);
    assert.equal(saved.draft.note, exported.settings.draft.note);
  } finally {
    await clean.close();
  }
}

async function exportSnapshotPriorities(context) {
  const a = await context.newPage(), b = await context.newPage();
  await openApp(a);
  const workout = await seedWorkout(a, 'snapshot-priority');
  await a.evaluate(async workout => {
    const draft = Hybrid.model.empty();
    draft.note = 'Отдельный исходный черновик';
    const template = { id: 'snapshot-template', name: 'Исходный шаблон',
      createdAt: '2026-11-01T12:00:00.000Z', workout: Hybrid.model.validate(workout) };
    await Hybrid.db.import([workout], draft, [{
      id: 'custom:snapshot', name: 'Исходный каталог', sectionId: 'upper',
      fields: ['reps'], distanceUnit: 'm', volumeEnabled: false
    }], [template], { backup: '2026-11-01T13:00:00.000Z', legacySnapshot: { marker: 'original' } });
  }, workout);
  await openApp(b);
  await nav(b, 'history');
  await b.locator('.history-card summary').click();
  await b.getByRole('button', { name: 'Редактировать', exact: true }).click();
  await (await noteField(b)).fill('Сохранённая правка');
  await waitForStored(b, ['editing', 'workout', 'note'], 'Сохранённая правка');
  await nav(b, 'data');
  const stored = await read(b);
  const regular = await downloadJSON(b, b.locator('#export'));
  assert.deepEqual(regular.history, stored.history);
  assert.deepEqual(regular.settings.draft, stored.draft);
  assert.deepEqual(regular.settings.editing, stored.editing);
  assert.deepEqual(regular.settings.catalog, stored.catalog);
  assert.deepEqual(regular.settings.templates, stored.templates);
  assert.deepEqual(regular.settings.legacySnapshot, stored.legacySnapshot);
  assert.equal(regular.settings.backup, stored.backup);
  await waitForStored(b, ['backup'], regular.exportedAt);

  // A competing writer advances the saved state; B still owns its local editor.
  await a.evaluate(async () => {
    const current = await Hybrid.db.read();
    Hybrid.db.adoptRevision(current.revision);
    await Hybrid.db.draft({ ...current.draft, note: 'Новый сохранённый черновик' });
  });
  await nav(b, 'today');
  await (await noteField(b)).fill('Несохранённая локальная правка');
  await expectStorageError(b, /Данные изменились в другой вкладке/);
  await b.getByText('Отдельная копия сохранена в браузере.', { exact: true }).waitFor();
  const [copy] = await copies(b);
  assert(copy);
  const captured = copy.value;
  assert.equal(captured.draft.note, 'Отдельный исходный черновик');
  assert.equal(captured.editing.workout.note, 'Несохранённая локальная правка');
  assert.equal(captured.editing.base.id, workout.id);
  assert.deepEqual(captured.history, regular.history);
  // The loaded catalog is normalized; compare its public export representation.
  assert.equal(captured.catalog[0].name, 'Исходный каталог');
  assert.equal(captured.templates[0].name, 'Исходный шаблон');
  assert.deepEqual(captured.legacySnapshot, { marker: 'original' });
  assert.equal(captured.lastBackup, null);

  await a.evaluate(async () => {
    const current = await Hybrid.db.read();
    Hybrid.db.adoptRevision(current.revision);
    await Hybrid.db.import([], { ...current.draft, note: 'Ещё более свежие данные' }, [], [], {
      backup: '2026-11-02T13:00:00.000Z', legacySnapshot: { marker: 'newer' }
    });
  });
  const after = await read(a);
  const emergencyButton = b.getByRole('button', { name: 'Скачать мои данные' });
  assert.deepEqual(await downloadJSON(b, emergencyButton), captured);
  assert.deepEqual(await downloadJSON(b, emergencyButton), captured);
  assert.deepEqual(await read(a), after);
}

async function recoveredProfile(context) {
  const a = await context.newPage(), b = await context.newPage();
  b.on('dialog', dialog => dialog.accept());
  await openApp(a);
  await a.evaluate(() => Hybrid.db.catalog([{
    id: 'custom:recovery-profile', name: 'Тестовый профиль', sectionId: 'upper',
    fields: ['weightKg', 'reps'], distanceUnit: 'm', volumeEnabled: false, status: 'main'
  }]));
  await a.reload();
  await ready(a);
  await openApp(b);
  for (const page of [a, b]) {
    await nav(page, 'data');
    await openDetails(page,'#library-settings-panel');await page.locator('#profile-exercise').selectOption('custom:recovery-profile');
  }
  const saveProfile = page => page.getByRole('button', { name: 'Сохранить упражнение' });
  await a.locator('#profile-status').selectOption('additional');
  await saveProfile(a).click();
  await a.getByText('Профиль сохранён. История не удалена.', { exact: true }).waitFor();
  await b.locator('#profile-status').selectOption('hidden');
  await saveProfile(b).click();
  await expectStorageError(b, /Данные изменились в другой вкладке/);
  await b.getByRole('button', { name: 'Загрузить актуальные данные' }).click();
  await hiddenError(b);
  assert.equal(await b.locator('#profile-form').count(), 0);
  await openDetails(b,'#library-settings-panel');await b.locator('#profile-exercise').selectOption('custom:recovery-profile');
  assert.equal(await b.locator('#profile-status').inputValue(), 'additional');
  assert.equal((await read(a)).catalog[0].status, 'additional');
}

const suites = {
  versionLifecycle, startupMigration, repeatedRecovery, legacyImportIdempotence, historyAndJSON, staleHistoryAndImport, storageFailure,
  pendingSavesAndCancel, staleExport, exportSnapshotPriorities, recoveredProfile
};

async function main() {
  const selected = process.argv.slice(2);
  const names = selected.length ? selected : Object.keys(suites);
  for (const name of names) assert(Object.hasOwn(suites, name), 'Unknown scenario: ' + name);
  const browser = await chromium.launch({
    channel: process.env.HYBRID_BROWSER || 'chrome', headless: true, chromiumSandbox: true
  });
  try {
    for (const name of names) {
      const context = await browser.newContext({ serviceWorkers: 'block' });
      const errors = [];
      context.setDefaultTimeout(8000);
      context.on('page', page => page.on('pageerror', error => errors.push(error.message)));
      try {
        await setup(context, ['versionLifecycle', 'startupMigration'].includes(name));
        await suites[name](context);
        assert.deepEqual(errors, [], 'Uncaught browser errors');
        console.log('PASS ' + name);
      } catch (error) {
        process.exitCode = 1;
        console.error('FAIL ' + name, error);
      } finally {
        await context.close();
      }
    }
  } finally {
    await browser.close();
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
