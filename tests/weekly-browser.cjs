'use strict';

const assert = require('node:assert/strict');
const {openDetails}=require('./log-ui.cjs');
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
    const bytes = await fs.readFile(file);
    res.writeHead(200, { 'Content-Type': mime[path.extname(file)] || 'application/octet-stream' }).end(bytes);
  } catch { if (!res.headersSent) res.writeHead(404); res.end(); }
});

async function main() {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const url = 'http://127.0.0.1:' + server.address().port;
  const browser = await chromium.launch({ channel: process.env.HYBRID_BROWSER || 'chrome', headless: true, chromiumSandbox: true });
  const errors = [];
  const shots = process.env.HYBRID_WEEKLY_SCREENSHOTS;
  if (shots) await fs.mkdir(shots, { recursive: true });

  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  context.setDefaultTimeout(7500);
  const page = await context.newPage();
  const ready = view => view.waitForFunction(() => !document.querySelector('#workout-date').disabled &&
    navigator.serviceWorker.controller);
  const observe = view => view.on('pageerror', error => errors.push(error.message));
  const nav = (view, name) => view.locator('[data-view="' + name + '"]').click();
  const snapshot = view => view.evaluate(() => Hybrid.db.snapshot());
  const confirm = view => view.locator('#weekly-confirm').click();
  const waitMessage = (view, phrase) => view.waitForFunction(text => document.querySelector('#weekly-message').textContent === text, phrase);
  const block = () => page.locator('#quick-blocks [data-section=lower]').click();
  const field = key => page.locator('#compact-entry [data-field=' + key + ']');
  const screenshot = async (view, name) => {
    assert(await view.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    if (shots) {
      await view.evaluate(() => window.scrollTo(0, 0));
      await view.screenshot({ path: path.join(shots, name + '.png'), fullPage: true, animations: 'disabled' });
    }
  };

  async function checkDockOnPlan() {
    await nav(page, 'plan');
    const before = await page.evaluate(() => {
      const viewport = window.visualViewport;
      Object.defineProperty(viewport, 'height', { configurable: true, value: 590 });
      Object.defineProperty(viewport, 'offsetTop', { configurable: true, value: 30 });
      document.querySelector('#plan-view').style.minHeight = '1800px';
      window.scrollTo(0, 900);
      viewport.dispatchEvent(new Event('resize'));
      const dock = document.querySelector('.dock-shell');
      return { bottom: dock.getBoundingClientRect().bottom, visibleEnd: viewport.height + viewport.offsetTop, y: scrollY };
    });
    try {
      assert(before.y > 0);
      assert(before.bottom <= before.visibleEnd, 'W5 dock must stay inside the visual viewport after scrolling');
      await nav(page, 'stats');
      await nav(page, 'history');
      await nav(page, 'today');
    } finally {
      await page.evaluate(() => {
        document.querySelector('#plan-view').style.minHeight = '';
        delete visualViewport.height;
        delete visualViewport.offsetTop;
        visualViewport.dispatchEvent(new Event('resize'));
      });
    }
  }

  async function exchangePlans() {
    const exchange = await browser.newContext({ viewport:{width:390,height:844}, acceptDownloads:true });
    exchange.setDefaultTimeout(7500);
    try {
      const view = await exchange.newPage();
      observe(view);
      await view.goto(url);
      await ready(view);
      await view.evaluate(()=>Hybrid.db.catalog([Hybrid.backup.validateDefinition({
        id:'dip',name:'Отжимания на брусьях',fields:['weightKg','reps'],distanceUnit:'m',volumeEnabled:false,status:'hidden'
      })]));
      await view.reload();
      await ready(view);
      const file = JSON.parse(await fs.readFile(path.join(root,'examples/weekly-plan.v1.json'),'utf8'));
      file.weekStart = await view.evaluate(()=>Hybrid.weeklyPlan.shiftDay(Hybrid.weeklyPlan.weekStart(),7));
      await nav(view,'plan');
      await view.locator('#weekly-add').click();
      assert.equal(await view.locator('#weekly-goals-input option[value=dip]').count(),0);
      const newGoal=view.locator('#weekly-goals-input > :last-child');
      await newGoal.locator('select').first().selectOption('press');
      assert.match(await newGoal.innerText(),/Общий вес, кг/);
      await newGoal.locator('select').first().selectOption('interval-run');
      assert.equal(await newGoal.locator('[data-goal-field=mode]').inputValue(),'sprints');
      await newGoal.locator('[data-goal-field=mode]').selectOption('timer');
      assert.equal(await newGoal.locator('[data-goal-field=work]').count(),1);
      assert.equal(await newGoal.locator('[data-goal-field=rest]').count(),1);
      assert.equal(await newGoal.locator('[data-goal-field=weight]').count(),0);
      await view.getByRole('button',{name:'Удалить цель',exact:true}).click();
      await nav(view,'data');
      await openDetails(view,'#plan-exchange');
      const input = view.locator('#weekly-import'), apply = view.locator('#weekly-import-confirm');
      const status = view.locator('#weekly-exchange-message');
      const upload = value => input.setInputFiles({name:'plan.json',mimeType:'application/json',
        buffer:Buffer.from(JSON.stringify(value))});
      const initial = await snapshot(view);
      for(const [invalid,message] of [
        [{...file,schemaVersion:9},/Версия JSON/],
        [{...file,goals:[{...file.goals[0],exerciseId:'guess'}]},/актуального каталога/],
        [{...file,goals:[{...file.goals[1],exerciseId:'squat'}]},/актуального каталога/],
        [{...file,goals:[{...file.goals[1],exerciseId:'bench'}]},/актуального каталога/],
        [{...file,goals:[{...file.goals[2],exerciseId:'dip'}]},/актуального каталога/],
        [{...file,goals:[{...file.goals[0],intensity:{weightKg:-1,basis:'total'}}]},/число/]
      ]) {
        await upload(invalid);
        await status.getByText(message).waitFor();
        assert.equal(await apply.count(),0);
        assert.deepEqual(await snapshot(view),initial);
      }
      await upload(file);
      await apply.waitFor();
      assert.equal(await view.locator('#weekly-import-preview li').count(),13);
      assert.deepEqual(await snapshot(view),initial);
      await apply.click();
      await status.getByText('План импортирован.',{exact:true}).waitFor();
      const first=await snapshot(view);
      assert.deepEqual(first.plans[0].revisions[0].goals,file.goals);
      assert.equal(first.plans[0].weekStart,file.weekStart);
      const [download]=await Promise.all([view.waitForEvent('download'),view.locator('#weekly-export').click()]);
      const exported=JSON.parse(await fs.readFile(await download.path(),'utf8'));
      assert.deepEqual(exported,file);
      await upload(exported);
      await apply.click();
      await status.getByText('Такой план уже утверждён.',{exact:true}).waitFor();
      assert.deepEqual(await snapshot(view),first);
      await upload({...file,plannedSessions:4});
      await apply.click();
      await status.getByText('План импортирован.',{exact:true}).waitFor();
      const modified=await snapshot(view);
      assert.equal(modified.plans[0].revisions.length,2);
      assert.deepEqual(modified.plans[0].revisions[0],first.plans[0].revisions[0]);
      assert.equal(modified.plans[0].revisions[1].plannedSessions,4);
      const current = await view.evaluate(()=>Hybrid.weeklyPlan.weekStart());
      await view.evaluate(()=>{
        const put=IDBObjectStore.prototype.put;
        IDBObjectStore.prototype.put=function(value,key){
          // Fail after the current week's plan write has been queued.
          if(key==='references'){
            IDBObjectStore.prototype.put=put;
            throw new DOMException('Synthetic plan quota failure','QuotaExceededError');
          }
          return put.call(this,value,key);
        };
      });
      await upload({...file,weekStart:current});
      await apply.click();
      await view.locator('#storage-error').getByText(/Synthetic plan quota failure/).waitFor();
      const after=await snapshot(view);
      for(const key of ['plans','history','catalog','preferences','references','revision'])
        assert.deepEqual(after[key],modified[key]);
      console.log('PASS: weekly plan JSON preview, A–F, version/catalog/intensity, round trip, revisions and atomic failure.');
    } finally { await exchange.close(); }
  }

  async function consolidation() {
    const isolated=await browser.newContext({viewport:{width:390,height:844},acceptDownloads:true});
    isolated.setDefaultTimeout(7500);
    try {
      const view=await isolated.newPage();
      observe(view);
      await view.goto(url);
      await ready(view);
      const start=await view.evaluate(async()=>{
        const {model,db,weeklyPlan,recording}=Hybrid;
        const date=model.today();
        const week=weeklyPlan.weekStart(date);
        const workout={...model.empty(),id:'ux-workout',date,completedAt:date+'T08:00:00Z'};
        workout.sections.find(section=>section.id==='upper').exercises.push({
          id:'bench-entry',exerciseId:'bench',name:'Жим лёжа',note:'',recording:recording.resolve({id:'bench'}),
          records:[{id:'below',weightKg:75,reps:5},{id:'exact',weightKg:80,reps:15},
            {id:'above',weightKg:82.5,reps:10},{id:'unknown',reps:5}]
        });
        await db.import([model.validate(workout,true)]);
        const revision=(target,index)=>({id:'ux-r'+index,status:'approved',plannedSessions:2,createdAt:date+'T09:00:00Z',
          goals:[{exerciseId:'bench',block:'upper',metric:'reps',target,intensity:{weightKg:80,basis:'total'}}]});
        await db.weekly({plans:[{id:'current',weekStart:week,revisions:[revision(40,1),revision(25,2),revision(20,3)]},
          {id:'next',weekStart:weeklyPlan.shiftDay(week,7),revisions:[revision(30,4)]}]});
        return week;
      });
      await view.reload();
      await ready(view);
      await nav(view,'plan');
      const progress=view.locator('.weekly-goal-group .ui-progress');
      const checkBar=async(value,label)=>{
        assert.equal(await progress.evaluate(bar=>bar.value),value);
        assert.equal(await progress.getAttribute('aria-valuetext'),label);
      };
      assert.equal(await view.locator('#weekly-form').isVisible(),false);
      assert.equal(await view.locator('#weekly-history').isVisible(),false);
      assert.deepEqual(await view.locator('.weekly-summary .weekly-line strong').allTextContents(),['1 / 2','1 / 1']);
      assert.deepEqual(await view.locator('.weekly-goal-group .weekly-line strong').allTextContents(),
        ['35 / 20 · 175%','25 / 20 · 125%']);
      await checkBar(100,'125%');
      await openDetails(view,'.weekly-history');
      await view.locator('#weekly-revisions').selectOption('ux-r2');
      await checkBar(100,'100%');
      await view.locator('#weekly-revisions').selectOption('ux-r1');
      await checkBar(62.5,'62,5%');
      await view.locator('#weekly-next').click();
      await checkBar(0,'0%');
      await view.locator('#weekly-current').click();

      const before=await snapshot(view);
      await nav(view,'data');
      await openDetails(view,'#plan-exchange');
      await view.locator('#weekly-export-week').selectOption(start);
      await view.locator('#weekly-export-edition').selectOption('ux-r2');
      const downloadJSON=async selector=>{
        const [file]=await Promise.all([view.waitForEvent('download'),view.locator(selector).click()]);
        return JSON.parse(await fs.readFile(await file.path(),'utf8'));
      };
      const single=await downloadJSON('#weekly-export');
      assert.equal(single.schemaVersion,1);
      assert.deepEqual(single.goals,before.plans[0].revisions[1].goals);
      const all=await downloadJSON('#weekly-export-all');
      assert.equal(all.kind,'weekly-plans');
      assert.deepEqual(all.plans,before.plans);
      await openDetails(view,'#data-view details:has(#analytics-export)');
      const data=await downloadJSON('#analytics-export');
      assert.equal(data.kind,'analytics');
      assert.deepEqual(data.history,before.history);
      const execution=data.planExecution.find(item=>item.weekStart===start).revisions[2];
      assert.equal(execution.goals[0].onTarget.fact,25);
      assert.equal(execution.goals[0].percent,175);
      assert.equal(execution.completedGoals.fact,1);
      const analytics=data.progress.exercises.find(item=>item.exerciseId==='bench').periods[0];
      const benchWeight=analytics.metrics.find(item=>item.id==='weight');
      assert(benchWeight.series.some(series=>series.points.some(point=>point.value===82.5)));
      await view.locator('#import-file').setInputFiles({name:'analytics.json',mimeType:'application/json',
        buffer:Buffer.from(JSON.stringify(data))});
      await view.locator('#import-preview').getByText(/Для восстановления выбери резервную копию/).waitFor();
      assert.equal(await view.locator('#confirm-import').count(),0);
      assert.deepEqual(await snapshot(view),before);

      await nav(view,'plan');
      await openDetails(view,'#weekly-management');
      view.once('dialog',dialog=>dialog.dismiss());
      await view.locator('#weekly-delete').click();
      assert.deepEqual(await snapshot(view),before);

      await view.evaluate(()=>{
        const put=IDBObjectStore.prototype.put;
        IDBObjectStore.prototype.put=function(value,key){
          if(key==='plans'&&!value.some(plan=>plan.id==='current')){
            IDBObjectStore.prototype.put=put;
            throw new DOMException('Synthetic delete failure','QuotaExceededError');
          }
          return put.call(this,value,key);
        };
      });
      view.once('dialog',dialog=>dialog.accept());
      await view.locator('#weekly-delete').click();
      await view.locator('#storage-error').getByText(/Synthetic delete failure/).waitFor();
      const failed=await snapshot(view);
      for(const key of ['plans','history','catalog','preferences','references','revision'])assert.deepEqual(failed[key],before[key]);

      await view.reload();
      await ready(view);
      await nav(view,'plan');
      await openDetails(view,'#weekly-management');
      view.once('dialog',dialog=>dialog.accept());
      await view.locator('#weekly-delete').click();
      await waitMessage(view,'План и его редакции удалены.');
      const after=await snapshot(view);
      assert.deepEqual(after.plans,before.plans.filter(plan=>plan.weekStart!==start));
      for(const key of ['history','catalog','preferences','references'])assert.deepEqual(after[key],before[key]);
      assert.equal(after.revision,before.revision+1);
      console.log('PASS: collapsed W5 controls, zero/partial/full/over-target progress, three JSON exports and atomic plan deletion.');
    } finally { await isolated.close(); }
  }

  observe(page);
  try {
    await page.goto(url);
    await ready(page);
    await checkDockOnPlan();
    await exchangePlans();
    await consolidation();
    await page.goto(url);
    await ready(page);
    const start = await page.evaluate(async () => {
      const current = Hybrid.weeklyPlan.weekStart();
      const seed = Hybrid.model.empty();
      seed.date = Hybrid.weeklyPlan.shiftDay(current, -1);
      seed.completedAt = seed.date + 'T09:00:00Z';
      seed.id = 'baseline';
      seed.sections.find(section => section.id === 'lower').exercises.push({
        id: 'old-lift', exerciseId: 'front-squat', name: 'Фронтальный присед', note: '',
        records: [{ id: 'old-set', weightKg: 100, reps: 3 }]
      });
      await Hybrid.db.import([Hybrid.model.validate(seed, true)]);
      return current;
    });
    await page.reload();
    await ready(page);
    await nav(page, 'plan');
    await page.waitForFunction(()=>navigator.serviceWorker.controller);
    await page.locator('#weekly-report').getByText('План на эту неделю ещё не подтверждён.').waitFor();
    const aborted = await page.evaluate(async () => {
      const before = await Hybrid.db.snapshot();
      const put = IDBObjectStore.prototype.put;
      IDBObjectStore.prototype.put = function(value, key) {
        if (key === 'plans') throw new DOMException('Test quota failure', 'QuotaExceededError');
        return put.call(this, value, key);
      };
      let rejected = false;
      try {
        await Hybrid.db.weekly({plans:[{id:'abort-plan',weekStart:Hybrid.weeklyPlan.weekStart(),
          revisions:[{id:'abort-revision',status:'approved',plannedSessions:0,createdAt:new Date().toISOString(),
            goals:[{block:'lower',exerciseId:'squat',metric:'reps',target:10}]}]}]});
      } catch (error) { rejected = error.name === 'QuotaExceededError'; }
      finally { IDBObjectStore.prototype.put = put; }
      const version = await Hybrid.db.open({protocol:5});
      const after = await Hybrid.db.snapshot();
      return { rejected, version, sameSnapshot:JSON.stringify(before)===JSON.stringify(after) };
    });
    assert.deepEqual(aborted,{rejected:true,version:3,sameSnapshot:true});
    await page.reload();
    await ready(page);
    await nav(page, 'plan');
    await page.locator('#weekly-sessions').fill('3');
    await page.locator('#weekly-add').click();
    await page.locator('#weekly-goals-input select[required]').selectOption('front-squat');
    await page.locator('[data-goal-field=target]').fill('15');
    await page.locator('[data-goal-field=weight]').fill('80');
    await confirm(page);
    await waitMessage(page, 'План подтверждён.');
    const saved = await snapshot(page);
    assert.equal(saved.plans[0].revisions.length, 1);
    assert.equal(await page.evaluate(()=>Hybrid.db.version()), 6);
    assert.deepEqual(saved.plans[0].revisions[0].goals[0].intensity, {weightKg:80,basis:'total'});
    assert.equal(await page.evaluate(async()=>Hybrid.fullBackup.build(await Hybrid.db.snapshot(),new Date().toISOString()).storageVersion),6);
    assert.equal(saved.references.find(ref => ref.exerciseId === 'front-squat').thresholdWeightKg, 80);
    await screenshot(page, '01-plan-mobile');

    await nav(page, 'today');
    await block();
    assert.equal(await page.locator('#weekly-hint button').getAttribute('aria-expanded'), 'false');
    await page.locator('#weekly-hint button').click();
    await page.locator('#weekly-hint-body').getByText(/15 \/ 0 \/ 15/).waitFor();
    await page.locator('#add-exercise').click();
    await page.locator('.picker-option-row[data-exercise-id=front-squat] .exercise-option').first().click();
    await page.locator('#timer-toggle').click();
    for (const [weight, reps] of [[70, 5], [80, 4]]) {
      await field('weightKg').fill(String(weight));
      await field('reps').fill(String(reps));
      await page.locator('#compact-save').click();
      await page.waitForFunction(() => !document.querySelector('#compact-entry').hasAttribute('data-saving'));
    }
    await page.locator('#weekly-hint-body').getByText(/15 \/ 4 \/ 11/).waitFor();
    await screenshot(page, '02-block-hint');
    await page.locator('#weekly-hint button').click();
    await page.locator('#weekly-hint-body').waitFor({ state: 'hidden' });
    assert.equal((await snapshot(page)).preferences.collapsedHint, true);
    await page.locator('#finish').click();
    await page.locator('#history-view').waitFor();
    await nav(page, 'plan');
    const goal=page.locator('.weekly-goal-group .weekly-goal');
    assert.deepEqual(await goal.locator('.weekly-line strong').allTextContents(),['9 / 15 · 60%','4 / 15 · 26,67%']);
    assert.equal(await goal.locator('progress').getAttribute('aria-valuetext'),'26,67%');
    await openDetails(page,'.weekly-goal-detail');
    await page.getByText('Ниже цели · 5 (55,56%)', { exact: true }).waitFor();
    const weeklyFacts = await page.locator('.weekly-summary .weekly-line strong').allTextContents();
    assert.deepEqual(weeklyFacts, ['1 / 3','0 / 1']);
    const after = await snapshot(page);
    assert.equal(after.history.length, 2);
    assert.deepEqual(after.history.find(workout => workout.date >= start).sections.find(section => section.id === 'lower')
      .exercises[0].records.map(record => record.weightKg), [70, 80]);

    await page.locator('#weekly-next').click();
    await page.locator('#weekly-copy').click();
    assert.equal(await page.locator('#weekly-sessions').inputValue(), '3');
    assert.equal((await snapshot(page)).plans.length, 1);
    await page.locator('#weekly-sessions').fill('2');
    await confirm(page);
    await waitMessage(page, 'План подтверждён.');
    assert.equal((await snapshot(page)).plans.length, 2);
    assert.equal((await snapshot(page)).references.some(ref => ref.weekStart > start), false);
    await page.setViewportSize({ width: 1040, height: 900 });
    await screenshot(page, '03-next-plan-desktop');

    const other = await context.newPage();
    observe(other);
    await other.goto(url);
    await ready(other);
    await nav(other, 'plan');
    await page.locator('#weekly-current').click();
    await openDetails(page,'#weekly-management');
    await page.locator('#weekly-sessions').fill('4');
    await page.locator('[data-goal-field=target]').first().fill('20');
    await confirm(page);
    await waitMessage(page, 'План подтверждён.');
    await page.getByText('Сравнить первоначальный и актуальный планы', {exact:true}).click();
    const comparison = page.locator('.weekly-editions');
    assert.deepEqual(await comparison.locator('.weekly-goal .weekly-metrics dd').allTextContents(),
      ['15','9','6','60%','-6','20','9','11','45%','-11']);
    await openDetails(other,'#weekly-management');
    await other.locator('#weekly-sessions').fill('5');
    await confirm(other);
    await other.waitForFunction(() => document.querySelector('#conflict-status')?.textContent.includes('Отдельная копия сохранена'));
    assert.equal((await snapshot(page)).plans.find(plan => plan.weekStart === start).revisions.at(-1).plannedSessions, 4);
    other.on('dialog', dialog => dialog.accept());
    await other.getByRole('button', { name: 'Загрузить актуальные данные' }).click();
    await other.locator('#storage-error').waitFor({ state: 'hidden' });
    await nav(other, 'data');
    await other.getByRole('button', { name: 'Открыть план', exact: false }).click();
    assert.equal(await other.locator('#weekly-sessions').inputValue(), '5');
    assert.equal((await snapshot(other)).plans.find(plan => plan.weekStart === start).revisions.at(-1).plannedSessions, 4);
    await confirm(other);
    await waitMessage(other, 'План подтверждён.');
    const recovered = await snapshot(other);
    assert.equal(recovered.plans.find(plan => plan.weekStart === start).revisions.at(-1).plannedSessions, 5);
    assert.deepEqual(recovered.references, saved.references);
    await other.getByText('История планов', { exact: true }).click();
    await other.locator('#weekly-revisions').selectOption({ index: 2 });
    assert.equal(await other.locator('.weekly-summary .weekly-line strong').first().textContent(), '1 / 3');
    assert.equal(await other.locator('#weekly-form').isHidden(), true);

    await other.locator('#weekly-next').click();
    await openDetails(other,'#weekly-management');
    await other.locator('#weekly-goals-input button[aria-label="Удалить цель"]').click();
    const activeIds=await other.evaluate(()=>[...Hybrid.activeExerciseIds].sort());
    const exercises = [['barbell-snatch','skill'],['trap-bar-deadlift','lower'],['bench','upper'],['trap-bar-farmer-carry','capacity'],
      ['interval-run','anaerobic'],['run','endurance'],
      ['explosive-barbell-lift','skill'],[await other.evaluate(()=>Hybrid.muscleUpId),'skill']];
    for (const [id, block] of exercises) {
      await other.locator('#weekly-add').click();
      const entry = other.locator('.weekly-goal-input').last();
      assert.deepEqual(await entry.locator('select[required] option').evaluateAll(options=>
        options.map(option=>option.value).filter(Boolean).sort()),activeIds);
      await entry.locator('select[required]').selectOption(id);
      if (block === 'anaerobic') {
        await entry.locator('[data-goal-field=mode]').selectOption('timer');
        await entry.locator('[data-goal-field=workSpeed]').fill('14');
        await entry.locator('[data-goal-field=restSpeed]').fill('0');
      }
      await entry.locator('[data-goal-field=target]').fill('10');
      if (block === 'anaerobic') {
        await entry.locator('[data-goal-field=work]').fill('30');
        await entry.locator('[data-goal-field=rest]').fill('15');
      }
      if (block === 'skill' && id !== 'barbell-snatch') {
        assert.match(await entry.innerText(),/Успешные повторения/);
        await entry.locator('[data-goal-field=weight]').fill(id==='explosive-barbell-lift'?'50':'0');
      }
      if (block === 'endurance') await entry.locator('[data-goal-field=speed]').fill('10');
    }
    await confirm(other);
    await waitMessage(other, 'План подтверждён.');
    const next = (await snapshot(other)).plans.find(plan => plan.weekStart > start);
    assert.deepEqual(next.revisions.at(-1).goals.map(goal=>[goal.exerciseId,goal.block]),exercises);
    assert.equal(next.revisions[0].goals[0].exerciseId,'front-squat');
    assert.equal(next.revisions.at(-1).goals.some(goal=>goal.exerciseId==='front-squat'),false);
    assert.deepEqual(next.revisions.at(-1).goals[4].intensity,{workMs:30000,restMs:15000,workSpeedKmh:14,restSpeedKmh:0});
    assert.equal(next.revisions.at(-1).goals[5].mode,'treadmill');
    assert.deepEqual(next.revisions.at(-1).goals.slice(6).map(goal=>goal.intensity),
      [{weightKg:50,basis:'total'},{weightKg:0,basis:'added'}]);
    await screenshot(other, '04-all-blocks');
    const obsolete = await other.evaluate(async () => {
      try { await Hybrid.db.open({protocol:5}); return false; }
      catch (error) { return error.message.includes('версия хранилища не поддерживается'); }
    });
    assert.equal(obsolete,true);
    await context.setOffline(true);
    await page.reload();
    await ready(page);
    await block();
    assert.equal(await page.locator('#weekly-hint button').getAttribute('aria-expanded'), 'false');
    await nav(page, 'plan');
    await page.locator('.weekly-summary').waitFor();
    assert.deepEqual(errors, []);
    console.log('PASS: weekly plan, 21/80, live block hints, frozen thresholds, revisions, conflict replay and offline reload.');
  } finally {
    await context.close();
    await browser.close();
    server.close();
  }
}

main().catch(error => { console.error(error); server.close(); process.exitCode = 1; });
