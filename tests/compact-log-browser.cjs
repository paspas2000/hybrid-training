const { waitForAsync } = require('./storage-wait.cjs');
const {openRecord,beginEntry}=require('./log-ui.cjs');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { chromium } = require('playwright');

const root = path.resolve(__dirname, '..');
const mime = { '.html':'text/html', '.css':'text/css', '.js':'text/javascript', '.json':'application/json', '.svg':'image/svg+xml', '.png':'image/png' };
const cases = [
 { block:'lower', id:'front-squat', name:'Фронтальный присед', file:'barbell', fields:{weightKg:'60',reps:'5',sets:'2'}, saved:{weightKg:60,reps:5,sets:2,weightBasis:'total'} },
 { block:'capacity', id:'farmer', name:'Фермерская прогулка', file:'carry', fields:{weightKg:'24',distanceM:'42'}, saved:{weightKg:24,distanceM:42,weightBasis:'perImplement'} },
 { block:'anaerobic', id:'burpee', name:'Бёрпи', file:'burpee', fields:{reps:'12',durationSec:'0:49'}, saved:{reps:12,durationSec:49} },
 { block:'endurance', id:'run', name:'Бег', file:'run', fields:{durationSec:'18:27',distanceM:'2350'}, saved:{durationSec:1107,distanceM:2350} }
];
const extras = [
 {block:'upper',id:'pullup',name:'Подтягивания',fieldNames:['reps','addedWeightKg','sets']},
 {block:'capacity',id:'loaded-hold',name:'Удержание груза',fieldNames:['weightKg','durationSec'],round:1},
 {block:'skill',id:'explosive-pushup',name:'Взрывные отжимания',fieldNames:['reps']}
];

(async()=>{
 const server=http.createServer(async(req,res)=>{
  const file=path.resolve(root,'.'+new URL(req.url,'http://localhost').pathname.replace(/^\/$/,'/index.html'));
  if(!file.startsWith(root+path.sep)){res.writeHead(403).end();return}
  try{
   const data=await fs.readFile(file);
   res.writeHead(200,{'Content-Type':mime[path.extname(file)]||'application/octet-stream'}).end(data);
  }catch{res.writeHead(404).end()}
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 let browser;
 try{
  browser=await chromium.launch({channel:process.env.HYBRID_BROWSER||'chrome',headless:true, chromiumSandbox: true});
  const context=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
  const page=await context.newPage(),errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  await page.goto('http://127.0.0.1:'+server.address().port);
  const waitReady=()=>page.waitForFunction(()=>!document.querySelector('#workout-date').disabled);
  await waitReady();
  await page.evaluate(async fixtures=>{
   const workout=Hybrid.model.empty();
   for(const {block,id,name,round,saved} of fixtures){
    const exercise={id:'fixture-'+id,exerciseId:id,name,note:'',
     recording:Hybrid.recording.resolve({id}),records:[{id:'record-'+id,note:'',...(round?{circuitRound:round}:{})}]};
    if(saved){
     exercise.records=[.85,.92,1].map((factor,index)=>({
      id:'sample-'+id+'-'+index,note:'',
      ...Object.fromEntries(Object.entries(saved).map(([field,value])=>[
       field,typeof value==='number'&&!['sets','reps'].includes(field)?Math.round(value*factor):value
      ]))
     }));
    }
    if(round){
     exercise.groupId='fixture-circuit';
     workout.groups.push({id:exercise.groupId,name:'Комплекс',sectionId:block,note:'',entryMode:'rounds',order:[exercise.id]});
     workout.order.push('g:'+exercise.groupId);
    }else workout.order.push('e:'+exercise.id);
    workout.sections.find(section=>section.id===block).exercises.push(exercise);
   }
   await Hybrid.db.draft(workout);
  },[...cases,...extras]);
  await page.reload();
  await waitReady();
  const panel=page.locator('#compact-entry'),select=page.locator('#compact-exercise');
  const field=key=>panel.locator('[data-field='+key+']');
  const rowsFor=id=>page.locator('[data-item="fixture-'+id+'"] .record-row');
  const roundRows=page.locator('#group-list [data-group="fixture-circuit"] .record-row');
  async function assertRows(rows,ids){
   assert.deepEqual(await rows.evaluateAll(nodes=>nodes.map(node=>node.dataset.record)),ids);
  }
  async function open(id,exercise){
   const chip=page.locator('#workspace-blocks [data-section='+id+']');
   if(await chip.isVisible())await chip.click();
   else await page.locator('#quick-blocks [data-section='+id+']').click();
   assert.equal(await chip.getAttribute('aria-pressed'),'true');
   await beginEntry(page);
   await select.waitFor();
   assert(await select.isEnabled(),'Селектор должен быть доступен после открытия блока '+id);
   await select.selectOption('fixture-'+exercise);
  }
  async function stored(id,expected,length=1){
   const snapshot=await waitForAsync(page, async({id,expected,length})=>{
    const draft=(await Hybrid.db.read()).draft;
    const records=draft?.sections.flatMap(section=>section.exercises).find(exercise=>exercise.exerciseId===id)?.records;
    if(records?.length!==length||!records.every(Hybrid.model.isActual))return false;
    const record=records.at(-1);
    if(!Object.entries(expected).every(([key,value])=>String(record[key])===String(value)))return false;
    return records.map(item=>item.id);
   },{id,expected,length});
   return snapshot.jsonValue();
  }
  const output=process.env.HYBRID_SCREENSHOT_DIR||os.tmpdir();
  await fs.mkdir(output,{recursive:true});
  for(const item of cases){
   await open(item.block,item.id);
   const rows=rowsFor(item.id);
   const sampleIds=[0,1,2].map(index=>'sample-'+item.id+'-'+index);
   assert.equal(await page.locator('#group-list input').count(),0);
   await assertRows(rows,sampleIds);
   assert.equal(await rows.and(page.locator('.latest-record')).getAttribute('data-record'),sampleIds.at(-1));
   if(item.id==='front-squat')assert.deepEqual(await rows.locator('td:last-child').allTextContents(),['2','2','2']);
   if(item.id==='farmer'){
    await assertRows(roundRows,['record-loaded-hold']);
    assert.match(await roundRows.innerText(),/Пусто/);
   }
   assert.match(await select.locator('option:checked').innerText(),new RegExp(item.name));
   assert.deepEqual(await panel.locator('[data-field]').evaluateAll(nodes=>nodes.map(node=>node.dataset.field).sort()),Object.keys(item.fields).sort());
   if(item.id==='farmer')assert.match(await field('weightKg').locator('..').innerText(),/Вес одной гири, кг/);
   if(item.id==='run')assert.match(await field('distanceM').locator('..').innerText(),/Дистанция, м/);
   if(item.fields.sets)await panel.locator('#compact-group summary').click();
   for(const [key,value] of Object.entries(item.fields))await field(key).fill(value);
   if(item.id==='front-squat'){
    await open('skill','explosive-pushup');
    await open(item.block,item.id);
    await assertRows(rows,sampleIds);
    for(const [key,value] of Object.entries(item.fields))assert.equal(await field(key).inputValue(),value);
    for(const width of [320,390,768,1280]){
     await page.setViewportSize({width,height:844});
     await page.waitForFunction(()=>Number.parseFloat(document.documentElement.style.getPropertyValue('--entry-height'))===
      Math.ceil(document.querySelector('#compact-entry').getBoundingClientRect().height));
     const geometry=await page.evaluate(()=>{
      const scroll=document.scrollingElement,entry=document.querySelector('#compact-entry').getBoundingClientRect();
      scroll.scrollTop=scroll.scrollHeight;
      const tools=document.querySelector('.session-tools').getBoundingClientRect();
      const dock=document.querySelector('.dock-shell').getBoundingClientRect();
      scroll.scrollTop=0;
      return {fit:scroll.scrollWidth<=innerWidth&&entry.left>=0&&entry.right<=innerWidth,
       clearance:entry.top-tools.bottom,dockGap:dock.top-entry.bottom,
       size:[...document.querySelectorAll('#group-list .log-edit,#compact-exercise,#compact-fields input,#compact-save,#compact-repeat')]
        .every(node=>{const box=node.getBoundingClientRect();return (box.width===0&&box.height===0)||box.width>=44&&box.height>=44})};
     });
     assert(geometry.fit&&geometry.clearance>=8&&geometry.dockGap>=4&&geometry.size,JSON.stringify({width,...geometry}));
    }
    await page.setViewportSize({width:390,height:844});
   }
   await page.evaluate(()=>window.scrollTo(0,0));
   await page.screenshot({path:path.join(output,`hybrid-compact-${item.file}.png`),animations:'disabled',scale:'css'});
   await page.waitForFunction(()=>!document.querySelector('#compact-entry').hasAttribute('data-saving'));
   if(item.block==='lower'&&!await panel.locator('#compact-group').evaluate(details=>details.open)){
    await panel.locator('#compact-group summary').click();
   }
   await panel.locator(item.block==='lower'?'#compact-save-group':'#compact-save').click();
   const savedIds=await stored(item.id,item.saved,4);
   assert.deepEqual(savedIds.slice(0,3),sampleIds);
   assert(!sampleIds.includes(savedIds[3]));
   await assertRows(rows,savedIds);
   assert.equal(await rows.and(page.locator('.latest-record')).getAttribute('data-record'),savedIds[3]);
  }
  await open('lower','front-squat');
  assert.equal(await field('weightKg').inputValue(),'60');
  await page.waitForFunction(()=>!document.querySelector('#compact-entry').hasAttribute('data-saving'));
  await panel.locator('#compact-save').click();
  const repeated={...cases[0].saved};delete repeated.sets;
  const barbellIds=await stored('front-squat',repeated,5);
  assert.equal(new Set(barbellIds).size,5);
  await assertRows(rowsFor('front-squat'),barbellIds);
  await field('weightKg').fill('66');
  const firstBarbell=page.locator('#group-list .record-row').first();
  const barbellEditor=await openRecord(page,firstBarbell);
  await barbellEditor.locator('[data-field=reps]').fill('6');
  await barbellEditor.locator('#record-save').click();
  await assertRows(rowsFor('front-squat'),barbellIds);
  assert.equal(await field('weightKg').inputValue(),'66');
  assert.equal(await firstBarbell.locator('td').nth(1).innerText(),'6');
  await openRecord(page,firstBarbell);
  await barbellEditor.locator('#record-delete').click();
  await page.getByText('Запись удалена.',{exact:false}).waitFor();
  await assertRows(rowsFor('front-squat'),barbellIds.slice(1));
  assert.deepEqual(await stored('front-squat',repeated,4),barbellIds.slice(1));
  await page.locator('#toast').getByRole('button',{name:'Вернуть',exact:true}).click();
  await assertRows(rowsFor('front-squat'),barbellIds);
  assert.deepEqual(await stored('front-squat',repeated,5),barbellIds);
  assert.equal(await field('weightKg').inputValue(),'66');
  await page.reload();await waitReady();
  if(await page.locator('#timer-recovery').isVisible())await page.locator('#discard-gap').click();
  await open('lower','front-squat');
  await assertRows(rowsFor('front-squat'),barbellIds);
  assert.equal(await firstBarbell.locator('td').nth(1).innerText(),'6');
  for(const {block,id,fieldNames,round} of extras){
   await open(block,id);
   assert.deepEqual(await panel.locator('[data-field]').evaluateAll(nodes=>nodes.map(node=>node.dataset.field)),fieldNames);
   if(!round)continue;
   assert.equal(await page.locator('#compact-round').innerText(),'Круг 1');
   assert.equal(await panel.locator('#compact-repeat').isVisible(),false);
   await field('durationSec').fill('1:90');
   assert.equal(await field('durationSec').evaluate(input=>input.checkValidity()),false);
   await field('durationSec').fill('0:31');
   await field('weightKg').fill('16');
   await page.waitForFunction(()=>!document.querySelector('#compact-entry').hasAttribute('data-saving'));
   await panel.locator('#compact-save').click();
   assert.deepEqual(await stored(id,{circuitRound:1,weightKg:16,durationSec:31}),['record-loaded-hold']);
   await assertRows(roundRows,['record-loaded-hold']);
   assert.equal(await field('durationSec').count(),0);
   assert.equal(await panel.locator('#compact-save').isVisible(),false);
   const roundRow=page.locator('#group-list .circuit-exercise .record-row');
   const editor=await openRecord(page,roundRow);
   await editor.locator('[data-field=durationSec]').fill('0:40');
   await editor.locator('#record-save').click();
   assert.deepEqual(await stored(id,{circuitRound:1,weightKg:16,durationSec:40}),['record-loaded-hold']);
   await assertRows(roundRows,['record-loaded-hold']);
  }
  assert.deepEqual(errors,[]);
  console.log('PASS: Compact Log profiles, responsive panel, retained input, repeats and round updates.');
 }finally{
  if(browser)await browser.close();
  server.close();
 }
})().catch(error=>{console.error(error);process.exitCode=1});
