const {openDetails}=require('./log-ui.cjs');
const { waitForAsync } = require('./storage-wait.cjs');
const {openRecord,beginEntry,writeResult}=require('./log-ui.cjs');
const {chromium}=require('playwright'),http=require('node:http'),fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
(async()=>{const root=process.cwd(),server=http.createServer((req,res)=>{let pathname=decodeURIComponent(new URL(req.url,'http://localhost').pathname);const file=path.join(root,pathname==='/'?'index.html':pathname);if(!file.startsWith(root+path.sep)){res.writeHead(403).end();return}fs.readFile(file,(err,data)=>{if(err){res.writeHead(404).end();return}res.setHeader('Content-Type',({'.js':'text/javascript','.html':'text/html','.css':'text/css','.svg':'image/svg+xml','.png':'image/png','.json':'application/json'})[path.extname(file)]||'text/plain');res.end(data)})});await new Promise(r=>server.listen(0,'127.0.0.1',r));let browser;try{browser=await chromium.launch({channel:process.env.HYBRID_BROWSER||'chrome',headless:true, chromiumSandbox: true});const context=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true});const page=await context.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));
await page.goto('http://127.0.0.1:'+server.address().port);await page.waitForFunction(()=>!document.querySelector('#workout-date').disabled);page.on('dialog',d=>d.accept());const open=async id=>{if(await page.locator('#back-blocks').isVisible())await page.locator('#back-blocks').click();await page.locator('.block-tile[data-section="'+id+'"]').click()};const picker=async()=>{await page.locator('#add-exercise').click()};const add=async name=>{await picker();await page.locator('#exercise-search').fill(name);await page.locator('.exercise-option').filter({hasText:name}).first().click()};
const expectedFolders=['skill','lower','upper','capacity','endurance'].map(id=>[id,[id]]);
const active=await page.evaluate(()=>({
  all:[...Hybrid.activeExerciseIds].sort(),
  blocks:Object.fromEntries(Hybrid.sections.map(section=>[section.id,Hybrid.catalogGroups
    .filter(group=>group.sectionId===section.id).flatMap(group=>group.exerciseIds).sort()]))
}));
const pickerIds=()=>page.locator('#exercise-options .picker-option-row')
  .evaluateAll(rows=>rows.map(row=>row.dataset.exerciseId).sort());
const optionIds=selector=>page.locator(selector+' option')
  .evaluateAll(options=>options.map(option=>option.value).filter(Boolean).sort());
for (const [id, groups] of expectedFolders) {
  await open(id);
  await picker();
  const currentGroups = page.locator('#exercise-options > .catalog-folder');
  assert.deepEqual(await currentGroups.evaluateAll(folders => folders.map(folder => folder.dataset.catalogGroup)), groups, id);
  assert.equal(await page.locator('.catalog-folder').count(), groups.length);
  assert.deepEqual(await pickerIds(),active.blocks[id],id);
  if (id === 'skill') assert.equal(await page.locator('[data-exercise-id="kb-rotational-swing"]').count(), 0);

  await page.locator('#close-picker').click();
}
await picker();
await page.locator('#picker-filters > summary').click();
await page.locator('#picker-section').selectOption('');
assert.deepEqual(await pickerIds(),active.all.filter(id=>id!=='interval-run'));
await page.locator('#close-picker').click();
await page.locator('[data-view=data]').click();
assert.deepEqual(await optionIds('#profile-exercise'),active.all);
await page.evaluate(()=>{
  const key='hybrid:interval-settings:'+new URL('.',location.href).pathname;
  localStorage.setItem(key,JSON.stringify({exercises:[{exerciseId:'jumping-jack',work:17,rest:4,rounds:2}]}));
});
await page.reload();
await page.waitForFunction(()=>!document.querySelector('#workout-date').disabled);
await open('anaerobic');await page.locator('#interval-entry-mode').selectOption('timer');
const intervalExercise=page.locator('#interval-exercises select').first();
assert.equal(await intervalExercise.inputValue(),'interval-run');
assert.deepEqual(await optionIds('#interval-exercises select'),['interval-run']);
await open('upper');await add('Тяга в наклоне');await beginEntry(page);
await page.locator('#compact-fields input').nth(1).fill('5');await page.locator('#compact-save').click();
await page.waitForFunction(()=>!document.querySelector('#compact-entry').hasAttribute('data-saving'));
await add('Армейский жим');
await writeResult(page,{weightKg:50,reps:5});
await page.waitForFunction(()=>!document.querySelector('#compact-entry').hasAttribute('data-saving'));
const pressEditor=await openRecord(page);
assert.match(await pressEditor.innerText(),/Общий вес, кг/);
await pressEditor.locator('[data-field=reps]').fill('6');
await page.locator('#record-save').click();
await page.locator('#finish').click();await page.waitForFunction(()=>!document.querySelector('#history-view').hidden);
const press=await page.evaluate(async()=>(await Hybrid.db.read()).history[0].sections
 .find(section=>section.id==='upper').exercises.find(e=>e.exerciseId==='press'));
assert.equal(press.recording.equipment,'barbell');
assert.equal(press.recording.weight,'total');
assert.deepEqual(press.records.map(r=>[r.weightKg,r.reps]),[[50,6]]);
const customId='row';
await page.locator('[data-view=data]').click();await openDetails(page,'#library-settings-panel');
await page.locator('#profile-exercise').selectOption(customId);
await page.locator('#profile-status').selectOption('hidden');await page.getByRole('button',{name:'Сохранить упражнение',exact:true}).click();
await page.getByText('Профиль сохранён. История не удалена.',{exact:true}).waitFor();await page.locator('[data-view=today]').click();
await open('upper');await picker();assert(!(await pickerIds()).includes(customId));await page.locator('#close-picker').click();
await open('capacity');await page.locator('#add-group').click();await page.locator('#group-name').fill('Два круга');assert(!(await page.locator('#group-rounds').isVisible()));await page.locator('#group-form button[type=submit]').click();
await page.locator('#exercise-search').fill('Фермерская прогулка');await page.locator('.exercise-option').click();assert(await page.locator('#picker').isVisible());await page.locator('.exercise-option').click();await page.locator('#exercise-search').fill('Фронтальный присед');await page.locator('.exercise-option').first().click();await page.locator('#close-picker').click();assert.equal(await page.locator('.circuit-exercise').count(),2);assert.equal(await page.locator('#picker-section').inputValue(),'capacity');
await beginEntry(page);
let rows=page.locator('.circuit-exercise');
const editRound=async (index,values)=>{
 const editor=await openRecord(page,rows.nth(index).locator('.record-row'));
 for(const [field,value] of Object.entries(values))await editor.locator('#record-editor-fields input').nth(Number(field)).fill(value);
 await page.locator('#record-save').click();
};
const roundResult=(index,field)=>rows.nth(index).locator('.record-row td').nth(field).innerText();
await editRound(0,{0:'24',1:'15'});await editRound(1,{0:'16',1:'10'});
await page.getByRole('button',{name:'Повторить круг',exact:true}).click();
assert.equal(await page.getByLabel('Круг комплекса').inputValue(),'2');assert.equal(await roundResult(0,0),'24');
await editRound(0,{1:'12'});
await page.getByLabel('Круг комплекса').selectOption('1');assert.equal(await roundResult(0,1),'15');
await page.getByLabel('Круг комплекса').selectOption('2');
await page.getByRole('button',{name:'Удалить круг',exact:true}).click();
await page.locator('#toast').getByRole('button',{name:'Вернуть',exact:true}).click();
await page.getByLabel('Круг комплекса').selectOption('2');assert.equal(await roundResult(0,1),'12');
await waitForAsync(page, async()=>(await Hybrid.db.read()).draft.sections.find(s=>s.id==='capacity').exercises[0].records.length===2);
const checkpoint=(await page.evaluate(()=>Hybrid.db.read())).draft.lifecycle;
assert.equal(checkpoint.activeBlock,'capacity');
await page.reload();await page.waitForFunction(()=>!document.querySelector('#workout-date').disabled);
await page.locator('#timer-recovery').waitFor();
assert(await page.locator('#finish').isDisabled());
await page.locator('#discard-gap').click();
await waitForAsync(page, async()=>(await Hybrid.db.read()).draft.lifecycle.state==='paused');
const recovered=(await page.evaluate(()=>Hybrid.db.read())).draft.lifecycle;
assert.equal(recovered.elapsedMs,checkpoint.elapsedMs);
assert.equal(recovered.elapsedIncomplete,checkpoint.elapsedIncomplete);
assert.equal(recovered.activeBlock,undefined);
await open('capacity');
assert.equal(await page.getByLabel('Круг комплекса').inputValue(),'2');assert.equal(await roundResult(0,1),'12');
await page.locator('#finish').click();await page.waitForFunction(()=>!document.querySelector('#history-view').hidden);let data=await page.evaluate(()=>Hybrid.db.read());assert.equal(data.history.length,2);const complex=data.history.find(w=>w.groups?.length);assert.equal(complex.groups[0].sectionId,'capacity');assert.equal(complex.groups[0].entryMode,'rounds');assert.equal(complex.sections.find(s=>s.id==='capacity').exercises[0].records.length,2);assert.equal(complex.sections.find(s=>s.id==='capacity').exercises[0].records[1].circuitRound,2);
const totals=await page.evaluate(h=>Hybrid.simpleStats.exercise(h,'trap-bar-farmer-carry',{period:'all'}),data.history);assert.equal(totals[0].metrics.distanceMSum,27);assert.equal(totals[0].metrics.setsCount,2);
await page.locator('.history-card').filter({hasText:'Два круга'}).locator('summary').click();await page.locator('.history-card').filter({hasText:'Два круга'}).getByRole('button',{name:'Редактировать',exact:true}).click();await open('capacity');await page.getByLabel('Круг комплекса').selectOption('1');await editRound(0,{1:'14'});await page.locator('#finish').click();await page.waitForFunction(()=>!document.querySelector('#history-view').hidden);

await page.locator('[data-view=data]').click();const downloadPromise=page.waitForEvent('download');await page.locator('#export').click();const backup=JSON.parse(fs.readFileSync(await(await downloadPromise).path(),'utf8'));assert.equal(backup.settings.catalog.find(d=>d.id===customId).status,'hidden');assert.equal(backup.schemaVersion,9);
// Legacy exports contain model v2 workouts. W2 lifecycle data requires export v9.
const legacyComplex={...structuredClone(complex),schemaVersion:2};
delete legacyComplex.lifecycle;
for(const version of [2,3]){const w={...legacyComplex,id:'old-v'+version};const old={app:'hybrid-training',schemaVersion:version,history:[w],catalog:[],templates:[],draft:null};await page.locator('#import-file').setInputFiles({name:'old.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(old))});await page.locator('#confirm-import').click();await page.getByText('Добавлено тренировок: 1.',{exact:true}).waitFor();await waitForAsync(page, async v=>(await Hybrid.db.read()).history.some(w=>w.id==='old-v'+v),version)}
const before=await page.evaluate(()=>Hybrid.db.read()),conflict={app:'hybrid-training',schemaVersion:8,history:[{...legacyComplex,id:'old-v2',note:'Конфликт'}]};await page.locator('#import-file').setInputFiles({name:'conflict.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(conflict))});await page.getByText('Конфликт: тренировки с одинаковым ID отличаются. Импорт отменён.',{exact:true}).waitFor();assert.equal(await page.locator('#confirm-import').count(),0);assert.deepEqual((await page.evaluate(()=>Hybrid.db.read())).history,before.history);
await page.evaluate(async()=>{
 const old=Hybrid.model.empty();
 old.id='older-catalog-record';
 old.completedAt=old.date+'T09:00:00Z';
 old.sections.find(section=>section.id==='lower').exercises.push({
  id:'old-squat',exerciseId:'squat',name:'Старый присед',note:'',
  records:[{id:'old-squat-set',weightKg:60,reps:5}]
 });
 await Hybrid.db.finish(Hybrid.model.validate(old,true));
});
await page.reload();
await page.waitForFunction(()=>!document.querySelector('#workout-date').disabled);
const stored=await page.evaluate(()=>Hybrid.db.read());
assert(stored.history.some(w=>w.sections.some(s=>s.exercises.some(e=>e.exerciseId===customId))));
assert(stored.history.some(w=>w.id==='older-catalog-record'));
const oldMetrics=await page.evaluate(()=>Hybrid.db.read().then(({history})=>
 Hybrid.analytics.progress(history,{block:'lower',exerciseId:'squat',metric:'reps',period:'all'}).points.map(point=>point.value)));
assert.deepEqual(oldMetrics,[5]);
await page.locator('[data-view=stats]').click();
await openDetails(page,'#stats-exercises-panel');
for(const [id,ids] of Object.entries(active.blocks)){
 await page.locator('[data-lab-block='+id+']').click();
 assert.deepEqual(await optionIds('#stats-exercise'),id==='lower'?[...ids,'squat'].sort():id==='capacity'?['front-squat',...ids]:ids,id);
}
await page.locator('[data-lab-block=lower]').click();
await page.getByText('Настройки графика',{exact:true}).click();
await page.locator('#stats-search').fill('Моя тяга');
assert.deepEqual(await optionIds('#stats-exercise'),[]);
assert.deepEqual((await page.evaluate(()=>Hybrid.db.read())).history,stored.history);
assert.equal(errors.length,0,errors.join('\n'));
console.log('PASS: active catalog in pickers and statistics, retained historical calculations, custom visibility, mixed complexes, per-round edits, backup and import.');
}finally{if(browser)await browser.close();server.close()}})().catch(e=>{console.error(e);process.exitCode=1});
