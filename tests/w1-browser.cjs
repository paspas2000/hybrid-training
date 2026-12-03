'use strict';

const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const fs = require('node:fs/promises');
const http = require('node:http');
const { chromium } = require('playwright');

const DB = 'hybrid-training:/';
const baseline = '292f536';
const mime = { '.js': 'text/javascript', '.html': 'text/html', '.css': 'text/css',
  '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png' };

async function open(page, url) {
  await page.goto(url);
  await page.waitForFunction(() => !document.querySelector('#workout-date').disabled &&
    navigator.serviceWorker.controller);
}
async function download(page, selector) {
  const [file] = await Promise.all([page.waitForEvent('download'), page.locator(selector).click()]);
  return fs.readFile(await file.path(), 'utf8');
}
async function verify(page, json) {
  await page.locator('#verify-storage-backup').setInputFiles({
    name: 'snapshot.json', mimeType: 'application/json', buffer: Buffer.from(json)
  });
}
async function snapshot(page) { return page.evaluate(() => Hybrid.db.snapshot()); }

function seed(page, { hold = false } = {}) {
  return page.evaluate(({ hold, DB }) => new Promise((resolve, reject) => {
    const request = indexedDB.open(DB, 2);
    request.onerror = () => reject(request.error);
    request.onupgradeneeded = () => {
      request.result.createObjectStore('history', { keyPath: 'id' });
      const settings = request.result.createObjectStore('settings');
      settings.put(7, '__revision');
      settings.put({ app: 'hybrid-training', schemaVersion: 8, history: [],
        exportedAt: '2026-11-30T09:00:00Z' }, '__conflict:old-local');
    };
    request.onsuccess = () => {
      if (hold) window.heldDatabase = request.result;
      else request.result.close();
      resolve();
    };
  }), { hold, DB });
}

async function databaseVersion(page) {
  return page.evaluate(DB => new Promise((resolve, reject) => {
    const request = indexedDB.open(DB);
    request.onerror = () => reject(request.error);
    request.onsuccess = () => { resolve(request.result.version); request.result.close(); };
  }), DB);
}

async function legacyArchiveRoundtrip(browser, url, fields, label) {
  const source = await browser.newContext(), target = await browser.newContext();
  try {
    source.setDefaultTimeout(8000);
    target.setDefaultTimeout(8000);
    const page = await source.newPage(), restored = await target.newPage();
    await open(page, url);
    await page.locator('[data-view=data]').click();
    const expected = fields.legacySnapshot ?? undefined;
    const lastBackup = '2026-11-30T09:00:00+03:00';
    const legacy = { app: 'hybrid-training', schemaVersion: 8, history: [], lastBackup, ...fields };
    const upload = (tab, text) => tab.locator('#import-file').setInputFiles({
      name: 'backup.json', mimeType: 'application/json', buffer: Buffer.from(text)
    });
    const empty = await snapshot(page);
    const invalidCases = [
      [{ ...legacy, lastBackup: 'not-a-date' }, /Некорректные данные v3: время/],
      [{ ...legacy, legacySnapshot: ['invalid'] }, /Некорректный архив старой истории/]
    ];
    for (const [invalid, message] of label === 'string' ? invalidCases : []) {
      await upload(page, JSON.stringify(invalid));
      await page.locator('#import-preview').getByText(message).waitFor();
      assert.equal(await page.locator('#confirm-import').count(), 0);
      assert.deepEqual(await snapshot(page), empty);
    }
    await upload(page, JSON.stringify(legacy));
    await page.locator('#confirm-import').click();
    await page.getByText('Добавлено тренировок: 0.', { exact: true }).waitFor();
    assert.deepEqual((await snapshot(page)).legacySnapshot, expected);

    const mainText = await download(page, '#export');
    const main = JSON.parse(mainText);
    assert.equal(main.schemaVersion, 9);
    assert.deepEqual(main.settings.legacySnapshot, expected);
    assert.equal(Object.hasOwn(main.settings, 'legacySnapshot'), expected !== undefined);
    assert.equal(main.settings.backup, lastBackup);

    await open(restored, url);
    await restored.locator('[data-view=data]').click();
    await upload(restored, mainText);
    await restored.locator('#confirm-import').click();
    await restored.getByText('Полный снимок восстановлен. Тренировок: 0.', { exact: true }).waitFor();
    assert.deepEqual((await snapshot(restored)).legacySnapshot, expected);

    await target.setOffline(true);
    await restored.goto(url + 'recovery.html');
    const recovery = JSON.parse(await download(restored, '#recovery-export'));
    assert.equal(recovery.schemaVersion, 9);
    assert.deepEqual(recovery.settings, main.settings);
    console.log('PASS: legacy archive ' + label + ' through v9 export, restore and offline recovery export.');
  } finally {
    await Promise.all([source.close(), target.close()]);
  }
}

async function migrationConcurrency(browser, url) {
  const context = await browser.newContext();
  context.setDefaultTimeout(8000);
  try {
    const a = await context.newPage(), b = await context.newPage();
    a.on('dialog', dialog => dialog.accept());
    await b.goto(url + 'seed');
    await seed(b);
    await open(a, url);
    await open(b, url);
    await b.locator('.session-note > summary').click();
    await b.locator('#workout-note').fill('Конкурентная заметка B');
    await b.waitForFunction(async () => (await Hybrid.db.read()).draft?.note === 'Конкурентная заметка B');
    await a.locator('[data-view=data]').click();
    const text = await download(a, '#prepare-storage-upgrade');
    assert.equal(JSON.parse(text).settings.draft.note, 'Конкурентная заметка B');
    await verify(a, text);
    await a.locator('#apply-storage-upgrade').click();
    await a.getByText('Хранилище обновлено.', { exact: true }).waitFor();
    await a.locator('[data-view=today]').click();
    await a.locator('#workout-date').fill('2026-11-29');
    await a.waitForFunction(async () => (await Hybrid.db.read()).draft?.date === '2026-11-29');
    assert.equal((await snapshot(a)).draft.note, 'Конкурентная заметка B');
    console.log('PASS: migration adopts snapshot state with revision and preserves the other tab note on subsequent date edit.');
  } finally { await context.close(); }
}

async function upgradeModelRace(browser, url) {
  const context = await browser.newContext();
  context.setDefaultTimeout(8000);
  try {
    const a = await context.newPage(), b = await context.newPage();
    a.on('dialog', dialog => dialog.accept());
    await b.goto(url + 'seed');
    await seed(b);
    await open(a, url);
    // Keep DB2 logically empty so a full restore is allowed after upgrade.
    await a.evaluate(() => Hybrid.db.deleteConflict('old-local'));
    await a.locator('[data-view=data]').click();
    await verify(a, await download(a, '#prepare-storage-upgrade'));
    await a.evaluate(() => {
      const upgrade = Hybrid.db.upgrade;
      Hybrid.db.upgrade = async (...args) => {
        await upgrade(...args);
        await new Promise(resolve => { window.releaseUpgradeRead = resolve; });
      };
    });
    await a.locator('#apply-storage-upgrade').click();
    await a.waitForFunction(() => !!window.releaseUpgradeRead);
    await open(b, url);
    await b.evaluate(async () => {
      const draft = { ...Hybrid.model.empty(), schemaVersion: 3,
        lifecycle: { sessionId: 'race', state: 'recoveryRequired', elapsedMs: 42 },
        note: 'Данные v3 другой вкладки' };
      const data = Hybrid.fullBackup.build({ revision: 0, history: [], conflicts: [], draft },
        '2026-11-30T12:00:00Z');
      await Hybrid.db.restore(data);
    });
    const expected = await snapshot(b);
    await a.evaluate(() => releaseUpgradeRead());
    await a.getByText('Эта версия интерфейса не редактирует тренировки модели v3.', { exact: true }).waitFor();
    assert(await a.locator('#workout-date').isDisabled());
    await a.locator('#workout-date').evaluate(input => {
      input.value = '2026-11-29';
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    assert.deepEqual(await snapshot(b), expected);
    await a.reload();
    await a.getByText('Эта версия интерфейса не редактирует тренировки модели v3.', { exact: true }).waitFor();
    assert(await a.locator('#workout-date').isDisabled());
    console.log('PASS: controlled v3 restore between upgrade and read blocks normal editing and preserves the snapshot.');
  } finally { await context.close(); }
}

// Pause the adoption read after its transaction has completed. The database is
// real throughout, including commit, the competing writer and the retry.
async function adoptionFailure(browser,url,operation,fault){
  const context=await browser.newContext();
  context.setDefaultTimeout(8000);
  try{
    const page=await context.newPage();
    page.on('dialog',dialog=>dialog.accept());
    if(operation==='upgrade'){
      await page.goto(url+'seed');
      await seed(page);
    }
    await open(page,url);
    await page.locator('[data-view=data]').click();
    const note='Сохранено до ошибки чтения';
    let button;
    if(operation==='upgrade'){
      await page.evaluate(async note=>Hybrid.db.draft(Hybrid.model.validate({...Hybrid.model.empty(),note},false,true)),note);
      await verify(page,await download(page,'#prepare-storage-upgrade'));
      button='#apply-storage-upgrade';
    }else{
      const fixture=await page.evaluate(note=>Hybrid.fullBackup.build({
        revision:0,history:[],conflicts:[],draft:Hybrid.model.validate({...Hybrid.model.empty(),note},false,true)
      },new Date().toISOString()),note);
      await page.locator('#import-file').setInputFiles({
        name:'restore.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(fixture))
      });
      button='#confirm-import';
    }
    await page.evaluate(fault=>{
      const read=Hybrid.db.read;
      Hybrid.db.read=async()=>{
        Hybrid.db.read=read;
        const state=await read();
        await new Promise(resolve=>{window.resumeRead=resolve});
        if(fault==='read')throw Error('Synthetic snapshot read failure');
        if(fault==='editor')return {...state,editing:{workoutId:false}};
        return state;
      };
    },fault);
    await page.locator(button).click();
    await page.waitForFunction(()=>!!window.resumeRead);
    const observer=await context.newPage();
    await open(observer,url);
    const committed=await snapshot(observer);
    assert.equal(committed.draft.note,note);
    const date=page.locator('#workout-date');
    const tryEdit=()=>date.evaluate(input=>{
      input.value='2026-10-19';
      input.dispatchEvent(new Event('input',{bubbles:true}));
    });
    assert(await date.isDisabled());
    await tryEdit();
    if(fault==='concurrent'){
      await observer.evaluate(async()=>Hybrid.db.draft({...((await Hybrid.db.read()).draft),note:'Победитель OCC'}));
    }
    await page.evaluate(()=>window.resumeRead());
    if(fault==='concurrent'){
      await page.getByText('Полный снимок восстановлен. Тренировок: 0.',{exact:true}).waitFor();
      await tryEdit();
      await page.locator('#storage-error').getByText(/Данные изменились в другой вкладке/).waitFor();
      const latest=await snapshot(observer);
      assert.equal(latest.revision,committed.revision+1);
      assert.deepEqual(latest.draft,{...committed.draft,note:'Победитель OCC'});
    }else{
      const retry=page.locator('#storage-error a');
      await retry.waitFor();
      assert(await date.isDisabled());
      assert(await page.locator('#today-view').evaluate(node=>node.inert));
      await tryEdit();
      assert.deepEqual(await snapshot(observer),committed);
      await retry.click();
      await page.waitForFunction(()=>!document.querySelector('#workout-date').disabled);
      assert.equal(await page.locator('#workout-note').inputValue(),note);
      await date.fill('2026-10-20');
      await page.waitForFunction(async()=>(await Hybrid.db.read()).draft.date==='2026-10-20');
      const latest=await snapshot(observer);
      assert.equal(latest.revision,committed.revision+1);
      assert.deepEqual(latest.draft,{...committed.draft,date:'2026-10-20'});
    }
    console.log('PASS: snapshot adoption '+operation+' / '+fault);
  }finally{await context.close()}
}

async function undoDuringBackup(browser,url,failSave=false){
  const context=await browser.newContext();
  context.setDefaultTimeout(8000);
  try{
    const page=await context.newPage();
    await page.goto(url+'seed');await seed(page);
    await open(page,url);
    await page.evaluate(async()=>{
      const draft=Hybrid.model.empty();
      draft.sections.find(section=>section.id==='lower').exercises.push({
        id:'undo-exercise',exerciseId:'front-squat',name:'Приседание',note:'',
        records:[{id:'undo-record',weightKg:60,reps:5}]
      });
      await Hybrid.db.draft(Hybrid.model.validate(draft,false,true));
    });
    await open(page,url);
    await page.locator('.block-tile[data-section=lower]').click();
    await page.locator('.log-edit').first().click();
    await page.locator('#record-delete').click();
    await page.waitForFunction(async()=>(await Hybrid.db.read()).draft.sections
      .find(s=>s.id==='lower').exercises[0].records.length===0);
    const deleted=await snapshot(page);
    const undo=page.locator('#toast .undo-button');
    if(failSave){
      await page.evaluate(()=>{
        Hybrid.db.draft=()=>Promise.reject(Error('Synthetic undo write failure'));
      });
      await undo.click();
      await page.locator('#storage-error').getByText(/Synthetic undo write failure/).waitFor();
      assert.equal(await page.getByText('Запись восстановлена.',{exact:true}).count(),0);
      assert.deepEqual((await snapshot(page)).draft,deleted.draft);
      const archive=await page.evaluate(()=>Hybrid.db.readConflicts());
      assert(archive.some(copy=>copy.value.draft.sections.find(s=>s.id==='lower')
        .exercises[0].records.length===1),'failed undo retained in conflict copy');
    }else{
      await page.locator('[data-view=data]').click();
      await page.evaluate(()=>{
        const snapshot=Hybrid.db.snapshot;
        Hybrid.db.snapshot=async()=>{
          Hybrid.db.snapshot=snapshot;
          const data=await snapshot();
          await new Promise(resolve=>{window.releaseBackup=resolve});
          return data;
        };
      });
      const filePromise=page.waitForEvent('download');
      await page.locator('#prepare-storage-upgrade').click();
      await page.waitForFunction(()=>!!window.releaseBackup);
      // Dispatch directly so the test proves the handler guard.
      await undo.evaluate(button=>button.click());
      assert.deepEqual(await snapshot(page),deleted);
      assert.equal(await page.getByText('Запись восстановлена.',{exact:true}).count(),0);
      await page.evaluate(()=>releaseBackup());
      const file=await filePromise;
      const backup=JSON.parse(await fs.readFile(await file.path(),'utf8'));
      assert.deepEqual(backup.settings.draft,deleted.draft);
      await page.waitForFunction(()=>!document.querySelector('#workout-date').disabled);
      await undo.click();
      await page.getByText('Запись восстановлена.',{exact:true}).waitFor();
      const saved=await snapshot(page);
      assert.equal(saved.draft.sections.find(s=>s.id==='lower').exercises[0].records.length,1);
      await open(page,url);
      assert.deepEqual((await snapshot(page)).draft,saved.draft);
    }
    console.log('PASS: undo '+(failSave?'write failure preserves archive without success':'blocked during backup and saved on normal retry'));
  }finally{await context.close()}
}

async function overlappingUndo(browser,url,failSave){
  const context=await browser.newContext();
  context.setDefaultTimeout(8000);
  try{
    const page=await context.newPage();
    await open(page,url);
    await page.evaluate(async()=>{
      const draft=Hybrid.model.empty();
      draft.sections.find(s=>s.id==='lower').exercises.push({
        id:'undo-pair',exerciseId:'front-squat',name:'Приседание',note:'',
        records:[{id:'A',weightKg:60,reps:5},{id:'B',weightKg:70,reps:5}]
      });
      await Hybrid.db.draft(Hybrid.model.validate(draft,false,true));
    });
    await open(page,url);
    await page.locator('.block-tile[data-section=lower]').click();
    const remove=async index=>{
      await page.locator('.log-edit').nth(index).click();
      await page.locator('#record-delete').click();
    };
    await remove(0);
    await page.waitForFunction(async()=>(await Hybrid.db.read()).draft.sections
      .find(s=>s.id==='lower').exercises[0].records.length===1);
    const before=await snapshot(page);
    await page.evaluate(fail=>{
      const save=Hybrid.db.draft;
      Hybrid.db.draft=async value=>{
        Hybrid.db.draft=save;
        await new Promise(resolve=>{window.finishUndoA=resolve});
        if(fail)throw Error('Synthetic delayed undo failure');
        return save(value);
      };
      window.oldUndoA=document.querySelector('#toast .undo-button');
    },failSave);
    await page.locator('#toast .undo-button').click();
    await page.waitForFunction(()=>!!window.finishUndoA);
    await page.evaluate(()=>{
      const save=Hybrid.db.draft;
      Hybrid.db.draft=async value=>{
        Hybrid.db.draft=save;
        await new Promise(resolve=>{window.finishDeleteB=resolve});
        return save(value);
      };
    });
    await remove(1);
    assert(await page.evaluate(()=>document.querySelector('#toast .undo-button')===oldUndoA),
      'queued deletion B does not announce success');
    await page.evaluate(()=>oldUndoA.click());
    await page.evaluate(()=>finishUndoA());
    if(failSave){
      await page.locator('#storage-error').getByText(/Synthetic delayed undo failure/).waitFor();
      assert.equal(await page.getByText('Запись восстановлена.',{exact:true}).count(),0);
      assert.deepEqual((await snapshot(page)).draft,before.draft);
      await page.waitForFunction(async()=>(await Hybrid.db.readConflicts())
        .some(copy=>copy.value.draft.sections.find(s=>s.id==='lower')
          .exercises[0].records.map(r=>r.id).join(',')==='A'));
      assert(await page.locator('#workout-date').isDisabled());
      assert(await page.evaluate(()=>!window.finishDeleteB&&document.querySelector('#toast .undo-button')===oldUndoA),
        'failed A blocks deletion B and its success notice');
      await page.locator('#toast .undo-button').evaluate(button=>button.click());
      assert.deepEqual((await snapshot(page)).draft,before.draft,'failed A keeps writes blocked');
    }else{
      await page.waitForFunction(()=>!!window.finishDeleteB);
      assert.equal(await page.locator('#toast .undo-button').count(),0,'B has no undo before its write');
      await page.evaluate(()=>finishDeleteB());
      await page.waitForFunction(async()=>(await Hybrid.db.read()).draft.sections
        .find(s=>s.id==='lower').exercises[0].records.map(r=>r.id).join(',')==='A');
      await page.waitForFunction(()=>{
        const undo=document.querySelector('#toast .undo-button');
        return undo&&undo!==oldUndoA;
      });
      assert.match(await page.locator('#toast').innerText(),/Запись удалена/);
      await page.locator('#toast .undo-button').click();
      await page.getByText('Запись восстановлена.',{exact:true}).waitFor();
      const saved=await snapshot(page);
      assert.deepEqual(saved.draft.sections.find(s=>s.id==='lower')
        .exercises[0].records.map(r=>r.id),['A','B']);
      await open(page,url);
      assert.deepEqual((await snapshot(page)).draft,saved.draft);
    }
    console.log('PASS: overlapping Undo A/B with '+(failSave?'failed A, no false B notice and fail-closed archive':'successful A and durable Undo B'));
  }finally{await context.close()}
}

async function main() {
  let serveOld = false;
  const server = http.createServer(async (req, res) => {
    const pathname = new URL(req.url, 'http://localhost').pathname;
    if (pathname === '/seed') {
      res.writeHead(200, { 'Content-Type': 'text/html' }).end('<!doctype html><title>Fixture</title>');
      return;
    }
    const asset = pathname === '/' ? 'index.html' : pathname.slice(1);
    if (!/^(?:icons\/)?[\w.-]+$/.test(asset)) { res.writeHead(404).end(); return; }
    try {
      const bytes = serveOld ? execFileSync('git', ['show', baseline + ':' + asset], { stdio: ['ignore', 'pipe', 'ignore'] }) : await fs.readFile(asset);
      res.writeHead(200, { 'Content-Type': mime[asset.slice(asset.lastIndexOf('.'))] || 'text/plain',
        'Cache-Control': 'no-store' }).end(bytes);
    } catch { res.writeHead(404).end(); }
  });
  let browser;
  try {
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const url = 'http://127.0.0.1:' + server.address().port + '/';
    browser = await chromium.launch({ channel: process.env.HYBRID_BROWSER || 'chrome',
      headless: true, chromiumSandbox: true });
    for (const [label, fields] of [
      ['string', { legacySnapshot: '  {"не разбирать":"архив 🧪"}\r\n\t' }],
      ['empty string', { legacySnapshot: '' }],
      ['object', { legacySnapshot: { marker: 'old', entries: [{ note: '' }] } }],
      ['null', { legacySnapshot: null }],
      ['missing', {}]
    ]) await legacyArchiveRoundtrip(browser, url, fields, label);
    await overlappingUndo(browser,url,false);
    await overlappingUndo(browser,url,true);
    await undoDuringBackup(browser,url);
    await undoDuringBackup(browser,url,true);
    await migrationConcurrency(browser, url);
    await upgradeModelRace(browser, url);
    for(const [operation,fault] of [['restore','read'],['upgrade','read'],['restore','editor'],['restore','concurrent']])
      await adoptionFailure(browser,url,operation,fault);
    const ctx = await browser.newContext();
    ctx.setDefaultTimeout(8000);
    const page = await ctx.newPage(), other = await ctx.newPage();
    page.on('dialog', dialog => dialog.accept());
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await other.goto(url + 'seed');
    await seed(other, { hold: true });
    await open(page, url);
    const dataTab = () => page.locator('[data-view=data]').click();
    const prepare = () => download(page, '#prepare-storage-upgrade');
    const apply = () => page.locator('#apply-storage-upgrade').click();
    const status = page.locator('#storage-upgrade-status');
    await dataTab();
    const first = await prepare();
    assert.equal(JSON.parse(first).sourceRevision, 7);
    assert.equal((await snapshot(page)).revision, 7, 'pre-upgrade export is read-only');
    await verify(page, JSON.stringify({ ...JSON.parse(first), conflicts: [] }));
    await status.getByText('Файл отличается').waitFor();
    assert(await page.locator('#apply-storage-upgrade').isDisabled());
    await verify(page, first);
    await apply();
    await status.getByText('закрой другие вкладки').waitFor();
    await other.evaluate(() => { heldDatabase.close(); });
    assert.equal(await databaseVersion(other), 2, 'delayed upgrade aborted after cancellation');
    await open(page, url);
    await dataTab();

    const stale = await prepare();
    const beforeDelete = await snapshot(page);
    assert.deepEqual(beforeDelete.conflicts.map(copy => copy.id), ['old-local']);
    await page.evaluate(() => Hybrid.db.deleteConflict('old-local'));
    assert.deepEqual(await snapshot(page), { ...beforeDelete, conflicts: [] });
    await verify(page, stale);
    await apply();
    await status.getByText('Данные изменились после экспорта').waitFor();
    assert.equal(await databaseVersion(other), 2);
    assert.equal((await snapshot(page)).revision, 7);

    const latest = await prepare();
    await verify(page, latest);
    await page.evaluate(() => {
      const original = IDBObjectStore.prototype.put;
      IDBObjectStore.prototype.put = function (value, key) {
        if (key === '__revision' && this.transaction.mode === 'versionchange') {
          throw new DOMException('Synthetic quota failure', 'QuotaExceededError');
        }
        return original.call(this, value, key);
      };
      window.resetPut = () => { IDBObjectStore.prototype.put = original; };
    });
    await apply();
    await status.getByText('Synthetic quota failure').waitFor();
    await page.evaluate(() => resetPut());
    assert.equal(await databaseVersion(other), 2);
    assert.equal((await snapshot(page)).revision, 7);
    await verify(page, await prepare());
    await apply();
    await page.getByText('Хранилище обновлено.', { exact: true }).waitFor();
    assert.equal(await databaseVersion(other), 3);
    assert.equal((await snapshot(page)).revision, 8);
    await open(page, url);
    assert.equal((await snapshot(page)).revision, 8, 'reopening does not migrate twice');

    // Simulate records written by the future producers, using the W1 schema.
    const fixture = await page.evaluate(async () => {
      const at = '2026-11-30T09:00:00.000Z';
      const history = { ...Hybrid.model.empty(), schemaVersion: 3, id: 'historical', completedAt: at,
        sectionTiming: { anaerobic: { elapsedSec: 30 } },
        lifecycle: { sessionId: 'historical', state: 'finished', elapsedMs: 30000 },
        intervalRuns: [{ id: 'series', status: 'finished',
          phases: [{ id: 'phase', kind: 'work', exerciseId: 'burpee', durationMs: 30000 }],
          results: [{ phaseId: 'phase', status: 'completed', durationMs: 30000 }] }] };
      const draft = { ...Hybrid.model.empty(), schemaVersion: 3,
        lifecycle: { sessionId: 'active', state: 'recoveryRequired', elapsedMs: 12000 },
        runningRuns: [{ id: 'run', status: 'recoveryRequired',
          segments: [{ id: 'segment', speedKmh: 9, durationMs: 12000 }], correctedDistanceM: 30 }] };
      const plans = [{ id: 'plan', weekStart: '2026-11-30', revisions: [{ id: 'revision',
        status: 'approved', plannedSessions: 2, createdAt: at,
        goals: [{ exerciseId: 'burpee', metric: 'reps', target: 20 }] }] }];
      const references = [{ weekStart: '2026-11-30', exerciseId: 'deadlift', algorithmVersion: 1,
        sourceKind: 'recent', windowDays: 21, sourceDate: '2026-11-20',
        sourceWorkoutId: 'deleted-source', sourceRecordId: 'record', referenceWeightKg: 100,
        thresholdRatio: 0.8, thresholdWeightKg: 80 }];
      const state = { app: 'hybrid-training', schemaVersion: 9, kind: 'full', exportedAt: at,
        sourceRevision: 12345, history: [history], settings: { draft, plans, references, preferences: { collapsedHint: true } },
        conflicts: [{ id: 'local', value: { app: 'hybrid-training', schemaVersion: 8, exportedAt: at, history: [] } }] };
      await Hybrid.db.restore(state);
      return state;
    });
    const saved = await snapshot(page);
    assert.equal(saved.revision, 9);
    assert.deepEqual(saved.history, fixture.history);
    await assert.rejects(page.evaluate(state => Hybrid.db.restore(state), fixture), /пустой базе/);

    const restoreContext = await browser.newContext();
    const [restoreA, restoreB] = await Promise.all([restoreContext.newPage(), restoreContext.newPage()]);
    await open(restoreA, url);
    await open(restoreB, url);
    await restoreA.evaluate(async () => {
      await Hybrid.db.backup('2026-11-30T09:00:00Z');
      await Hybrid.db.catalog([]);
    });
    const restoreRevision = (await snapshot(restoreA)).revision;
    const attempts = await Promise.all([restoreA, restoreB].map(tab => tab.evaluate(async ({ state, revision }) => {
      Hybrid.db.adoptRevision(revision);
      try { await Hybrid.db.restore(state); return 'OK'; }
      catch (error) { return error.code; }
    }, { state: fixture, revision: restoreRevision })));
    assert.deepEqual(attempts.sort(), ['OK', 'REVISION_CONFLICT']);
    const restored = await snapshot(restoreA);
    assert.deepEqual(restored.history, fixture.history);
    assert.deepEqual(restored.draft, fixture.settings.draft);
    assert.deepEqual(restored.plans, fixture.settings.plans);
    assert.deepEqual(restored.references, fixture.settings.references);
    assert.deepEqual(restored.conflicts, fixture.conflicts);
    assert.equal(restored.revision, restoreRevision + 1);
    assert.equal(restored.backup, undefined, 'initializer metadata does not leak into restored snapshot');
    await restoreContext.close();

    // Normal shell already serves its recovery entry offline.
    await ctx.setOffline(true);
    await page.goto(url + 'recovery.html');
    const offline = JSON.parse(await download(page, '#recovery-export'));
    assert.deepEqual(offline.history, fixture.history);
    assert.deepEqual(offline.settings, fixture.settings);
    assert.deepEqual(offline.conflicts, fixture.conflicts);
    const recoveryWrites = ['deleteConflict', 'saveConflict', 'draft', 'finish', 'updateWorkout',
      'editing', 'deleteWorkout', 'import', 'catalog', 'templates', 'migrate', 'restore', 'upgrade', 'open'];
    const results = await page.evaluate(async ({ state, names }) => {
      const args = {
        deleteConflict: ['local'], saveConflict: ['local', state.conflicts[0].value],
        draft: [state.settings.draft], finish: [state.history[0]], updateWorkout: [state.history[0]],
        editing: [null], deleteWorkout: ['historical'], import: [[], null, [], []],
        catalog: [[]], templates: [[]], migrate: [[], null, {}], restore: [state], upgrade: [''], open: []
      };
      Hybrid.db.adoptRevision(state.sourceRevision);
      const outcomes = [];
      for (const name of names) {
        try {
          await Hybrid.db[name](...args[name]);
          outcomes.push([name, 'allowed']);
        } catch (error) {
          outcomes.push([name, error.message]);
        }
      }
      return outcomes;
    }, { state: offline, names: recoveryWrites });
    for (const [name, message] of results) assert.match(message, /режим восстановления/i, name);
    assert.deepEqual(await snapshot(page), saved, 'denied recovery operations preserve the full snapshot and revision');
    await page.locator('#recovery-record').click();
    await page.getByText('Дата экспорта сохранена.', { exact: true }).waitFor();
    assert.deepEqual(await snapshot(page), { ...saved, revision: 10, backup: offline.exportedAt });
    await ctx.setOffline(false);

    // Install the separate recovery worker under the same registration scope.
    await page.evaluate(async () => {
      const controller = navigator.serviceWorker.controller;
      const registration = await navigator.serviceWorker.register('./recovery-service-worker.js');
      await new Promise(resolve => {
        if (registration.waiting) { resolve(); return; }
        registration.installing.addEventListener('statechange', event => {
          if (event.target.state === 'installed') resolve();
        });
      });
      const changed = new Promise(resolve => navigator.serviceWorker.addEventListener('controllerchange', resolve, { once: true }));
      registration.waiting.postMessage({ type: 'SKIP_WAITING' });
      await changed;
      if (navigator.serviceWorker.controller === controller) throw Error('Recovery worker did not activate');
    });
    await ctx.setOffline(true);
    await page.goto(url);
    const rollback = JSON.parse(await download(page, '#recovery-export'));
    assert.deepEqual(rollback.history, fixture.history);
    assert.deepEqual(rollback.settings.plans, fixture.settings.plans);
    assert.deepEqual(rollback.settings.references, fixture.settings.references);
    await page.locator('#recovery-record').click();
    await page.getByText('Дата экспорта сохранена.', { exact: true }).waitFor();
    assert.deepEqual(await snapshot(page), { ...saved, revision: 11, backup: rollback.exportedAt });
    const shell = (await fs.readFile('service-worker.js', 'utf8')).match(/const SHELL = \[([^\]]+)\];/)[1];
    const assets = [...shell.matchAll(/'([^']+)'/g)].map(match => match[1]);
    const cached = await page.evaluate(async files => {
      const key = (await caches.keys()).find(key => key.endsWith('-recovery'));
      const cache = await caches.open(key);
      return Promise.all(files.map(async file => {
        const response = await cache.match(file);
        return [...new Uint8Array(await crypto.subtle.digest('SHA-256', await response.arrayBuffer()))];
      }));
    }, assets);
    const expectedHashes = await Promise.all(assets.map(async asset => createHash('sha256')
      .update(await fs.readFile(asset === './' ? 'index.html' : asset)).digest('hex')));
    assert.deepEqual(cached.map(bytes => Buffer.from(bytes).toString('hex')), expectedHashes);
    assert.deepEqual(errors, []);

    // A real old shell is incompatible with the version fence on the same origin.
    await ctx.setOffline(false);
    await page.evaluate(async () => {
      await (await navigator.serviceWorker.getRegistration()).unregister();
    });
    await page.close();
    await other.close();
    serveOld = true;
    const old = await ctx.newPage();
    await old.goto(url);
    await old.locator('#storage-error').getByText(/Не удалось открыть данные/).waitFor();
    assert.equal(await databaseVersion(old), 3);
    assert(await old.locator('#workout-date').isDisabled());
    console.log('PASS: W1 verified backup, blocked cancellation, stale archive, atomic quota abort, model v3/full JSON v9 and offline compatible rollback.');
  } finally {
    if (browser) await browser.close();
    server.close();
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
