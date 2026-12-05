const {openDetails}=require('./log-ui.cjs');
const { waitForAsync } = require('./storage-wait.cjs');
const {writeResult}=require('./log-ui.cjs');
const {chromium}=require('playwright'),http=require('node:http'),fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
(async()=>{const root=process.cwd(),server=http.createServer((req,res)=>{let pathname=decodeURIComponent(new URL(req.url,'http://localhost').pathname);const file=path.join(root,pathname==='/'?'index.html':pathname);if(!file.startsWith(root+path.sep)){res.writeHead(403).end();return}fs.readFile(file,(err,data)=>{if(err){res.writeHead(404).end();return}res.setHeader('Content-Type',({'.js':'text/javascript','.html':'text/html','.css':'text/css','.svg':'image/svg+xml','.png':'image/png','.json':'application/json'})[path.extname(file)]||'text/plain');res.end(data)})});await new Promise(r=>server.listen(0,'127.0.0.1',r));let browser;try{browser=await chromium.launch({channel:process.env.HYBRID_BROWSER||'chrome',headless:true, chromiumSandbox: true});const context=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true});const page=await context.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));
const installClock=(ctx,start)=>ctx.addInitScript(initial=>{
 const NativeDate=Date;window.testTime=initial;
 window.Date=class extends NativeDate{
  constructor(...args){super(...(args.length?args:[window.testTime]))}
  static now(){return window.testTime}
 };
 Object.defineProperty(performance,'now',{value:()=>window.testTime-initial});
},start);
await installClock(context,Date.parse('2026-10-28T09:00:00Z'));
const url='http://127.0.0.1:'+server.address().port;await page.goto(url);await page.waitForFunction(()=>!document.querySelector('#workout-date').disabled&&document.querySelector('#quick-blocks .block-tile'));page.on('dialog',d=>d.accept());
const advance=async(p,ms)=>{
 await p.waitForFunction(()=>!document.querySelector('#workout-date').disabled);
 await p.evaluate(delta=>{window.testTime+=delta;document.dispatchEvent(new Event('visibilitychange'))},ms);
};
const open=async(p,id)=>{if(await p.locator('#back-blocks').isVisible())await p.locator('#back-blocks').click();await p.locator('.block-tile[data-section="'+id+'"]').click()};
const add=async(p,name)=>{await p.locator('#add-exercise').click();await p.locator('#exercise-search').fill(name);await p.locator('.exercise-option').filter({hasText:name}).first().click()};
async function checkDashboardLayout(p){
 const tiles=p.locator('#quick-blocks .block-tile');
 assert.equal(await tiles.count(),6);
 assert.deepEqual(await tiles.locator('.block-ring').allTextContents(),['A','B','C','D','E','F']);
 const pairs=[
  ['#ffaa45','#459aff'],['#c19aff','#d9ed65'],['#ff638f','#55e6b9'],
  ['#ff7957','#59dceb'],['#acf36e','#d58aff'],['#8b91ff','#f5d078']
 ];
 const rings=await tiles.locator('.block-ring').evaluateAll(nodes=>nodes.map(node=>{
  const css=getComputedStyle(node);
  return {pair:[css.getPropertyValue('--tile-main').trim(),css.getPropertyValue('--tile-sub').trim()],
   paint:css.backgroundImage};
 }));
 assert.deepEqual(rings.map(ring=>ring.pair),pairs);
 assert.equal(new Set(rings.map(ring=>ring.paint)).size,6);
 assert(rings.every(ring=>ring.paint.includes('conic-gradient(')));
 const layout=await p.evaluate(()=>{
  const rect=selector=>document.querySelector(selector).getBoundingClientRect();
  const boxes=[...document.querySelectorAll('#quick-blocks .block-tile')].map(node=>{
   const {x,y}=node.getBoundingClientRect();
   // Use layout sizes before transforms. The animated view can translate by fractional pixels.
   const {width,height}=getComputedStyle(node);
   return {x,y,width,height};
  });
  const nav=rect('.bottom-nav'),dock=rect('#training-dock'),header=document.querySelector('.topbar');
  return {boxes,split:nav.right<dock.left&&Math.abs(nav.top-dock.top)<1,
   fits:document.documentElement.scrollWidth<=innerWidth&&dock.right<=innerWidth,
   headerBorder:getComputedStyle(header).borderBottomWidth,
   font:getComputedStyle(document.querySelector('#today-title')).fontFamily};
 });
 assert.equal(new Set(layout.boxes.map(box=>box.x)).size,2);
 assert.equal(new Set(layout.boxes.map(box=>box.y)).size,3);
 assert.equal(new Set(layout.boxes.map(box=>box.width)).size,1,JSON.stringify(layout.boxes));
 assert.equal(new Set(layout.boxes.map(box=>box.height)).size,1,JSON.stringify(layout.boxes));
 assert(layout.split&&layout.fits);
 assert.equal(layout.headerBorder,'0px');
 assert.match(layout.font,/^-apple-system/);
}
async function checkMobileDashboard(p){
 assert.equal(await p.locator('.block-tile[data-section=anaerobic] strong').textContent(),'Работоспособность');
 const geometry=await p.evaluate(()=>{
  const titles=[...document.querySelectorAll('#quick-blocks .block-tile strong')].map(title=>{
   const range=document.createRange();
   range.selectNodeContents(title);
   const lines=[...range.getClientRects()];
   const tile=title.closest('button'),frame=tile.getBoundingClientRect(),css=getComputedStyle(tile);
   const right=frame.right-parseFloat(css.paddingRight)-parseFloat(css.borderRightWidth);
   return {text:title.textContent,lines:lines.length,fits:lines.every(line=>line.right<=right+0.5)};
  });
  const scroll=document.scrollingElement;
  const previous=scroll.scrollTop;
  scroll.scrollTop=scroll.scrollHeight;
  const toolBottom=document.querySelector('.session-tools').getBoundingClientRect().bottom;
  const dockTop=document.querySelector('.dock-shell').getBoundingClientRect().top;
  scroll.scrollTop=previous;
  return {titles,clearance:dockTop-toolBottom};
 });
 assert(geometry.titles.every(title=>title.fits),JSON.stringify(geometry.titles));
 assert.equal(geometry.titles.find(title=>title.text==='Работоспособность').lines,1);
 assert(geometry.clearance>=12,`Недостаточно места над доком: ${geometry.clearance}px`);
}
assert.equal(await page.locator('.progress-card').count(),0);
assert.equal(await page.locator('#dashboard-summary').isVisible(),false);
assert.deepEqual(await page.locator('.bottom-nav button').evaluateAll(buttons=>buttons.map(button=>button.dataset.view)),
 ['today','plan','history','stats']);
assert.equal(await page.locator('header [data-view=data]').isVisible(),true);
for(const width of [320,390,768,1280]){
 await page.setViewportSize({width,height:844});
 await checkDashboardLayout(page);
 if(width===320)await checkMobileDashboard(page);
}
await page.setViewportSize({width:390,height:844});
await page.screenshot({path:'/tmp/hybrid-simple-home.png',animations:'disabled',scale:'css'});
await page.locator('#training-dock').click();
assert.equal(await page.locator('#block-home').isVisible(),true);
await open(page,'skill');await page.locator('#timer-toggle').click();await waitForAsync(page, async()=>(await Hybrid.db.read()).draft?.lifecycle?.activeBlock==='skill');await advance(page,60000);assert.equal(await page.locator('#timer-value').innerText(),'1:00');
await page.locator('[data-view=today]').click();
assert.match(await page.locator('#dashboard-summary').innerText(),/Тренировка в процессе[\s\S]*таймер идёт/);
assert.match(await page.locator('#dashboard-summary-block').innerText(),/Мощность/);
assert.equal(await page.locator('#dashboard-summary-time').innerText(),'1:00');
assert.equal(await page.locator('#training-dock .training-dock-time').innerText(),'1:00');
assert.equal(await page.locator('#training-dock').getAttribute('data-section'),'skill');
assert.match(await page.locator('.block-tile[data-section=skill] .tile-time').innerText(),/1:00 · идёт/);
for(const width of [320,390,768,1280]){
 await page.setViewportSize({width,height:844});
 await checkDashboardLayout(page);
 if(width===320)await checkMobileDashboard(page);
}
await page.setViewportSize({width:390,height:844});
await page.screenshot({path:'/tmp/hybrid-simple-home-active.png',animations:'disabled',scale:'css'});
await page.locator('[data-view=data]').click();
assert.equal(await page.locator('#data-view').isVisible(),true);
await page.locator('#training-dock').click();
assert.equal(await page.locator('#timer-value').innerText(),'1:00');
await add(page,'Рывок штанги');let card=page.locator('.exercise').first();await writeResult(page,{weightKg:60,reps:1});assert.equal(await page.locator('.exercise-rpe,.section-effort,#session-rpe,.exercise-note,.last-result,.trait-summary').count(),0);await advance(page,30000);assert.equal(await page.locator('#timer-value').innerText(),'1:30');await waitForAsync(page, async()=>Number((await Hybrid.db.read()).draft.sections[0].exercises[0].records[0].weightKg)===60);await page.evaluate(()=>window.dispatchEvent(new Event('pagehide')));await waitForAsync(page, async()=>(await Hybrid.db.read()).draft.sectionTiming.skill.elapsedSec===90);await page.reload();await page.waitForFunction(()=>!document.querySelector('#workout-date').disabled);await open(page,'skill');assert.equal(await page.locator('#timer-value').innerText(),'1:30');await page.locator('#discard-gap').click();await page.locator('#timer-toggle').click();await page.screenshot({path:'/tmp/hybrid-simple-block.png',fullPage:true});
await open(page,'lower');assert((await page.locator('#other-timer').innerText()).includes('Мощность'));await page.locator('#timer-toggle').click();await advance(page,30000);await add(page,'Фронтальный присед');card=page.locator('.exercise').first();await writeResult(page,{weightKg:80,reps:5});await page.locator('#timer-toggle').click();if(!await page.locator('#manual-time').isVisible())await page.locator('.block-clock details > summary').click();await page.locator('#manual-time').fill('2:00');await page.locator('#manual-time').blur();await waitForAsync(page, async()=>(await Hybrid.db.read()).draft.sectionTiming.lower.elapsedSec===120);assert.equal(await page.locator('#timer-value').innerText(),'2:00');
await open(page,'skill');await page.locator('#timer-toggle').click();await advance(page,30000);await page.locator('#finish').click();await page.waitForFunction(()=>!document.querySelector('#history-view').hidden);let data=await page.evaluate(()=>Hybrid.db.read());assert.equal(data.history.length,1);assert.equal(data.history[0].sectionTiming.skill.elapsedSec,120);assert.equal(data.history[0].sectionTiming.lower.elapsedSec,120);assert.equal(data.history[0].sectionTiming.skill.startedAt,undefined);
await page.locator('[data-view=stats]').click();assert.equal(await page.locator('#stats-view > .stats-section').count(),2);assert.equal(await page.locator('#stats-view > .stats-section[open]').count(),2);assert(await page.locator('#stats-week-panel').evaluate(panel=>panel.open));await openDetails(page,'#stats-week-details');await page.locator('#stats-activity-panel > summary').click();assert(await page.locator('#stats-activity-panel').evaluate(panel=>panel.open));await page.locator('#stats-activity-panel > summary').click();assert(!(await page.locator('#stats-activity-panel').evaluate(panel=>panel.open)));await page.locator('#stats-activity-panel > summary').click();await page.getByText('Частота упражнений',{exact:true}).click();const frequencyRow=page.locator('#exercise-frequency .frequency-row').filter({hasText:'Рывок штанги'});assert.equal(await frequencyRow.locator('.frequency-count').innerText(),'1');assert.match(await frequencyRow.locator('.frequency-last').innerText(),/28 октября 2026 г. · сегодня/);await frequencyRow.click();assert(await page.locator('#stats-exercises-panel').evaluate(node=>node.open));assert.equal(await page.locator('#stats-exercise').inputValue(),'barbell-snatch');assert.equal(await page.locator('#activity-grid .level-1').count(),1);await page.locator('#activity-grid .level-1').click();assert.equal(await page.locator('#activity-date').innerText(),'28 октября 2026 г. · 1 тренировка');assert.match(await page.locator('#activity-average').innerText(),/7 тренировок в неделю/);assert.equal(await page.locator('#activity-grid button').count(),365);await page.getByText('Настройки графика',{exact:true}).click();await page.locator('#stats-search').fill('рывок');assert.equal(await page.locator('#stats-exercise option').count(),2);await page.locator('#stats-exercise').selectOption('barbell-snatch');assert.equal(await page.locator('#stats-graph svg').count(),1);await page.locator('#chart-type').selectOption('bar');assert.equal(await page.locator('#stats-graph rect').count(),1);assert.equal(await page.locator('#stats-trend-panel').count(),0);for(const period of ['week','rolling28','quarter','year'])await page.locator('[data-lab-period='+period+']').click();await openDetails(page,'#stats-week-details');await page.locator('#stats-workout-panel > summary').click();assert.equal(await page.locator('.time-pie').count(),1);await page.screenshot({path:'/tmp/hybrid-simple-stats-filled.png',fullPage:true});assert(!(await page.locator('#workout-stats').innerText()).includes('/10'));
// Normal running draft and unsaved history editor remain independent in a full backup.
await page.locator('[data-view=today]').click();await open(page,'endurance');await page.locator('#timer-toggle').click();await advance(page,10000);await page.locator('[data-view=history]').click();await page.locator('.history-card summary').click();await page.getByRole('button',{name:'Редактировать',exact:true}).click();await open(page,'lower');assert(await page.locator('#timer-toggle').isDisabled());if(!await page.locator('#manual-time').isVisible())await page.locator('.block-clock details > summary').click();await page.locator('#manual-time').fill('3:00');await page.locator('#manual-time').blur();await page.locator('.session-note > summary').click();await page.locator('#workout-note').fill('Несохранённая правка');await page.locator('[data-view=data]').click();const downloadPromise=page.waitForEvent('download');await page.locator('#export').click();const backup=JSON.parse(fs.readFileSync(await(await downloadPromise).path(),'utf8'));assert.equal(backup.schemaVersion,9);assert.equal(backup.settings.draft.lifecycle.activeBlock,'endurance');assert.equal(backup.settings.draft.sectionTiming.endurance.elapsedSec,10);assert.equal(backup.settings.editing.workout.sectionTiming.lower.elapsedSec,180);assert.equal(backup.history[0].sectionTiming.lower.elapsedSec,120);
const rc=await browser.newContext({viewport:{width:390,height:844},acceptDownloads:true}),r=await rc.newPage();await installClock(rc,await page.evaluate(()=>Date.now()));r.on('pageerror',e=>errors.push(e.message));r.on('dialog',d=>d.accept());await r.goto(url);await r.waitForFunction(()=>!document.querySelector('#workout-date').disabled);await r.locator('[data-view=data]').click();await r.locator('#import-file').setInputFiles({name:'v4.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(backup))});await r.locator('#confirm-import').click();await r.getByText('Полный снимок восстановлен. Тренировок: 1.',{exact:true}).waitFor();await r.locator('[data-view=today]').click();assert.equal(await r.locator('#workout-note').inputValue(),'Несохранённая правка');await r.locator('#clear-draft').click();await waitForAsync(r, async()=>(await Hybrid.db.read()).editing===undefined);await open(r,'endurance');assert.equal(await r.locator('#timer-value').innerText(),'0:10');await r.evaluate(()=>navigator.serviceWorker.ready);await r.reload();await rc.setOffline(true);await r.reload();await r.waitForFunction(()=>!document.querySelector('#workout-date').disabled);await open(r,'endurance');await r.locator('#discard-gap').click();await r.locator('#timer-toggle').click();await advance(r,10000);assert.equal(await r.locator('#timer-value').innerText(),'0:20');await r.locator('#finish').click();await r.waitForFunction(()=>!document.querySelector('#history-view').hidden);data=await r.evaluate(()=>Hybrid.db.read());assert.equal(data.history.length,2);assert.equal(data.history.find(w=>w.sectionTiming?.endurance).sectionTiming.endurance.elapsedSec,20);
// Old imports remain untimed, never synthetic zero durations.
await r.locator('[data-view=data]').click();const legacy={app:'hybrid-training',schemaVersion:1,history:[{id:'legacy',date:'2026-10-27',completedAt:'2026-10-27T10:00:00Z',note:'',items:[{id:'legacy-e',sectionId:'strength',exerciseId:'squat',name:'Присед',sets:'3',reps:'5',weight:'70',time:'',note:''}]}]};await r.locator('#import-file').setInputFiles({name:'legacy.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(legacy))});await r.locator('#confirm-import').click();await r.getByText('Добавлено тренировок: 1.',{exact:true}).waitFor();await r.locator('[data-view=stats]').click();await openDetails(r,'#stats-week-details');await r.locator('#stats-workout-panel > summary').click();await r.locator('#stats-workout').selectOption('legacy');assert.equal(await r.locator('.time-pie').count(),0);assert.equal(await r.locator('.time-legend-row').filter({hasText:'Нет времени'}).count(),6);
await r.screenshot({path:'/tmp/hybrid-simple-stats-mobile.png',fullPage:true});assert(await r.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));await r.setViewportSize({width:1280,height:900});assert(await r.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
await r.locator('[data-view=history]').click();const original=r.locator('.history-card').filter({hasText:'Редактировать'}).filter({hasText:'Рывок штанги'});await original.locator('summary').click();await original.getByRole('button',{name:'Повторить тренировку',exact:true}).click();await waitForAsync(r, async()=>(await Hybrid.db.read()).draft?.sections[0].exercises[0]?.records[0]?.pending);data=await r.evaluate(()=>Hybrid.db.read());assert.equal(data.draft.sectionTiming,undefined);assert.equal(data.draft.sections[0].exercises[0].rpe,undefined);await open(r,'skill');await r.locator('#timer-toggle').click();await advance(r,5000);await r.locator('#finish').click();await r.waitForFunction(()=>!document.querySelector('#history-view').hidden);data=await r.evaluate(()=>Hybrid.db.read());assert.equal(data.history.length,4);assert(data.history.some(w=>w.sectionTiming?.skill?.elapsedSec===5&&w.sections.every(s=>s.exercises.length===0)));
// Block reminders use the latest workout as a whole and can be dismissed for the draft.
await page.locator('[data-view=today]').click();
await page.locator('#clear-draft').click();
await open(page,'skill');
assert.match(await page.locator('#block-reminder').innerText(),/28 октября 2026 г[\s\S]*Рывок штанги[\s\S]*60 кг/);
await page.getByRole('button',{name:'Скрыть подсказку блока'}).click();
await open(page,'endurance');
assert.match(await page.locator('#block-reminder').innerText(),/блок пропустили/);
await open(page,'skill');
assert.equal(await page.locator('#block-reminder aside').count(),0);
await page.getByRole('button',{name:'Показать прошлую тренировку'}).click();
assert.equal(await page.locator('#block-reminder aside').count(),1);
await page.evaluate(async()=>{
 const stored=await Hybrid.db.read();
 const earlier=structuredClone(stored.history[0]);
 earlier.id='earlier-for-frequency';
 if(earlier.lifecycle)earlier.lifecycle.sessionId=earlier.id;
 earlier.date='2026-10-26';
 const latest=Hybrid.model.empty();
 latest.id='latest-skipped-power';
 latest.completedAt=new Date(Date.now()+60000).toISOString();
 latest.sectionTiming={endurance:{elapsedSec:60}};
 await Hybrid.db.import([earlier,latest],null,null,null);
});
await page.reload();
await page.waitForFunction(()=>!document.querySelector('#workout-date').disabled);
await open(page,'skill');
assert.match(await page.locator('#block-reminder').innerText(),/блок пропустили/);
assert.match(await page.locator('#block-reminder').innerText(),/Реже за 28 дней: Взятие и толчок штанги \(0\).*максимум в блоке: 2/);
assert.equal(errors.length,0,errors.join('\n'));console.log('PASS: six Spectrum blocks and split dock at four viewport widths, nonblocking exclusive/resumable clocks, reload/background/offline, corrections, minimal factual entry, active finish, timer-only/pending finish, four simple charts, search/periods, complete backup/editor recovery, legacy missing time, copy resets and responsive layout.');
}finally{if(browser)await browser.close();server.close()}})().catch(e=>{console.error(e);process.exitCode=1});
